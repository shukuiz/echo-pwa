import { getRawConfig } from "../config.js";
import { erbianContext, ErbianError, erbianModels, erbianTextConfig, writeErbianText } from "../erbian.js";
import { synthesize, VoiceError } from "../voice.js";

const prefix = "/api/erbian";
const voiceMessages = {
  voice_off: "请先在聊天的语音设置里打开 MiniMax",
  no_voice_key: "请先在聊天的语音设置里填写 MiniMax API Key",
  voice_auth: "MiniMax 拒绝了请求，请检查聊天的语音设置",
  voice_timeout: "MiniMax 合成超时了，可以重试这一段",
  voice_proxy: "MiniMax 的后端代理未接通",
  voice_network: "连不上 MiniMax，可以重试这一段",
  voice_format: "MiniMax 没有返回可播放的 MP3",
  voice_empty: "MiniMax 没有返回音频",
  voice_cancelled: "已取消",
};

function relay(handler) {
  return async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    reply.raw.once("close", disconnect);
    try {
      return await handler(req, reply, controller.signal);
    } catch (error) {
      if (error instanceof ErbianError) return reply.code(error.status).send({ error: "erbian_failed", message: error.message });
      if (error instanceof VoiceError) {
        return reply.code(error.status).send({ error: error.code, message: voiceMessages[error.code] || "MiniMax 合成失败，可以重试这一段" });
      }
      return reply.code(502).send({ error: "erbian_failed", message: "耳边接口暂时无法完成请求，请重试" });
    } finally {
      reply.raw.off("close", disconnect);
    }
  };
}

export default async function erbianRoute(app, { secured = false } = {}) {
  app.get(prefix + "/context", relay(async (req) => erbianContext(req.query.chatConnection, req.query.chatModel)));

  app.post(prefix + "/text", { bodyLimit: 2 * 1024 * 1024 }, relay(async (req, _reply, signal) => {
    const { connection, system, user } = req.body || {};
    if (typeof system !== "string" || typeof user !== "string" || !user.trim()) throw new ErbianError("没有可提交的文字");
    const cfg = await erbianTextConfig(connection, { secured });
    return { text: await writeErbianText(cfg, system, user, signal) };
  }));

  app.post(prefix + "/models", { bodyLimit: 16 * 1024 }, relay(async (req, _reply, signal) => {
    const cfg = await erbianTextConfig(req.body?.connection, { secured, requireModel: false });
    return { models: await erbianModels(cfg, signal) };
  }));

  app.post(prefix + "/test", { bodyLimit: 16 * 1024 }, relay(async (req, _reply, signal) => {
    const cfg = await erbianTextConfig(req.body?.connection, { secured });
    await writeErbianText(cfg, "", "只回复 OK", signal, 15_000);
    return { ok: true };
  }));

  app.post(prefix + "/tts", { bodyLimit: 32 * 1024 }, relay(async (req, reply, signal) => {
    const { text, voiceId } = req.body || {};
    if (typeof text !== "string" || !text.trim() || text.length > 3000) throw new ErbianError("每段朗读文字需在 3000 字以内");
    if (voiceId !== undefined && (typeof voiceId !== "string" || !voiceId.trim() || voiceId.length > 60)) {
      throw new ErbianError("请选择有效的音色");
    }
    const { voice } = await getRawConfig();
    const audio = await synthesize(text, voiceId ? { ...voice, voiceId: voiceId.trim() } : voice, signal);
    return reply.type("audio/mpeg").send(audio);
  }));
}
