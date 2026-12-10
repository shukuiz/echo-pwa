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
const defaultSettings = { level: "sometimes", microphone: false, readJapanese: true, rememberPlot: true };

async function setup(t, {
  configured = true, login = true, siliconflow = {}, now, talkOptions = {},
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
  const messages = [];
  const fakeTalk = { generateReply: async () => "", getHistory: async () => ({ messages }),
    push: async () => true, ...talkOptions };
  await app.register(cowatchRoute, { secured, env, fetchImpl, now, lehui, talkOptions: fakeTalk });
  return { app, frameDir, dir, messages, lehui };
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
  assert.deepEqual(response.json(), { ok: true, seq: 1, settings: defaultSettings, messages: [] });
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
  await assert.rejects(readdir(frameDir), { code: "ENOENT" });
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
  assert.deepEqual((await readStatus(app, headers)).visions, [{ ts: 1_000, text: "第一张图", page: "unknown" }]);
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
  assert.deepEqual(result.visions, [{ ts: 1_000, text: "第一张图", page: "unknown" }, { ts: 9_000, text: "第二张图", page: "unknown" }]);
});

test('cowatch transcript tags become plain hints', async () => {
  const { cleanTranscript } = await import('../src/cowatch-media.js');
  assert.equal(cleanTranscript('🎼最羸弱的时候。😊'), '（有背景音乐）最羸弱的时候。');
  assert.equal(cleanTranscript('章鱼中邪了。😡'), '（语气生气）章鱼中邪了。');
  assert.equal(cleanTranscript('<|zh|>你好😊'), '你好');
  assert.equal(cleanTranscript('🎼😊'), '');
});

function api(app, path, payload, headers = { "x-cowatch-token": token }) {
  return app.inject({ method: payload === undefined ? "GET" : "POST", url: "/api/cowatch/" + path, headers, payload });
}

async function eventually(check) {
  const deadline = Date.now() + 2000;
  do {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  } while (Date.now() < deadline);
  assert.fail("等待共看结果超时");
}

test("共看入口逐一验证暗号，限制字数、频率、档位与游标", async t => {
  const { app } = await setup(t);
  const missing = await setup(t, { configured: false });
  for (const [path, body] of [["say", { text: "在吗" }], ["plugin/settings"], ["plugin/settings", { level: "quiet" }], ["inbox?after=0"]]) {
    assert.equal((await api(app, path, body, {})).statusCode, 401);
    assert.equal((await api(app, path, body, { "x-cowatch-token": "wrong" })).statusCode, 401);
    assert.equal((await api(missing.app, path, body)).statusCode, 503);
  }
  assert.deepEqual((await api(app, "plugin/settings")).json(), defaultSettings);
  assert.equal((await api(app, "plugin/settings", { level: "constructor" })).statusCode, 400);
  assert.equal((await api(app, "inbox?after=-1")).statusCode, 400);
  for (const text of ["", "  ", "鸟".repeat(501), 123]) assert.equal((await api(app, "say", { text })).statusCode, 400);
  for (let i = 0; i < 30; i++) assert.equal((await api(app, "say", { text: "🐦".repeat(500) })).statusCode, 202);
  assert.equal((await api(app, "say", { text: "还有呢" })).statusCode, 429);
});

test("四档的最短间隔、每视频、滚动小时和当地每日预算", async () => {
  const { canComment } = await import("../src/cowatch-talk.js");
  const at = Date.parse("2026-12-09T06:00:00Z");
  assert.equal(canComment("mute", [], 0, at, 200), false);
  for (const [level, gap, hour, video] of [["quiet", 180000, 4, Infinity], ["sometimes", 60000, 20, 1], ["chatty", 30000, 30, 2]]) {
    assert.equal(canComment(level, [at - gap + 1], 0, at, 200), false);
    assert.equal(canComment(level, [at - gap], 0, at, 200), true);
    if (Number.isFinite(video)) assert.equal(canComment(level, [], video, at, 200), false);
    const full = Array.from({ length: hour }, (_, i) => at - 3599999 + i * gap);
    assert.equal(canComment(level, full, 0, at, 200), false);
    assert.equal(canComment(level, full, 0, at + 1, 200), true);
    assert.equal(canComment(level, [at - 7200000], 0, at, 1), false);
    assert.equal(canComment(level, [at - 86400000], 0, at, 1), true);
  }
});

