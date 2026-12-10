import { createHash, timingSafeEqual } from "node:crypto";
import { createCowatchTalk, levels } from "../cowatch-talk.js";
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
  const talk = await createCowatchTalk({ env, now, ...talkOptions });
  app.addHook("onClose", () => talk.close());
  const media = createCowatchMedia({ env, lehui, fetchImpl, now, onResult: talk.observe });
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
    talk.heartbeat(entry.event, entry.receivedAt);
    if (jpeg) void media.describe(frame, entry.receivedAt);
    return { ok: true, seq: entry.seq, messages: entry.event === "stop" ? [] : talk.inbox() };
  });

  app.get("/api/cowatch/settings", tokenRoute, async () => ({ level: talk.level() }));
  app.post("/api/cowatch/settings", { ...tokenRoute, bodyLimit: 1024 }, async (req, reply) => {
    const level = req.body?.level;
    if (typeof level !== "string" || !Object.hasOwn(levels, level)) return reply.code(400).send({ message: "未知的共看档位" });
    await talk.setLevel(level);
    return { level };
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
    await talk.say(input.trim());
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
    const key = await media.credentials();
    if (!key) return reply.code(503).send({ message: "没有配置硅基流动 key" });
    if (limited(audioStarts[source], source === "mic" ? 18 : 12)) return reply.code(429).send({ message: "音频上传太频繁" });
    void media.transcribe(req.body, key, now(), source);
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

  // The global session hook protects these routes when login is configured.
  const privateRoute = {
    async onRequest(_req, reply) {
      reply.header("Cache-Control", "no-store");
      if (!secured) return reply.code(401).send({ error: "echo_login_required", message: "请登录 Echo" });
    },
  };
  app.get("/api/cowatch/status", privateRoute, async () => ({
    ...stats, probes, level: talk.level(), talk: talk.recent(), online: talk.online(), hasKey: !!await media.credentials(),
    transcripts: media.transcripts, visions: media.visions, asrModel: media.asrModel, visionModel: media.visionModel,
  }));
  app.get("/api/cowatch/last.jpg", privateRoute, async (_req, reply) => {
    if (!latestImage) return reply.code(404).send({ message: "还没有收到共看画面" });
    return reply.type("image/jpeg").send(latestImage);
  });
}
