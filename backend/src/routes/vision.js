import { activeUpstream, getRawConfig, OFFICIAL_PROVIDERS } from "../config.js";
import { cleanRecognition } from "../expressions.js";
import { configuredVisionRequest, recognizeWithCodex, sendVisionRequest } from "../vision.js";

export { configuredVisionRequest };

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
      try { return cleanRecognition(await recognizeWithCodex(model, image, signal)); }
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
      const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(18_000)]);
      return cleanRecognition(await sendVisionRequest({ ...raw, ...upstream, provider: upstream.kind }, request, signal));
    } catch {
      return reply.code(502).send({ message: "暂时没有识别出表情" });
    }
  });
}