test("静音下麦克风和打字合并回复，视频声音只作素材，通知逐条确认", async t => {
  const turns = [], pushes = [];
  const captions = ["🎼这是视频😡", "🎼啊！", "<|zh|>你看这个😡"];
  const { app, messages } = await setup(t, {
    siliconflow: { ECHO_SILICONFLOW_KEY: "fixture" },
    talkOptions: { micGraceMs: 0, debounceMs: 80, generateReply: async turn => { turns.push(turn); return "看到了！"; },
      push: async m => { pushes.push(m); return true; } },
    fetchImpl: async url => Response.json(url.pathname.endsWith("transcriptions")
      ? { text: captions.shift() } : { choices: [{ message: { content: "小王在说话\n页面：视频\n博主：小王" } }] }),
  });
  await api(app, "plugin/settings", { level: "mute", microphone: true, rememberPlot: false });
  await post(app, { seq: 1, event: "start", frame: "/9j/2Q==" });
  await postAudio(app);
  for (let i = 0; i < 2; i++) {
    assert.equal((await app.inject({ method: "POST", url: audio + "?source=mic", payload: wav(),
      headers: { "x-cowatch-token": token, "content-type": "audio/wav" } })).statusCode, 202);
  }
  const headers = await loginHeaders(app);
  await eventually(async () => (await readStatus(app, headers)).talk.length === 1);
  await api(app, "say", { text: "好可爱" });
  await eventually(async () => (await api(app, "inbox")).json().length === 1);
  assert.deepEqual(turns.map(t => t.user), ["你看这个\n好可爱"]);
  assert.ok(turns[0].context.includes("视频里的声音：（有背景音乐，语气生气）这是视频"));
  assert.ok(turns[0].context.some(line => line.startsWith("画面：") && line.includes("博主：小王")));
  assert.deepEqual(messages, []);
  const [out] = (await api(app, "inbox")).json();
  const session = (await app.inject({ url: "/api/cowatch/sessions/" + out.sessionId, headers })).json();
  assert.deepEqual(session.messages.map(m => [m.role, m.zh]), [
    ["user", "你看这个"], ["user", "好可爱"], ["echo", "看到了！"],
  ]);
  assert.equal(out.ja, undefined);
  assert.equal(out.title, "祂");
  assert.deepEqual((await post(app, { seq: 2, micChunks: 2, notified: 0 })).json().messages, [out]);
  const stats = await readStatus(app, await loginHeaders(app));
  assert.equal(stats.level, "mute");
  assert.equal(stats.transcripts.length, 1);
  assert.equal(stats.talk.length, 3);
  assert.equal((await api(app, "ack", { ids: [out.id] })).statusCode, 200);
  assert.deepEqual((await post(app, { seq: 3, event: "stop", notified: 1 })).json().messages, []);
  assert.deepEqual((await api(app, "inbox")).json(), []);
  assert.deepEqual(pushes, []);
});

test("同视频不重复，换视频重算，空回复不占额度，超时离线只补推待确认的话", async t => {
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-level-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { ECHO_DATA_DIR: dir, ECHO_COWATCH_DAILY_CAP: "2" };
  let clock = 1000, calls = 0;
  const pushed = [], messages = [];
  const deps = { env, now: () => clock, getHistory: async () => ({ messages }),
    generateReply: async () => ++calls === 1 ? "  " : "挺有意思", push: async m => { pushed.push(m.id); return true; } };
  const talk = await createCowatchTalk(deps);
  t.after(() => talk.close());
  const see = title => talk.observe("vision", clock, "页面：视频\n标题：" + title);
  await talk.setSettings({ rememberPlot: false });
  await see("离线");
  assert.equal(calls, 0);
  await talk.heartbeat("start", clock);
  await see("滑冰");
  await eventually(() => calls === 1);
  await setImmediate();
  assert.deepEqual(talk.inbox(), []);
  await see("滑冰");
  await eventually(() => talk.inbox().length === 1);
  for (let i = 0; i < 3; i++) { clock += 20000; await talk.heartbeat(null, clock); }
  await see("滑冰");
  assert.equal(calls, 2);
  await see("滑雪");
  assert.equal(talk.inbox().length, 1);
  await see("滑雪");
  await eventually(() => talk.inbox().length === 2);
  const [a, b] = talk.inbox();
  await talk.acknowledge(a.id);
  await talk.flush();
  assert.deepEqual(pushed, []);
  clock += 30000;
  await talk.flush();
  await talk.flush();
  assert.deepEqual(pushed, [b.id]);
  assert.deepEqual(talk.inbox(), []);
  await talk.setLevel("chatty");
  await talk.close();
  const restored = await createCowatchTalk(deps);
  t.after(() => restored.close());
  assert.equal(restored.level(), "chatty");
  clock += 30000;
  await restored.heartbeat("start", clock);
  await restored.observe("vision", clock, "页面：视频\n标题：冲浪");
  await setImmediate();
  assert.equal(calls, 3);
});

