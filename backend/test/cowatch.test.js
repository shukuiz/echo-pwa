import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import { createLehui } from "../src/lehui.js";

const origin = "https://echo.example";
const password = "cowatch-fixture-password-123";
const token = "cowatch-test-token";
const heartbeat = "/api/cowatch/heartbeat";
const audio = "/api/cowatch/audio";
const status = "/api/cowatch/status";
const image = "/api/cowatch/last.jpg";

async function setup(t, {
  configured = true, login = true, siliconflow = {}, now,
  fetchImpl = () => { throw new Error("Unexpected SiliconFlow request"); },
} = {}) {
  const { default: cowatchRoute } = await import("../src/routes/cowatch.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-test-"));
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const env = {
    ECHO_DATA_DIR: dir,
    ...siliconflow,
    ...(configured && { ECHO_COWATCH_TOKEN: token }),
    ...(login && { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password }),
  };
  const secured = installAuth(app, env);
  const frameDir = join(dir, "echo-cowatch");
  const lehui = createLehui({ dir });
  await app.register(cowatchRoute, { secured, env, frameDir, fetchImpl, now, lehui });
  return { app, frameDir, lehui };
}

function post(app, payload, value = token) {
  const headers = value === null ? {} : { "x-cowatch-token": value };
  return app.inject({ method: "POST", url: heartbeat, headers, payload });
}

async function loginHeaders(app) {
  const login = await app.inject({
    method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password },
  });
  assert.equal(login.statusCode, 200);
  return { cookie: login.headers["set-cookie"].split(";")[0] };
}

test("heartbeat requires the token and accepts it without a session or Origin", async (t) => {
  const { app } = await setup(t);
  assert.equal((await post(app, { seq: 1 }, null)).statusCode, 401);
  assert.equal((await post(app, { seq: 1 }, "wrong-token")).statusCode, 401);
  const response = await post(app, { seq: 1 });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { ok: true, seq: 1 });
});

test("heartbeat returns 503 when the server token is absent", async (t) => {
  const { app } = await setup(t, { configured: false });
  assert.equal((await post(app, { seq: 1 })).statusCode, 503);
  assert.equal((await post(app, { seq: 1 }, null)).statusCode, 503);
});

test("status and the latest image require a session, including in legacy direct mode", async (t) => {
  for (const login of [true, false]) {
    const { app } = await setup(t, { login });
    for (const url of [status, image]) {
      assert.equal((await app.inject({ url, headers: { "x-cowatch-token": token } })).statusCode, 401);
    }
  }
});

test("status keeps 50 metadata records and serves only the latest image", async (t) => {
  const { app, frameDir } = await setup(t);
  const headers = await loginHeaders(app);
  const firstFrame = await readFile(new URL("../../public/wallpapers/default.jpg", import.meta.url));
  const latestFrame = await readFile(new URL("../../public/wallpapers/desktop-photo.jpg", import.meta.url));
  assert.equal((await app.inject({ url: image, headers })).statusCode, 404);
  await post(app, { seq: 1, event: "start" });
  for (let seq = 2; seq <= 53; seq++) {
    const frame = seq === 2 ? firstFrame : seq === 53 ? latestFrame : undefined;
    assert.equal((await post(app, { seq, changed: 0.5, memMB: 20, frame: frame?.toString("base64") })).statusCode, 200);
  }
  await post(app, { seq: 54, event: "stop" });

  const response = await app.inject({ url: status, headers });
  assert.equal(response.statusCode, 200);
  const stats = response.json();
  assert.equal(stats.total, 54);
  assert.equal(stats.recent.length, 50);
  assert.equal(stats.recent[0].seq, 5);
  assert.equal(stats.recent.at(-1).seq, 54);
  assert.equal(stats.recent.find(({ seq }) => seq === 53).memMB, 20);
  assert.ok(stats.recent.every((entry) => !Object.hasOwn(entry, "frame")));
  assert.equal(stats.lastStart.seq, 1);
  assert.equal(stats.lastStop.seq, 54);
  assert.equal(stats.firstAt, stats.lastStart.receivedAt);
  assert.equal(stats.lastAt, stats.lastStop.receivedAt);

  const latest = await app.inject({ url: image, headers });
  assert.equal(latest.statusCode, 200);
  assert.equal(latest.headers["content-type"], "image/jpeg");
  assert.equal(latest.headers["cache-control"], "no-store");
  assert.deepEqual(latest.rawPayload, latestFrame);
  assert.deepEqual(await readdir(frameDir), ["last.jpg"]);
});

