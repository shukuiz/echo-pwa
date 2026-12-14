import { modelFetch, codexTurn } from "./model-usage.js";
import { authHeaders, configForChatModel, getConfig } from "./config.js";
import { CodexBridge } from "./codex.js";

const visionPrompt = "仔细看这张聊天表情包。仅返回 JSON：name（2 到 6 个汉字的表情名）、tags（2 到 3 个中文情绪标签的数组）、group（建议分组名）、sight（一句话写清画面里有什么、在做什么、表达什么情绪，不超过 60 字）。";
export function visionRequest(upstream, model, image, prompt = visionPrompt) {
  if (upstream.kind === "openai" && /^(?:gpt-[56](?:[.\-]|$)|o[134](?:-|$))/i.test(model) && !/-(?:chat|codex)(?:-|$)/i.test(model)) {
    return {
      endpoint: "/responses",
      body: { model, input: [{ role: "user", content: [{ type: "input_text", text: prompt }, { type: "input_image", image_url: image }] }] },
      text: (data) => data.output?.flatMap((x) => x.content || []).filter((x) => x.type === "output_text").map((x) => x.text).join(""),
    };
  }
  return {
    endpoint: "/chat/completions",
    body: { model, messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: image } }] }] },
    text: (data) => data.choices?.[0]?.message?.content,
  };
}

export function configuredVisionRequest(upstream, model, image, prompt = visionPrompt) {
  if (upstream.kind === "anthropic") {
    return {
      endpoint: "/messages",
      headers: { "x-api-key": upstream.apiKey, "anthropic-version": "2023-06-01" },
      body: { model, max_tokens: 300, messages: [{ role: "user", content: [
        { type: "text", text: prompt },
        { type: "image", source: { type: "base64", media_type: image.slice(5, image.indexOf(";")), data: image.split(",")[1] } },
      ] }] },
      text: (data) => data.content?.filter((part) => part.type === "text").map((part) => part.text).join(""),
    };
  }
  return visionRequest(upstream, model, image, prompt);
}

let codexVisionBusy = false;

export async function recognizeWithCodex(model, image, signal, prompt = visionPrompt) {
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
    const result = await codexTurn({ kind: "识图", via: "识图接口", title: "识别图片内容" }, bridge, {
      text: prompt,
      images: [image], cfg: { model: model === "Codex 默认模型" ? "" : model, showThinking: false },
      paper: { items: [], prompt: "只识别图片并输出 JSON。不要调用工具或读取文件。", textOnly: true, usePersona: false },
      handlers: { onContent: (part) => { text += part; } }, signal,
    });
    if (result.status !== "completed") throw new Error("Codex 没有完成识图");
    return text;
  } finally {
    bridge.stop();
    codexVisionBusy = false;
  }
}

export async function recognizeImage({ image, prompt, selection, signal }) {
  const cfg = selection.modelConnection
    ? await configForChatModel(selection.modelConnection, selection.model || "")
    : await getConfig();
  if (cfg.apiMode === "codex") return recognizeWithCodex(cfg.codex.model, image, signal, prompt);
  if (!cfg.apiKey || !/^https?:\/\//.test(cfg.proxyUrl)) throw new Error("识图连接未接通");
  const upstream = { kind: cfg.provider, apiKey: cfg.apiKey };
  const request = configuredVisionRequest(upstream, selection.model || cfg.model, image, prompt);
  return sendVisionRequest(cfg, request, signal);
}

export async function sendVisionRequest(config, request, signal) {
  const response = await modelFetch({ kind: "识图", via: "识图接口", title: "识别图片内容" }, config.proxyUrl + request.endpoint, {
    method: "POST", redirect: "error",
    headers: { ...authHeaders(config), ...request.headers, "Content-Type": "application/json" },
    body: JSON.stringify(request.body), signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("上游拒绝了识图请求");
  }
  return request.text(await response.json());
}