test("生成期间静音或结束直播会丢弃迟来的主动话语", async t => {
  let finish;
  const { app, messages } = await setup(t, {
    siliconflow: { ECHO_SILICONFLOW_KEY: "fixture" },
    fetchImpl: async () => Response.json({ text: "节目开始" }),
    talkOptions: { generateReply: () => new Promise(resolve => { finish = resolve; }) },
  });
  for (const stop of [false, true]) {
    await post(app, { seq: 1, event: "start" });
    await api(app, "plugin/settings", { level: "chatty" });
    await postAudio(app);
    await eventually(() => !!finish);
    if (stop) await post(app, { seq: 2, event: "stop" });
    else await api(app, "plugin/settings", { level: "mute" });
    finish("迟到的点评");
    finish = undefined;
    await setImmediate();
  }
  assert.deepEqual(messages, []);
});

test("后端重启后继续回复已接收的话，待送通知保留原 id，不重复写聊天", async t => {
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-restart-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const messages = [];
  const deps = { env: { ECHO_DATA_DIR: dir }, now: () => 2000, getHistory: async () => ({ messages }),
    generateReply: async turn => turn.user + "！", push: async () => false };
  const first = await createCowatchTalk(deps);
  await first.setLevel("mute");
  await first.say("这里");
  await first.close();
  const second = await createCowatchTalk({ ...deps, debounceMs: 1 });
  await second.heartbeat("start", 2000);
  await eventually(() => second.inbox().length > 0);
  const [m] = second.inbox();
  await second.close();
  const third = await createCowatchTalk(deps);
  t.after(() => third.close());
  assert.equal(third.level(), "mute");
  assert.deepEqual(third.inbox(), [m]);
  assert.deepEqual(messages, []);
  assert.deepEqual((await third.detail(m.sessionId)).messages.map(row => [row.role, row.zh]), [["user", "这里"], ["echo", "这里！"]]);
  await third.acknowledge(m.id);
  assert.deepEqual(third.inbox(), []);
});

test("她开口会中断慢速点评，优先回答合并后的问题", async t => {
  let pending;
  const turns = [];
  const { app, messages } = await setup(t, {
    siliconflow: { ECHO_SILICONFLOW_KEY: "fixture" },
    fetchImpl: async () => Response.json({ text: "视频配音" }),
    talkOptions: { debounceMs: 5, generateReply: async ({ user, signal }) => {
      turns.push(user);
      if (user) return "一起看吧";
      pending = signal;
      await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    } },
  });
  await post(app, { seq: 1, event: "start" });
  await postAudio(app);
  await eventually(() => !!pending);
  await api(app, "say", { text: "陪我看" });
  await eventually(async () => (await api(app, "inbox")).json().length > 0);
  assert.equal(pending.aborted, true);
  assert.deepEqual(turns, ["", "陪我看"]);
  assert.deepEqual(messages, []);
  const [out] = (await api(app, "inbox")).json();
  const result = await app.inject({ url: "/api/cowatch/sessions/" + out.sessionId, headers: await loginHeaders(app) });
  assert.deepEqual(result.json().messages.map(m => m.zh), ["陪我看", "一起看吧"]);
});

