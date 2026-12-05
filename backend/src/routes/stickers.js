import { activeUpstream, getRawConfig, OFFICIAL_PROVIDERS } from "../config.js";
import { cleanRecognition, extractOnlineKaomoji } from "../expressions.js";

import { sendVisionRequest, visionRequest } from "../vision.js";

export { visionRequest };

const cache = new Map();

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
      return cleanRecognition(await sendVisionRequest(
        { ...raw, ...upstream, provider: upstream.kind }, request, AbortSignal.timeout(18_000),
      ));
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
