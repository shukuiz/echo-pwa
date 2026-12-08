import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    audioChunks: { type: "integer", minimum: 0 },
  },
};

function hash(value) {
  return createHash("sha256").update(value).digest();
}

export default async function cowatchRoute(app, {
  secured = false, env = process.env, frameDir = join(tmpdir(), "echo-cowatch"),
  lehui = defaultLehui, fetchImpl = fetch, now = Date.now,
} = {}) {
  const token = env.ECHO_COWATCH_TOKEN;
  const expectedToken = token ? hash(token) : null;
  const imagePath = join(frameDir, "last.jpg");
  const stats = { total: 0, firstAt: null, lastAt: null, lastStart: null, lastStop: null, recent: [], rejected: 0, lastRejected: null };
  let pending = Promise.resolve();
  const media = createCowatchMedia({ env, lehui, fetchImpl, now });
  const audioStarts = [];

  function requireToken(req, reply) {
    reply.header("Cache-Control", "no-store");
    if (!expectedToken) return reply.code(503).send({ message: "共看令牌未配置" });
    const input = req.headers["x-cowatch-token"];
    if (typeof input !== "string" || !timingSafeEqual(hash(input), expectedToken)) {
      const tokenSent = typeof input === "string" && input.length > 0;
      stats.rejected++;
      console.log("[cowatch] rejected", JSON.stringify({ tokenSent }));
      stats.lastRejected = { at: now(), tokenSent };
      return reply.code(401).send({ message: "共看令牌无效" });
    }
  }

  async function checkFrameDir() {
    const info = await lstat(frameDir);
    if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid()) || (info.mode & 0o022)) {
      throw new Error("Echo 共看临时目录权限不安全");
    }
  }

  async function replaceImage(jpeg) {
    await mkdir(frameDir, { recursive: true, mode: 0o700 });
    await checkFrameDir();
    const temp = join(frameDir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, jpeg, { mode: 0o600, flag: "wx" });
      await rename(temp, imagePath);
    } finally {
      await rm(temp, { force: true });
    }
  }

  app.post("/api/cowatch/heartbeat", {
    config: { cowatchTokenAuth: true },
    bodyLimit: 512 * 1024,
    schema: { body: heartbeatSchema },
    async onRequest(req, reply) { return requireToken(req, reply); },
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
    console.log("[cowatch] heartbeat", JSON.stringify({ seq: entry.seq, event: entry.event, bytes: entry.bytes,
      memMB: entry.memMB, appGroupOK: entry.appGroupOK, bundleId: entry.bundleId, audioChunks: entry.audioChunks }));
    const record = pending.then(async () => {
      if (jpeg) await replaceImage(jpeg);
      stats.total++;
      stats.firstAt ??= entry.receivedAt;
      stats.lastAt = entry.receivedAt;
      if (entry.event === "start") stats.lastStart = entry;
      if (entry.event === "stop") stats.lastStop = entry;
      stats.recent.push(entry);
      if (stats.recent.length > 50) stats.recent.shift();
    });
    pending = record.catch(() => {});
    await record;
    if (jpeg) void media.describe(frame, entry.receivedAt);
    return { ok: true, seq: entry.seq };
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
    const key = await media.credentials();
    if (!key) return reply.code(503).send({ message: "没有配置硅基流动 key" });
    const ts = now();
    while (audioStarts.length && ts - audioStarts[0] >= 60_000) audioStarts.shift();
    if (audioStarts.length >= 12) return reply.code(429).send({ message: "音频上传太频繁" });
    audioStarts.push(ts);
    void media.transcribe(req.body, key, ts);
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
    console.log("[cowatch] probe", JSON.stringify(entry));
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
    ...stats, probes, hasKey: !!await media.credentials(),
    transcripts: media.transcripts, visions: media.visions, asrModel: media.asrModel, visionModel: media.visionModel,
  }));
  app.get("/api/cowatch/last.jpg", privateRoute, async (_req, reply) => {
    try {
      await checkFrameDir();
      return reply.type("image/jpeg").send(await readFile(imagePath));
    } catch (error) {
      if (error.code === "ENOENT") return reply.code(404).send({ message: "还没有收到共看画面" });
      throw error;
    }
  });
}