test("麦克风默认不送听写，开麦后过滤晚返回的外放台词", async t => {
  const { isSpeakerEcho } = await import("../src/cowatch-media.js");
  assert.equal(isSpeakerEcho("前面还有别的内容，别回头快跑啊，后面再说很多字", "别回头，快跑啊"), true);
  assert.equal(isSpeakerEcho("别回头快跑啊", "前面说了很多话，别回头，快跑吧，后面还有别的话"), true);
  assert.equal(isSpeakerEcho("别会头快跑", "别回头快跑"), true);
  assert.equal(isSpeakerEcho("我想看下一集", "别回头快跑啊"), false);
  // 2–4 字常见短反应与散落字不误杀，跨段拼接仅匹配连续 >=6 字子串。
  const longLine = "我跟你说啊，这个事情真的不是我想的这样，他当时就在门口站着不说话，我觉得好可怕啊，你信不信他明天还会来";
  for (const shortReaction of ["真的吗", "我不信", "不是吧", "好可爱", "是的", "我真的不信", "我真的不信他"]) {
    assert.equal(isSpeakerEcho(shortReaction, longLine), false);
  }
  assert.equal(isSpeakerEcho("别回头快跑啊", "别回头，快跑吧", { substringOnly: true }), false);
  assert.equal(isSpeakerEcho("前面有字别回头快跑啊后面", "上一段结尾别回头" + "快跑啊下一段开头", { substringOnly: true }), true);
  let asr = 0, finishApp;
  const captions = ["别回头快跑啊", "别回头，快跑啊", "这一集很可爱"];
  const { app } = await setup(t, {
    siliconflow: { ECHO_SILICONFLOW_KEY: "fixture" },
    talkOptions: { micGraceMs: 5, debounceMs: 5 },
    fetchImpl: async () => {
      const text = captions[asr++];
      if (asr === 2) await new Promise(resolve => { finishApp = resolve; });
      return Response.json({ text });
    },
  });
  const mic = () => app.inject({ method: "POST", url: audio, payload: wav(),
    headers: { "x-cowatch-token": token, "content-type": "audio/wav", "x-cowatch-source": "mic" } });
  await post(app, { seq: 1, event: "start" });
  assert.equal((await mic()).statusCode, 202);
  assert.equal(asr, 0);
  await api(app, "plugin/settings", { microphone: true, level: "mute" });
  await mic();
  await postAudio(app);
  await eventually(() => !!finishApp);
  finishApp();
  await mic();
  const headers = await loginHeaders(app);
  await eventually(async () => (await readStatus(app, headers)).talk.length === 1);
  assert.deepEqual((await readStatus(app, headers)).talk.map(row => row.text), ["这一集很可爱"]);
});

test("开麦时跨段外放只拦连续长串，不误杀短句反应", async t => {
  let clock = 20_000;
  let asr = 0;
  const captions = [
    "我跟你说啊这个事情真的不是我想的那样别回头",
    "快跑啊他当时就在门口站着不说话你信不信他明天来",
    "真的吗",
    "别回头快跑啊",
  ];
  const { app } = await setup(t, {
    now: () => clock,
    siliconflow: { ECHO_SILICONFLOW_KEY: "fixture" },
    talkOptions: { micGraceMs: 0, debounceMs: 5 },
    fetchImpl: async () => Response.json({ text: captions[asr++] }),
  });
  const mic = () => app.inject({ method: "POST", url: audio, payload: wav(),
    headers: { "x-cowatch-token": token, "content-type": "audio/wav", "x-cowatch-source": "mic" } });
  await post(app, { seq: 1, event: "start" });
  await api(app, "plugin/settings", { microphone: true, level: "mute" });
  await postAudio(app);
  clock += 5_000;
  await postAudio(app);
  clock += 1_000;
  await mic(); // "真的吗" 应放行
  await mic(); // "别回头快跑啊" 跨两段命中连续 6 字，应拦截
  const headers = await loginHeaders(app);
  await eventually(async () => (await readStatus(app, headers)).talk.length === 1);
  assert.deepEqual((await readStatus(app, headers)).talk.map(row => row.text), ["真的吗"]);
});

