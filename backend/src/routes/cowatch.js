import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createHash, timingSafeEqual } from "node:crypto";
import { createCowatchTalk, levels } from "../cowatch-talk.js";
import { cowatchId } from "../cowatch-sessions.js";
import { createCowatchMedia, isPCM16kWav } from "../cowatch-media.js";
import { lehui as defaultLehui } from "../lehui.js";

const heartbeatSchema = {
  type: "object",
  required: ["seq"],
  additionalProperties: false,
  properties: {
    seq: { type: "integer", minimum: 0 },
    ts: { type: "integer", minimum: 0 },
    w: { type: "integer", minimum: 0 },
    h: { type: "integer", minimum: 0 },
    bytes: { type: "integer", minimum: 0 },
    changed: { type: "number", minimum: 0, maximum: 1 },
    memMB: { type: "number" },
    appGroupOK: { type: "boolean" },
    bundleId: { type: "string", maxLength: 255 },
    event: { enum: ["start", "stop"] },
    frame: { type: "string" },
    micChunks: { type: "integer", minimum: 0 },
    notified: { type: "integer", minimum: 0 },
    after: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    connectionTest: { type: "boolean" },
    audioChunks: { type: "integer", minimum: 0 },
  },
};

function hash(value) {
  return createHash("sha256").update(value).digest();
}

