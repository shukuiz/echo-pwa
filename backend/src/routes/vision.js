import { activeUpstream, authHeaders, getRawConfig, OFFICIAL_PROVIDERS } from "../config.js";
import { CodexBridge } from "../codex.js";
import { cleanRecognition } from "../expressions.js";
import { visionRequest } from "./stickers.js";

const visionPrompt = "仔细看这张聊天表情包。仅返回 JSON：name（2 到 6 个汉字的表情名）、tags（2 到 3 个中文情绪标签的数组）、group（建议分组名）、sight（一句话写清画面里有什么、在做什么、表达什么情绪，不超过 60 字）。";
export function configuredVisionRequest(upstream, model, image) {
  if (upstream.kind === "anthropic") {
    return {
      endpoint: "/messages",
      headers: { "x-api-key": upstream.apiKey, "anthropic-version": "2023-06-01" },
      body: { model, max_tokens: 300, messages: [{ role: "user", content: [
        { type: "text", text: visionPrompt },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image.split(",")[1] } },
      ] }] },
      text: (data) => data.content?.filter((part) => part.type === "text").map((part) => part.text).join(""),
    };
  }
  return visionRequest(upstream, model, image);
}

let codexVisionBusy = false;

async function recognizeWithCodex(model, image, signal) {
  if (codexVisionBusy) throw new Error("Codex 正在看另一张图");
  codexVisionBusy = true;
  const env = { ...process.env };
  delete env.ECHO_CODEX_SEREIN_TOKEN_FILE;
  delete env.SEREIN_MCP_TOKEN;
  // The vision turn uses its own ephemeral thread and process so it never
  // interrupts or inherits the chat thread and its tools.
  const bridge = new CodexBridge({ env, args: [
    "-c", "mcp_servers.serein.enabled=false", "-c", "features.apps=false",
    "-c", "features.plugins=false", "app-server",
  ] });
  try {
    let text = "";
    const result = await bridge.runTurn({
      text: visionPrompt,
      images: [image], cfg: { model: model === "Codex 默认模型" ? "" : model, showThinking: false },
      paper: { items: [], prompt: "只识别图片并输出 JSON。不要调用工具或读取文件。", textOnly: true, usePersona: false },
      handlers: { onContent: (part) => { text += part; } }, signal,
    });
    if (result.status !== "completed") throw new Error("Codex 没有完成识图");
    return cleanRecognition(text);
  } finally {
    bridge.stop();
    codexVisionBusy = false;
  }
}

export default async function visionRoute(app, { secured }) {
  function requireLogin(_req, reply, done) {
    if (!secured) { reply.code(401).send({ error: "echo_login_required", message: "请先配置 Echo 登录" }); return; }
    done();
  }

  app.post("/api/vision/sticker", { bodyLimit: 1024 * 1024, preHandler: requireLogin }, async (req, reply) => {
    const { connection, model, image } = req.body || {};
    if (typeof connection !== "string" || typeof model !== "string" || !model.trim() || model.length > 200 ||
      typeof image !== "string" || !/^data:image\/jpeg;base64,[a-z\d+/]+=*$/i.test(image)) {
      return reply.code(400).send({ message: "识图请求格式不对" });
    }
    const disconnected = new AbortController();
    reply.raw.once("close", () => disconnected.abort());
    if (connection === "codex") {
      const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(30_000)]);
      try { return await recognizeWithCodex(model, image, signal); }
      catch { return reply.code(502).send({ message: "Codex 暂时没有看懂这张图" }); }
    }
    const raw = await getRawConfig();
    const preset = raw.presets.find((item) => "custom:" + item.id === connection);
    const provider = OFFICIAL_PROVIDERS.find((item) => "official:" + item === connection);
    const upstream = preset ? activeUpstream({ ...raw, apiMode: "custom", activePresetId: preset.id })
      : provider ? activeUpstream({ ...raw, apiMode: "official", provider }) : null;
    if (!upstream?.apiKey || !/^https?:\/\//.test(upstream.proxyUrl)) return reply.code(400).send({ message: "识图连接未接通" });
    const request = configuredVisionRequest(upstream, model, image);
    try {
      const response = await fetch(upstream.proxyUrl + request.endpoint, {
        method: "POST", redirect: "error", headers: { ...authHeaders({ ...raw, ...upstream, provider: upstream.kind }), ...request.headers, "Content-Type": "application/json" },
        body: JSON.stringify(request.body), signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(18_000)]),
      });
      if (!response.ok) throw Error("上游拒绝了请求");
      return cleanRecognition(request.text(await response.json()));
    } catch {
      return reply.code(502).send({ message: "暂时没有识别出表情" });
    }
  });
}