test("15 秒内只等逐条确认，在线也补推未确认的一条，重启后不重复补推", async t => {
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-push-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let clock = 1000;
  const pushed = [];
  const deps = { env: { ECHO_DATA_DIR: dir }, now: () => clock, debounceMs: 1,
    getHistory: async () => ({ messages: [] }), generateReply: async () => "好呀",
    push: async message => { pushed.push(message.id); throw new Error("推送服务暂时不可用"); } };
  const talk = await createCowatchTalk(deps);
  t.after(() => talk.close());
  await talk.heartbeat("start", clock);
  await talk.say("第一条");
  await eventually(() => talk.inbox().length === 1);
  clock++;
  await talk.say("第二条");
  await eventually(() => talk.inbox().length === 2);
  const [first, second] = talk.inbox();
  await talk.acknowledge([second.id]);
  assert.deepEqual(talk.inbox().map(row => row.id), [first.id]);
  clock = first.ts + 14_999;
  await talk.flush();
  assert.deepEqual(pushed, []);
  clock++;
  assert.equal(talk.online(), true);
  await Promise.all([talk.flush(), talk.flush()]);
  assert.deepEqual(pushed, [first.id]);
  await talk.close();
  const restored = await createCowatchTalk(deps);
  t.after(() => restored.close());
  await restored.flush();
  assert.deepEqual(pushed, [first.id]);
});

test("桌面设置和记录需要登录，插件用令牌获取相同设置和 WAV", async t => {
  const { app, dir } = await setup(t, { talkOptions: { debounceMs: 1,
    generateReply: async () => '{"ja":"鳥が来たよ。","zh":"小鸟来了。"}', makeVoice: async ja => {
      assert.equal(ja, "鳥が来たよ。");
      return wav();
    } } });
  const { paths, writeJSON } = await import("../src/storage.js");
  await writeJSON(paths.config(dir), { charName: "新角色" });
  const headers = await loginHeaders(app);
  const securedPut = payload => app.inject({ method: "PUT", url: "/api/cowatch/settings", headers: { ...headers, origin }, payload });
  assert.equal((await api(app, "settings")).statusCode, 401);
  assert.equal((await api(app, "sessions")).statusCode, 401);
  assert.equal((await securedPut({ rememberPlot: "true" })).statusCode, 400);
  assert.deepEqual((await securedPut({ microphone: true, rememberPlot: false })).json(),
    { ...defaultSettings, microphone: true, rememberPlot: false });
  assert.equal((await post(app, { seq: 1, event: "start" })).json().settings.microphone, true);
  await api(app, "say", { text: "那里呢？" });
  await eventually(async () => (await api(app, "inbox")).json().length > 0);
  const [out] = (await api(app, "inbox")).json();
  assert.equal(out.title, "新角色");
  assert.equal(out.text, "小鸟来了。\n鳥が来たよ。");
  const audioPath = out.sessionId + "/" + out.voice;
  assert.equal((await api(app, "voice/" + audioPath, undefined, {})).statusCode, 401);
  const fromToken = await api(app, "voice/" + audioPath);
  assert.equal(fromToken.headers["content-type"], "audio/wav");
  const { notificationWav } = await import("../src/cowatch-voice.js");
  assert.deepEqual(fromToken.rawPayload, notificationWav(wav()));
  const fromLogin = await app.inject({ url: "/api/cowatch/sessions/" + out.sessionId + "/voice/" + out.voice,
    headers: { ...headers, range: "bytes=0-1" } });
  assert.equal(fromLogin.statusCode, 206);
  assert.equal(fromLogin.body, "RI");
  const details = await app.inject({ url: "/api/cowatch/sessions/" + out.sessionId, headers });
  assert.equal(details.json().messages.at(-1).voice, out.voice);
  await post(app, { seq: 2, event: "stop" });
  const list = (await app.inject({ url: "/api/cowatch/sessions", headers })).json();
  assert.equal(list.active, null);
  assert.equal(list.sessions[0].echoCount, 1);
});