test("heartbeat rejects bodies larger than 512 KiB", async (t) => {
  const { app } = await setup(t);
  assert.equal((await post(app, { seq: 1, frame: "a".repeat(512 * 1024) })).statusCode, 413);
});

function wav() {
  const buffer = Buffer.alloc(44 + 64_000);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16_000, 24);
  buffer.writeUInt32LE(32_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(buffer.length - 44, 40);
  return buffer;
}

function postAudio(app, { payload = wav(), value = token, type = "audio/wav" } = {}) {
  const headers = { "content-type": type, ...(value === null ? {} : { "x-cowatch-token": value }) };
  return app.inject({ method: "POST", url: audio, headers, payload });
}

async function readStatus(app, headers) {
  const response = await app.inject({ url: status, headers });
  assert.equal(response.statusCode, 200);
  return response.json();
}

test("audio uses the shared token and accepts only valid 16 kHz mono PCM WAV up to 1 MiB", async (t) => {
  let submitted = 0;
  const { app } = await setup(t, {
    siliconflow: { ECHO_SILICONFLOW_KEY: "asr-fixture-key" },
    fetchImpl: async () => { submitted++; return Response.json({ text: "" }); },
  });
  assert.equal((await postAudio(app, { value: null })).statusCode, 401);
  assert.equal((await postAudio(app, { value: "wrong-token" })).statusCode, 401);
  assert.equal((await postAudio(app, { type: "application/octet-stream" })).statusCode, 400);
  for (const change of [
    (file) => file.write("RIFX", 0),
    (file) => file.write("AVI ", 8),
    (file) => file.writeUInt16LE(3, 20),
    (file) => file.writeUInt16LE(2, 22),
    (file) => file.writeUInt32LE(48_000, 24),
    (file) => file.writeUInt16LE(8, 34),
    (file) => file.writeUInt32LE(64_002, 40),
  ]) {
    const payload = wav();
    change(payload);
    assert.equal((await postAudio(app, { payload })).statusCode, 400);
  }
  assert.equal((await postAudio(app, { payload: Buffer.alloc(1) })).statusCode, 400);
  assert.equal((await postAudio(app, { payload: Buffer.alloc(1024 * 1024 + 1) })).statusCode, 413);
  assert.equal(submitted, 0);
  assert.equal((await postAudio(app)).statusCode, 202);
  const unconfigured = await setup(t, { configured: false });
  assert.equal((await postAudio(unconfigured.app)).statusCode, 503);
});

test("audio accepts at most 12 segments in any rolling minute", async (t) => {
  let clock = 1_000;
  let submitted = 0;
  const { app } = await setup(t, {
    now: () => clock,
    siliconflow: { ECHO_SILICONFLOW_KEY: "asr-fixture-key" },
    fetchImpl: async () => { submitted++; return Response.json({ text: "" }); },
  });
  for (let i = 0; i < 12; i++) assert.equal((await postAudio(app)).statusCode, 202);
  clock += 59_999;
  assert.equal((await postAudio(app)).statusCode, 429);
  clock++;
  assert.equal((await postAudio(app)).statusCode, 202);
  assert.equal(submitted, 13);
});