export default async function cowatchRoute(app, {
  secured = false, env = process.env, talkOptions = {},
  lehui = defaultLehui, fetchImpl = fetch, now = Date.now,
} = {}) {
  const token = env.ECHO_COWATCH_TOKEN;
  const expectedToken = token ? hash(token) : null;
  let latestImage;
  const stats = { total: 0, firstAt: null, lastAt: null, lastStart: null, lastStop: null, recent: [], rejected: 0, lastRejected: null };
  const media = createCowatchMedia({ env, lehui, fetchImpl, now, micGraceMs: talkOptions.micGraceMs,
    onResult: (...args) => talk.observe(...args) });
  const talk = await createCowatchTalk({ env, now, completePlot: media.complete, ...talkOptions });
  app.addHook("onClose", () => talk.close());
  const audioStarts = { app: [], mic: [] };
  const sayStarts = [];
  function limited(starts, max) {
    const ts = now();
    while (starts.length && ts - starts[0] >= 60_000) starts.shift();
    if (starts.length >= max) return true;
    starts.push(ts);
    return false;
  }

  function requireToken(req, reply) {
    reply.header("Cache-Control", "no-store");
    if (!expectedToken) return reply.code(503).send({ message: "共看令牌未配置" });
    const input = req.headers["x-cowatch-token"];
    if (typeof input !== "string" || !timingSafeEqual(hash(input), expectedToken)) {
      const tokenSent = typeof input === "string" && input.length > 0;
      stats.rejected++;
      stats.lastRejected = { at: now(), tokenSent };
      return reply.code(401).send({ message: "共看令牌无效" });
    }
  }

  const tokenRoute = {
    config: { cowatchTokenAuth: true },
    async onRequest(req, reply) { return requireToken(req, reply); },
  };
  app.post("/api/cowatch/heartbeat", {
    ...tokenRoute,
    bodyLimit: 512 * 1024,
    schema: { body: heartbeatSchema },
  }, async (req, reply) => {
    const { frame, ...metadata } = req.body;
    let jpeg;
    if (frame !== undefined) {
      jpeg = Buffer.from(frame, "base64");
      if (jpeg.toString("base64") !== frame || jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 ||
          jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) {
        return reply.code(400).send({ message: "画面须为 Base64 JPEG" });
      }
    }
    const entry = { ...metadata, receivedAt: now() };
    if (jpeg) latestImage = jpeg;
    stats.total++;
    stats.firstAt ??= entry.receivedAt;
    stats.lastAt = entry.receivedAt;
    if (entry.event === "start") stats.lastStart = entry;
    if (entry.event === "stop") stats.lastStop = entry;
    stats.recent.push(entry);
    if (stats.recent.length > 50) stats.recent.shift();
    if (entry.connectionTest) return { ok: true, seq: entry.seq };
    if (entry.after !== undefined) await talk.acknowledge(entry.after);
    await talk.heartbeat(entry.event, entry.receivedAt);
    const id = talk.sessionId();
    if (jpeg && id) talk.track(id, media.describe(frame, entry.receivedAt, id));
    return { ok: true, seq: entry.seq, settings: talk.settings(), messages: entry.event === "stop" ? [] : talk.inbox() };
  });

  async function saveSettings(req, reply) {
    const patch = req.body;
    const current = talk.settings();
    if (!patch || typeof patch !== "object" || !Object.keys(patch).length ||
        Object.entries(patch).some(([key, value]) => !Object.hasOwn(current, key) ||
          (key === "level" ? typeof value !== "string" || !Object.hasOwn(levels, value) : typeof value !== "boolean"))) {
      return reply.code(400).send({ message: "共看设置无效" });
    }
    return talk.setSettings(patch);
  }
  app.get("/api/cowatch/plugin/settings", tokenRoute, async () => talk.settings());
  app.post("/api/cowatch/plugin/settings", { ...tokenRoute, bodyLimit: 1024 }, saveSettings);

  app.post("/api/cowatch/ack", { ...tokenRoute, bodyLimit: 1024 }, async (req, reply) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
      return reply.code(400).send({ message: "通知编号无效" });
    }
    await talk.acknowledge(ids);
    return { ok: true };
  });
  app.post("/api/cowatch/quiet", { ...tokenRoute, bodyLimit: 1024 }, async () => {
    await talk.silence();
    return { ok: true };
  });
  app.get("/api/cowatch/inbox", tokenRoute, async (req, reply) => {
    const after = req.query.after ?? "0";
    if (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) return reply.code(400).send({ message: "游标无效" });
    await talk.acknowledge(Number(after));
    return talk.inbox();
  });
  app.post("/api/cowatch/say", { ...tokenRoute, bodyLimit: 4096 }, async (req, reply) => {
    const input = req.body?.text;
    if (typeof input !== "string" || !input.trim() || Array.from(input).length > 500) {
      return reply.code(400).send({ message: "请填写 1–500 字" });
    }
    if (limited(sayStarts, 30)) return reply.code(429).send({ message: "发送太频繁" });
    const { sessionId, videoId } = req.body;
    if ((sessionId != null && !cowatchId(sessionId)) || (videoId != null && !cowatchId(videoId))) {
      return reply.code(400).send({ message: "场次或视频编号无效" });
    }
    await talk.say(input.trim(), now(), { sessionId, videoId });
    return reply.code(202).send({ ok: true });
  });

  app.addContentTypeParser("audio/wav", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  app.post("/api/cowatch/audio", {
    config: { cowatchTokenAuth: true },
    bodyLimit: 1024 * 1024,
    async onRequest(req, reply) {
      const denied = requireToken(req, reply);
      if (denied) return denied;
      const type = req.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
      if (type !== "audio/wav") return reply.code(400).send({ message: "音频须为 audio/wav" });
    },
  }, async (req, reply) => {
    if (!isPCM16kWav(req.body)) return reply.code(400).send({ message: "音频须为 16 kHz 单声道 16-bit PCM WAV" });
    const source = req.query.source ?? req.headers["x-cowatch-source"] ?? "app";
    if (source !== "app" && source !== "mic") return reply.code(400).send({ message: "音频来源无效" });
    const id = talk.sessionId(), at = now();
    if (source === "mic" && (!talk.settings().microphone || !id || !talk.online())) return reply.code(202).send({ ok: true });
    const key = await media.credentials();
    if (!key) return reply.code(503).send({ message: "没有配置硅基流动 key" });
    if (limited(audioStarts[source], source === "mic" ? 18 : 12)) return reply.code(429).send({ message: "音频上传太频繁" });
    talk.track(id, media.transcribe(req.body, key, at, source, id));
    return reply.code(202).send({ ok: true });
  });

  // 不带暗号的诊断小信号：只记几个开关和插件信息，不收画面，限速
  const probes = [];
  let probeWindow = { start: 0, count: 0 };
  app.post("/api/cowatch/probe", {
    config: { cowatchTokenAuth: true },
    bodyLimit: 4 * 1024,
    schema: { body: {
      type: "object",
      required: ["event"],
      additionalProperties: false,
      properties: {
        event: { type: "string", maxLength: 32 },
        bundleId: { type: "string", maxLength: 255 },
        groupID: { type: "string", maxLength: 255 },
        groups: { type: "array", maxItems: 8, items: { type: "string", maxLength: 255 } },
        appGroupOK: { type: "boolean" },
        hasServer: { type: "boolean" },
        hasToken: { type: "boolean" },
        memMB: { type: "number" },
        note: { type: "string", maxLength: 200 },
      },
    } },
  }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const now = Date.now();
    if (now - probeWindow.start > 60_000) probeWindow = { start: now, count: 0 };
    if (++probeWindow.count > 30) return reply.code(429).send({ message: "太频繁" });
    const entry = { ...req.body, receivedAt: now };
    probes.push(entry);
    if (probes.length > 20) probes.shift();
    return { ok: true };
  });

  // 登录已启用时，全局会话钩子为这些网页入口校验会话。
  const privateRoute = {
    async onRequest(_req, reply) {
      reply.header("Cache-Control", "no-store");
      if (!secured) return reply.code(401).send({ error: "echo_login_required", message: "请登录 Echo" });
    },
  };
  app.get("/api/cowatch/settings", privateRoute, async () => talk.settings());
  app.put("/api/cowatch/settings", { ...privateRoute, bodyLimit: 1024 }, saveSettings);
  app.get("/api/cowatch/sessions", privateRoute, async () => talk.list());
  app.get("/api/cowatch/sessions/:id", privateRoute, async (req, reply) => {
    const session = await talk.detail(req.params.id);
    return session || reply.code(404).send({ message: "找不到这场共看" });
  });
  app.delete("/api/cowatch/sessions/:id/records/:key", privateRoute, async (req, reply) => {
    const { id, key } = req.params;
    if (!cowatchId(id) || (key !== "ordinary" && !/^[a-f0-9:-]{32,73}$/.test(key))) {
      return reply.code(404).send({ message: "找不到这条共看记录" });
    }
    try {
      if (await talk.removeRecord(id, key)) return { ok: true };
      return reply.code(404).send({ message: "找不到这条共看记录" });
    } catch (error) {
      return error?.status === 409
        ? reply.code(409).send({ message: "剧情卡刚被修改，请再试一次" })
        : reply.code(502).send({ message: "暂时删不了这条记录，请稍后再试" });
    }
  });

  async function serveVoice(req, reply) {
    const { id, name } = req.params;
    if (!cowatchId(id) || !/^cowatch-\d{1,16}\.wav$/.test(name)) {
      return reply.code(404).send({ message: "找不到这段朗读" });
    }
    const file = talk.voiceFile(id, name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return reply.code(404).send({ message: "找不到这段朗读" });
    reply.type("audio/wav").header("Accept-Ranges", "bytes");
    if (!req.headers.range) return reply.header("Content-Length", info.size).send(createReadStream(file));
    const range = req.headers.range.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(range?.[1]), end = range?.[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (!Number.isSafeInteger(start) || start > end) {
      return reply.code(416).header("Content-Range", "bytes */" + info.size).send();
    }
    return reply.code(206).header("Content-Range", `bytes ${start}-${end}/${info.size}`)
      .header("Content-Length", end - start + 1).send(createReadStream(file, { start, end }));
  }
  app.get("/api/cowatch/sessions/:id/voice/:name", privateRoute, serveVoice);
  app.get("/api/cowatch/voice/:id/:name", tokenRoute, serveVoice);

  app.get("/api/cowatch/status", privateRoute, async () => ({
    ...stats, probes, level: talk.level(), talk: talk.recent(), online: talk.online(), hasKey: !!await media.credentials(),
    transcripts: media.transcripts, visions: media.visions, asrModel: media.asrModel, visionModel: media.visionModel,
  }));
  app.get("/api/cowatch/last.jpg", privateRoute, async (_req, reply) => {
    if (!latestImage) return reply.code(404).send({ message: "还没有收到共看画面" });
    return reply.type("image/jpeg").send(latestImage);
  });
}