test("通知安静十分钟仍回复她，结束后回旧通知写回原场", async t => {
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-quiet-"));
  let at = 1000;
  const turns = [];
  const talk = await createCowatchTalk({ env: { ECHO_DATA_DIR: dir }, now: () => at, debounceMs: 2, push: async () => {},
    getHistory: async () => ({ messages: [] }), generateReply: async ({ user }) => { turns.push(user); return "嗯嗯"; } });
  t.after(async () => {
    await talk.close();
    await rm(dir, { recursive: true, force: true });
  });
  await talk.setSettings({ level: "chatty", rememberPlot: false });
  await talk.heartbeat("start", at);
  await talk.silence();
  await talk.observe("vision", at, "页面：视频\n标题：泡茶");
  assert.deepEqual(turns, []);
  await talk.say("我回来啦");
  await eventually(() => talk.inbox().length === 1);
  const [out] = talk.inbox();
  await talk.heartbeat("stop", ++at);
  await talk.heartbeat("start", ++at);
  await talk.say("当时那个杯子呢", at, out);
  await eventually(() => talk.inbox().length === 2);
  assert.deepEqual(turns, ["我回来啦", "当时那个杯子呢"]);
  assert.equal(talk.inbox()[1].sessionId, out.sessionId);
  assert.deepEqual((await talk.detail(out.sessionId)).messages.map(row => row.zh), ["我回来啦", "嗯嗯", "当时那个杯子呢", "嗯嗯"]);
  at += 600_000;
  await talk.heartbeat("start", at);
  await talk.observe("vision", at, "页面：视频\n标题：雨");
  await eventually(() => talk.inbox().some(message => message.sessionId === talk.sessionId()));
  assert.equal(turns.at(-1), "");
});

test("掉线按最后一个心跳结束，持续两小时开启下一场", async t => {
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-duration-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let at = 0;
  const talk = await createCowatchTalk({ env: { ECHO_DATA_DIR: dir }, now: () => at });
  t.after(() => talk.close());
  await talk.setSettings({ level: "mute", rememberPlot: false });
  await talk.heartbeat("start", at);
  const first = talk.sessionId();
  at += 1000;
  await talk.heartbeat(undefined, at);
  at += 30_000;
  assert.equal((await talk.list()).active, null);
  assert.equal((await talk.detail(first)).durationMs, 1000);
  await talk.heartbeat("start", at);
  const second = talk.sessionId(), start = at;
  for (let i = 0; i < 300; i++) {
    at += 24_000;
    await talk.heartbeat(undefined, at);
  }
  assert.notEqual(talk.sessionId(), second);
  assert.equal((await talk.detail(second)).endedAt - start, 7_200_000);
});

test("日语回复支持 JSON、解析失败回落到中文，过长或非 PCM 的 WAV 不使用", async () => {
  const { parseCowatchReply } = await import("../src/cowatch-talk.js");
  const { isPCM16kWav } = await import("../src/cowatch-media.js");
  const { normalizePCM16kWav, pcm16kToWav } = await import("../src/cowatch-voice.js");
  assert.deepEqual(parseCowatchReply('{"ja":"そうだね。","zh":"是啊。"}'), { ja: "そうだね。", zh: "是啊。" });
  assert.deepEqual(parseCowatchReply('{"ja": 无效 JSON}'), { ja: "", zh: '{"ja": 无效 JSON}' });
  assert.deepEqual(parseCowatchReply('{"ja":"ふふ、そうだね。","zh":"ふふ，是啊。ね"}'), { ja: "ふふ、そうだね。", zh: "呵呵，是啊。" });
  assert.deepEqual(parseCowatchReply("只说中文"), { ja: "", zh: "只说中文" });
  assert.equal(parseCowatchReply("字".repeat(300)).zh.length, 240);
  assert.equal(parseCowatchReply("〔略过〕"), null);
  assert.equal(parseCowatchReply('{"ja":"〔略过〕","zh":"〔略过〕"}'), null);
  const data = wav();
  assert.equal(isPCM16kWav(data, 29.99), true);
  assert.equal(isPCM16kWav(data, 1), false);
  // 流式占位头（0xFFFFFFFF）与额外 LIST 块经 normalizePCM16kWav 重封后可用。
  const streaming = wav();
  streaming.writeUInt32LE(0xffffffff, 4);
  streaming.writeUInt32LE(0xffffffff, 40);
  const fixedStreaming = normalizePCM16kWav(streaming, 29.99);
  assert.ok(fixedStreaming && isPCM16kWav(fixedStreaming, 29.99));
  assert.deepEqual(fixedStreaming, wav());
  const listChunk = Buffer.from("LIST\x04\x00\x00\x00INFO", "latin1");
  const withExtra = Buffer.concat([wav().subarray(0, 36), listChunk, wav().subarray(36), Buffer.from("PAD!")]);
  const fixedExtra = normalizePCM16kWav(withExtra, 29.99);
  assert.ok(fixedExtra && isPCM16kWav(fixedExtra, 29.99));
  assert.deepEqual(fixedExtra, wav());
  assert.deepEqual(pcm16kToWav(wav().subarray(44)), wav());
  assert.equal(normalizePCM16kWav(wav(), 1), null);
  data.writeUInt16LE(3, 20);
  assert.equal(isPCM16kWav(data, 29.99), false);
  assert.equal(normalizePCM16kWav(data, 29.99), null);
});

