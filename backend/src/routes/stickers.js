import { activeUpstream, authHeaders, getRawConfig, OFFICIAL_PROVIDERS } from "../config.js";
import { cleanRecognition, extractOnlineKaomoji } from "../expressions.js";

const visionPrompt = "仔细看这张聊天表情包。仅返回 JSON：name（2 到 6 个汉字的表情名）、tags（2 到 3 个中文情绪标签的数组）、group（建议分组名）、sight（一句话写清画面里有什么、在做什么、表达什么情绪，不超过 60 字）。";
const cache = new Map();

export function visionRequest(upstream, model, image) {
  if (upstream.kind === "openai" && /^(?:gpt-[56](?:[.\-]|$)|o[134](?:-|$))/i.test(model) && !/-(?:chat|codex)(?:-|$)/i.test(model)) {
    return {
      endpoint: "/responses",
      body: { model, input: [{ role: "user", content: [{ type: "input_text", text: visionPrompt }, { type: "input_image", image_url: image }] }] },
      text: (data) => data.output?.flatMap((x) => x.content || []).filter((x) => x.type === "output_text").map((x) => x.text).join(""),
    };
  }
  return {
    endpoint: "/chat/completions",
    body: { model, messages: [{ role: "user", content: [{ type: "text", text: visionPrompt }, { type: "image_url", image_url: { url: image } }] }] },
    text: (data) => data.choices?.[0]?.message?.content,
  };
}

export default async function stickersRoute(app, { secured }) {
  function requireLogin(_req, reply, done) {
    if (!secured) { reply.code(401).send({ error: "echo_login_required", message: "请先配置 Echo 登录" }); return; }
    done();
  }

  app.post("/api/stickers/recognize", { bodyLimit: 1024 * 1024, preHandler: requireLogin }, async (req, reply) => {
    const { connection, model, image } = req.body || {};
    if (typeof connection !== "string" || typeof model !== "string" || !model.trim() || model.length > 200 ||
      typeof image !== "string" || !/^data:image\/jpeg;base64,[a-z\d+/]+=*$/i.test(image)) {
      return reply.code(400).send({ message: "识图请求格式不对" });
    }
    const raw = await getRawConfig();
    const preset = raw.presets.find((item) => "custom:" + item.id === connection);
    const provider = OFFICIAL_PROVIDERS.find((item) => "official:" + item === connection);
    const upstream = preset ? activeUpstream({ ...raw, apiMode: "custom", activePresetId: preset.id })
      : provider ? activeUpstream({ ...raw, apiMode: "official", provider }) : null;
    if (!upstream?.apiKey || !/^https?:\/\//.test(upstream.proxyUrl)) return reply.code(400).send({ message: "识图连接未接通" });
    const request = visionRequest(upstream, model, image);
    try {
      const response = await fetch(upstream.proxyUrl + request.endpoint, {
        method: "POST", redirect: "error", headers: { ...authHeaders({ ...raw, ...upstream, provider: upstream.kind }), "Content-Type": "application/json" },
        body: JSON.stringify(request.body), signal: AbortSignal.timeout(18_000),
      });
      if (!response.ok) throw Error("上游拒绝了请求");
      return cleanRecognition(request.text(await response.json()));
    } catch {
      return reply.code(502).send({ message: "暂时没有识别出表情" });
    }
  });

  app.get("/api/stickers/kaomoji", { preHandler: requireLogin }, async (req) => {
    const q = String(req.query?.q || "").trim().toLowerCase().slice(0, 60);
    if (!/^[\p{L}\d\s-]{2,60}$/u.test(q)) return { faces: [] };
    const existing = cache.get(q);
    if (existing?.expires > Date.now()) return { faces: await existing.result };
    const result = (async () => {
      try {
        const path = encodeURIComponent(q.replace(/\s+/g, "-")) + "-kaomoji";
        const response = await fetch("https://emojicombos.com/" + path, { redirect: "error", signal: AbortSignal.timeout(3500) });
        if (!response.ok) return [];
        const reader = response.body?.getReader();
        if (!reader) return [];
        let html = "";
        const decoder = new TextDecoder();
        try {
          while (html.length < 600_000) {
            const { value, done } = await reader.read();
            if (done) break;
            html += decoder.decode(value, { stream: true });
          }
        } finally { await reader.cancel().catch(() => {}); }
        return extractOnlineKaomoji(html);
      } catch { return []; }
    })();
    if (cache.size >= 80) cache.delete(cache.keys().next().value);
    cache.set(q, { result, expires: Date.now() + 5 * 60_000 });
    return { faces: await result };
  });
}
