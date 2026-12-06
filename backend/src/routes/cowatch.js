import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  },
};

function hash(value) {
  return createHash("sha256").update(value).digest();
}

export default async function cowatchRoute(app, {
  secured = false, env = process.env, frameDir = join(tmpdir(), "echo-cowatch"),
} = {}) {
  const token = env.ECHO_COWATCH_TOKEN;
  const expectedToken = token ? hash(token) : null;
  const imagePath = join(frameDir, "last.jpg");
  const stats = { total: 0, firstAt: null, lastAt: null, lastStart: null, lastStop: null, recent: [], rejected: 0, lastRejected: null };
  let pending = Promise.resolve();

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
    async onRequest(req, reply) {
      reply.header("Cache-Control", "no-store");
      if (!expectedToken) return reply.code(503).send({ message: "共看令牌未配置" });
      const input = req.headers["x-cowatch-token"];
      if (typeof input !== "string" || !timingSafeEqual(hash(input), expectedToken)) {
        stats.rejected++;
        console.log("[cowatch] rejected", JSON.stringify({ tokenSent: typeof input === "string" && input.length > 0 }));
        stats.lastRejected = { at: Date.now(), tokenSent: typeof input === "string" && input.length > 0 };
        return reply.code(401).send({ message: "共看令牌无效" });
      }
    },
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
    const entry = { ...metadata, receivedAt: Date.now() };
    console.log("[cowatch] heartbeat", JSON.stringify({ seq: entry.seq, event: entry.event, bytes: entry.bytes,
      memMB: entry.memMB, appGroupOK: entry.appGroupOK, bundleId: entry.bundleId }));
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
    return { ok: true, seq: entry.seq };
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
  app.get("/api/cowatch/status", privateRoute, async () => ({ ...stats, probes }));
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