test("场次结束等待已收到的听写，用同一硅基连接整理并写入剧情卡", async t => {
  let at = 10_000, finishAudio, plotRequest;
  const written = [], deleted = [];
  const { app } = await setup(t, {
    now: () => at, siliconflow: { ECHO_SILICONFLOW_KEY: "fixture" },
    fetchImpl: async (url, { body, headers }) => {
      assert.equal(headers.Authorization, "Bearer fixture");
      if (url.pathname.endsWith("/transcriptions")) {
        return new Promise(resolve => { finishAudio = resolve; });
      }
      const request = JSON.parse(body);
      if (typeof request.messages[0].content === "string") {
        plotRequest = request;
        return Response.json({ choices: [{ message: { content: '{"plot":"纪川找到了旧信。","characters":[{"name":"纪川","relation":"调查旧信"}],"ai_take":"我也相信纪川。"}' } }] });
      }
      return Response.json({ choices: [{ message: { content: "纪川走进旧屋。\n页面：视频\n剧名：《雨岸》\n标题：《雨岸》第8集\n字幕：纪川，你看" } }] });
    },
    talkOptions: {
      writeScene: async scene => { written.push(scene); return "scene_" + written.length; },
      deleteScene: async id => { deleted.push(id); },
    },
  });
  const headers = await loginHeaders(app);
  await api(app, "plugin/settings", { level: "mute" });
  await post(app, { seq: 1, event: "start", frame: "/9j/2Q==" });
  const list = await app.inject({ url: "/api/cowatch/sessions", headers });
  const url = "/api/cowatch/sessions/" + list.json().active.id;
  await eventually(async () => (await app.inject({ url, headers })).json().videos.length === 1);
  at += 10_000;
  await post(app, { seq: 2, frame: "/9j/2Q==" });
  await eventually(async () => (await app.inject({ url, headers })).json().videos[0]?.show === "雨岸");
  await postAudio(app);
  await eventually(() => !!finishAudio);
  at++;
  await post(app, { seq: 3, event: "stop" });
  assert.equal(plotRequest, undefined);
  finishAudio(Response.json({ text: "这封旧信是真的。" }));
  await eventually(async () => (await app.inject({ url, headers })).json().memories[0]?.plotId);
  assert.equal(plotRequest.model, "Qwen/Qwen3.5-35B-A3B");
  assert.equal(plotRequest.enable_thinking, false);
  assert.match(plotRequest.messages[0].content, /这封旧信是真的/);
  assert.deepEqual(written.map(scene => scene.title), ["剧情·《雨岸》第8集"]);
  const card = (await app.inject({ url, headers })).json().memories[0];
  const deleteUrl = url + "/records/" + card.key;
  assert.equal((await app.inject({ method: "DELETE", url: deleteUrl, headers: { origin } })).statusCode, 401);
  for (let i = 0; i < 2; i++) {
    assert.equal((await app.inject({ method: "DELETE", url: deleteUrl, headers: { ...headers, origin } })).statusCode, 200);
  }
  assert.deepEqual(deleted, ["scene_1"]);
  assert.deepEqual((await app.inject({ url, headers })).json().memories, []);
});