test("without an eligible SiliconFlow key, audio reports 503 and vision skips new frames", async (t) => {
  let submitted = 0;
  const { app, lehui } = await setup(t, { fetchImpl: async () => { submitted++; } });
  const headers = await loginHeaders(app);
  const response = await postAudio(app);
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().message, "没有配置硅基流动 key");
  await lehui.saveSettings({ baseUrl: "https://api.siliconflow.cn.example/v1", model: "image", size: "512x512", apiKey: "unrelated-key" });
  assert.equal((await postAudio(app)).statusCode, 503);
  assert.equal((await post(app, { seq: 1, frame: "/9j/2Q==" })).statusCode, 200);
  const result = await readStatus(app, headers);
  assert.equal(result.hasKey, false);
  assert.deepEqual(result.transcripts, []);
  assert.deepEqual(result.visions, []);
  assert.equal(submitted, 0);
});

test("audio forwards multipart WAV, reuses the saved key and records cleaned text after accepting the upload", async (t) => {
  let finish;
  const upstream = new Promise((resolve) => { finish = resolve; });
  let request;
  const { app, lehui } = await setup(t, {
    now: () => 1_000,
    fetchImpl: (url, options) => { request = { url, ...options }; return upstream; },
  });
  await lehui.saveSettings({ baseUrl: "https://api.siliconflow.cn/v1", model: "image", size: "512x512", apiKey: "saved-asr-key" });
  const headers = await loginHeaders(app);
  assert.equal((await postAudio(app)).statusCode, 202);
  assert.deepEqual((await readStatus(app, headers)).transcripts, []);
  assert.equal(String(request.url), "https://api.siliconflow.cn/v1/audio/transcriptions");
  assert.equal(request.headers.Authorization, "Bearer saved-asr-key");
  assert.equal(request.body.get("model"), "FunAudioLLM/SenseVoiceSmall");
  const file = request.body.get("file");
  assert.equal(file.type, "audio/wav");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), wav());
  finish(Response.json({ text: "<|zh|><|NEUTRAL|> 你好<|Speech|>，世界 <|withitn|>" }));
  await setImmediate();
  const result = await readStatus(app, headers);
  assert.deepEqual(result.transcripts, [{ ts: 1_000, text: "你好，世界" }]);
  assert.equal(result.hasKey, true);
  assert.equal(result.asrModel, "FunAudioLLM/SenseVoiceSmall");
  assert.equal(JSON.stringify(result).includes("saved-asr-key"), false);
});

test("status keeps the newest 30 transcripts by segment time even when ASR finishes out of order", async (t) => {
  let clock = 0;
  const pending = [];
  const { app } = await setup(t, {
    now: () => clock,
    siliconflow: { ECHO_SILICONFLOW_KEY: "asr-fixture-key", ECHO_COWATCH_ASR_MODEL: "test-asr" },
    fetchImpl: (_url, { body }) => new Promise((resolve) => {
      assert.equal(body.get("model"), "test-asr");
      pending.push(resolve);
    }),
  });
  const headers = await loginHeaders(app);
  for (let i = 0; i < 33; i++) {
    clock = i * 10_000;
    assert.equal((await postAudio(app)).statusCode, 202);
    // The last four upstream responses arrive in reverse order.
    if (i < 29) pending[i](Response.json({ text: String(i) }));
  }
  for (let i = 32; i >= 29; i--) pending[i](Response.json({ text: String(i) }));
  await setImmediate();
  const { transcripts } = await readStatus(app, headers);
  assert.deepEqual(transcripts, Array.from({ length: 30 }, (_, i) => ({ ts: (i + 3) * 10_000, text: String(i + 3) })));
});