test("朗读合成沿用配置的音色和速度，响应慢时仍发送通知", async t => {
  const { synthesize } = await import("../src/voice.js");
  const { pcm16kToWav } = await import("../src/cowatch-voice.js");
  let voiceRequest;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    voiceRequest = JSON.parse(options.body);
    const body = voiceRequest.audio_setting.format === "pcm" ? wav().subarray(44) : wav();
    return Response.json({ data: { audio: body.toString("hex") } });
  });
  const cfg = {
    enabled: true, baseUrl: "https://minimax.example", apiKey: "fixture",
    ttsModel: "speech-2.8-turbo", voiceId: "current-voice", speed: 1.2, language: "Japanese",
  };
  const pcm = await synthesize("そばにいるよ。", cfg, undefined, { format: "pcm", sampleRate: 16_000 });
  assert.deepEqual(pcm16kToWav(pcm), wav());
  assert.equal(voiceRequest.audio_setting.format, "pcm");
  assert.equal(voiceRequest.audio_setting.bitrate, undefined);
  const file = await synthesize("そばにいるよ。", cfg, undefined, { format: "wav", sampleRate: 16_000 });
  assert.deepEqual(file, wav());
  assert.equal(voiceRequest.text, "そばにいるよ。");
  assert.equal(voiceRequest.language_boost, "Japanese");
  assert.equal(voiceRequest.voice_setting.voice_id, "current-voice");
  assert.equal(voiceRequest.voice_setting.speed, 1.2);
  assert.equal(voiceRequest.audio_setting.format, "wav");
  assert.equal(voiceRequest.audio_setting.bitrate, undefined);
  let signal;
  const { app } = await setup(t, { talkOptions: { debounceMs: 1, voiceWaitMs: 10,
    generateReply: async () => '{"ja":"そう。","zh":"是啊。"}', makeVoice: (_ja, stop) => {
      signal = stop;
      return new Promise(() => {});
    } } });
  await post(app, { seq: 1, event: "start" });
  await api(app, "say", { text: "我看到了" });
  await eventually(async () => (await api(app, "inbox")).json().length === 1);
  assert.equal(signal.aborted, true);
  assert.equal((await api(app, "inbox")).json()[0].voice, null);
});

test("通知 WAV 保持 16 kHz 单声道 PCM，响度拉齐、不爆音，并保留标准 WAV 头", async () => {
  const { notificationWav, pcm16kToWav } = await import("../src/cowatch-voice.js");
  const pcm = Buffer.alloc(16_000 * 2 * 29);
  pcm.writeInt16LE(1000, 0);
  pcm.writeInt16LE(3000, 2);
  pcm.writeInt16LE(-3000, 4);
  pcm.writeInt16LE(-1000, 6);
  const wav = notificationWav(pcm16kToWav(pcm));
  assert.equal(wav.toString("latin1", 0, 4), "RIFF");
  assert.equal(wav.toString("latin1", 8, 16), "WAVEfmt ");
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16_000);
  assert.equal(wav.readUInt32LE(28), 32_000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString("latin1", 36, 40), "data");
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.equal(wav.readUInt32LE(40) / wav.readUInt32LE(28), 29);
  // 几乎静音时增益封顶 8 倍；超过拐点的峰值被软限幅压住，正负对称。
  assert.equal(wav.readInt16LE(44), 8000);
  const peak = wav.readInt16LE(46);
  assert.ok(peak > 22_937 && peak < 24_000);
  assert.equal(wav.readInt16LE(48), -peak);
  assert.equal(wav.readInt16LE(50), -8000);
  assert.equal(notificationWav(pcm16kToWav(Buffer.alloc(16_000 * 2 * 30))), null);
});

test("通知 WAV 把偏小的说话声拉到约 -16 dBFS，已够响的不再放大", async () => {
  const { notificationWav, pcm16kToWav } = await import("../src/cowatch-voice.js");
  const tone = amplitude => {
    const pcm = Buffer.alloc(16_000 * 2);
    for (let i = 0; i < 16_000; i++) pcm.writeInt16LE(Math.round(amplitude * Math.sin(i / 5)), i * 2);
    return pcm16kToWav(pcm);
  };
  const rms = wav => {
    let sum = 0;
    for (let i = 44; i < wav.length; i += 2) sum += wav.readInt16LE(i) ** 2;
    return Math.sqrt(sum / ((wav.length - 44) / 2));
  };
  const quiet = notificationWav(tone(1770));
  assert.ok(Math.abs(rms(quiet) - 5200) < 300, String(rms(quiet)));
  const loud = tone(20_000);
  assert.ok(Math.abs(rms(notificationWav(loud)) - rms(loud)) < 1500);
});