test("a saved SiliconFlow .com key stays out of status even if the provider echoes it", async (t) => {
  const key = "fixture-com-key";
  const requests = [];
  let visionRequested;
  const visionStarted = new Promise((resolve) => { visionRequested = resolve; });
  const { app, lehui } = await setup(t, {
    fetchImpl: async (url, { headers }) => {
      requests.push({ origin: url.origin, auth: headers.Authorization });
      if (url.pathname.endsWith("/transcriptions")) return Response.json({ text: `听到 ${key}` });
      visionRequested();
      return Response.json({ choices: [{ message: { content: `看到 ${key}` } }] });
    },
  });
  await lehui.saveSettings({ baseUrl: "https://api.siliconflow.com/v1", model: "image", size: "512x512", apiKey: key });
  const headers = await loginHeaders(app);
  assert.equal((await postAudio(app)).statusCode, 202);
  assert.equal((await post(app, { seq: 1, frame: "/9j/2Q==" })).statusCode, 200);
  // Vision reads the saved key asynchronously, independently of the heartbeat.
  await visionStarted;
  await setImmediate();
  const result = await readStatus(app, headers);
  assert.deepEqual(requests, Array(2).fill({ origin: "https://api.siliconflow.com", auth: `Bearer ${key}` }));
  assert.equal(result.transcripts[0].text, "听到 〔已隐藏〕");
  assert.equal(result.visions[0].text, "看到 〔已隐藏〕");
  assert.equal(JSON.stringify(result).includes(key), false);
});

test("vision skips frames within eight seconds and while a request is in flight", async (t) => {
  let clock = 1_000;
  let finishSecond;
  const second = new Promise((resolve) => { finishSecond = resolve; });
  const requests = [];
  const { app, lehui } = await setup(t, {
    now: () => clock,
    siliconflow: { ECHO_SILICONFLOW_KEY: "vision-fixture-key", ECHO_COWATCH_VISION_MODEL: "test-vision" },
    fetchImpl: (url, options) => {
      requests.push({ url, ...options });
      return requests.length === 2 ? second : Promise.resolve(Response.json({ choices: [{ message: { content: " 第一张图 " } }] }));
    },
  });
  await lehui.saveSettings({ baseUrl: "https://api.siliconflow.com/v1", model: "image", size: "512x512", apiKey: "ignored-key" });
  const headers = await loginHeaders(app);
  const frame = "/9j/2Q==";
  assert.equal((await post(app, { seq: 1, audioChunks: 3 })).statusCode, 200);
  assert.equal(requests.length, 0);
  assert.equal((await post(app, { seq: 2, frame })).statusCode, 200);
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.equal(String(request.url), "https://api.siliconflow.cn/v1/chat/completions");
  assert.equal(request.headers.Authorization, "Bearer vision-fixture-key");
  const payload = JSON.parse(request.body);
  assert.equal(payload.model, "test-vision");
  assert.equal(payload.enable_thinking, false);
  assert.equal(payload.max_tokens, 200);
  assert.deepEqual(payload.messages[0].content.find(({ type }) => type === "image_url"), {
    type: "image_url", image_url: { url: `data:image/jpeg;base64,${frame}` },
  });
  await setImmediate();
  assert.deepEqual((await readStatus(app, headers)).visions, [{ ts: 1_000, text: "第一张图" }]);
  clock += 7_999;
  assert.equal((await post(app, { seq: 3, frame })).statusCode, 200);
  assert.equal(requests.length, 1);
  clock++;
  assert.equal((await post(app, { seq: 4, frame })).statusCode, 200);
  assert.equal(requests.length, 2);
  clock += 8_000;
  assert.equal((await post(app, { seq: 5, frame })).statusCode, 200);
  assert.equal(requests.length, 2);
  finishSecond(Response.json({ choices: [{ message: { content: "第二张图" } }] }));
  await setImmediate();
  const result = await readStatus(app, headers);
  assert.equal(result.visionModel, "test-vision");
  assert.equal(result.recent[0].audioChunks, 3);
  assert.deepEqual(result.visions, [{ ts: 1_000, text: "第一张图" }, { ts: 9_000, text: "第二张图" }]);
});

test('cowatch transcript tags become plain hints', async () => {
  const { cleanTranscript } = await import('../src/cowatch-media.js');
  assert.equal(cleanTranscript('🎼最羸弱的时候。😊'), '（有背景音乐）最羸弱的时候。');
  assert.equal(cleanTranscript('章鱼中邪了。😡'), '（语气生气）章鱼中邪了。');
  assert.equal(cleanTranscript('<|zh|>你好😊'), '你好');
  assert.equal(cleanTranscript('🎼😊'), '');
});
