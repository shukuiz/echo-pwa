import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";

const dir = await mkdtemp(path.join(tmpdir(), "echo-lehui-test-"));
process.env.ECHO_DATA_DIR = dir;
const { installAuth } = await import("../src/auth.js");
const { parseSongShare, createLehui } = await import("../src/lehui.js");
const { applySettingsPatch, createPreset } = await import("../src/config.js");
const { ensureDataTree } = await import("../src/storage.js");
const { default: chatRoute } = await import("../src/routes/chat.js");
const { default: lehuiRoute } = await import("../src/routes/lehui.js");

test.after(() => rm(dir, { recursive: true, force: true }));

const origin = "https://echo.example.com";
const password = "test-only-echo-password";
const draft = { name: "午夜小站", intro: "还有一站。", description: "有雨的电车", song: { id: 42, name: "末班车", artists: "萧煌奇" } };
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+tmFcAAAAASUVORK5CYII=", "base64");

async function client(t, service, { chat = false } = {}) {
  const app = Fastify();
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(lehuiRoute, { secured, service });
  if (chat) await app.register(chatRoute, { secured, lehuiService: service });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { password }, headers: { origin } });
  const cookie = login.headers["set-cookie"].split(";")[0];
  t.after(() => app.close());
  return {
    app, call: (method, url, payload) => app.inject({ method, url, payload, headers: { cookie, origin } }),
  };
}

test("网易云分享文字、网页地址、hash 地址和 163cn.tv 短链", async () => {
  assert.deepEqual(parseSongShare("分享歌曲《末班车》：https://music.163.com/song?id=42&userid=71（来自网易云音乐）"), { id: 42 });
  assert.deepEqual(parseSongShare("https://music.163.com/#/song?id=42"), { id: 42 });
  assert.deepEqual(parseSongShare("分享 song?id=42"), { id: 42 });
  assert.deepEqual(parseSongShare("分享 163cn.tv/abcDEF_1。"), { short: "https://163cn.tv/abcDEF_1" });
  for (const value of [
    "https://bad.example/song?id=42", "https://music.163.com.bad.example/song?id=42",
    "https://music.163.com/playlist?id=42", "https://music.163.com/song?id=0",
    "https://music.163.com/song?id=9999999999999999", "https://163cn.tv@bad.example/code",
  ]) assert.equal(parseSongShare(value), null);

  const visited = [];
  const service = createLehui({
    dir, request: async (url, opts) => {
      visited.push(url.href);
      assert.equal(opts.publicOnly, true);
      return { status: 302, location: "https://music.163.com/m/song?id=42" };
    },
    musicService: { detail: async id => ({ ...draft.song, id }) },
  });
  assert.deepEqual(await service.song("https://163cn.tv/abc"), draft.song);
  assert.deepEqual(visited, ["https://163cn.tv/abc"]);
});

test("生图需要登录，Key 只在后端保存和发给生图服务", async t => {
  const secret = "test-image-secret-that-must-not-return";
  const filename = path.join(dir, "lehui", "image-settings.json");
  let fail = false;
  const service = createLehui({ dir, request: async (url, options) => {
    assert.equal(url.href, "https://api.siliconflow.cn/v1/images/generations");
    assert.equal(options.headers.Authorization, "Bearer " + secret);
    const body = JSON.parse(options.body);
    assert.equal(body.model, "Kwai-Kolors/Kolors");
    assert.equal(body.image_size, "1024x1024");
    assert.match(body.prompt, /午夜小站[\s\S]*有雨的电车[\s\S]*末班车/);
    if (fail) throw new Error(secret);
    return { status: 200, buffer: Buffer.from(JSON.stringify({ data: [{ b64_json: image.toString("base64") }] })) };
  } });
  const { app, call } = await client(t, service);
  const url = "/api/settings/lehui-images";
  assert.equal((await app.inject({ url })).statusCode, 401);
  const defaults = (await call("GET", url)).json();
  const saved = await call("PUT", url, { ...defaults, apiKey: secret, prompt: "画 {世界名} 和 {场景描述}" });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().hasKey, true);
  assert.equal((await stat(filename)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(filename, "utf8")).apiKey, secret);
  for (const response of [saved, await call("GET", url)]) {
    assert.doesNotMatch(response.body, new RegExp(secret));
    assert.equal("apiKey" in response.json(), false);
  }
  const generated = await call("POST", "/api/lehui/images", draft);
  assert.equal(generated.statusCode, 200);
  assert.doesNotMatch(generated.body, new RegExp(secret));
  assert.equal((await app.inject({ url: generated.json().url })).statusCode, 401);
  const picture = await call("GET", generated.json().url);
  assert.equal(picture.headers["content-type"], "image/png");
  assert.deepEqual(picture.rawPayload, image);
  fail = true;
  const error = await call("POST", "/api/lehui/images", draft);
  assert.equal(error.statusCode, 502);
  assert.doesNotMatch(error.body, new RegExp(secret));
  const changed = await call("PUT", url, { ...defaults, baseUrl: "https://images.example/v1" });
  assert.equal(changed.json().hasKey, false);
});

test("约会沿用窗口选择的接口和实时流，剧情只写进对应唱片", async t => {
  await ensureDataTree(dir);
  const config = await createPreset({ name: "乐会测试", url: "https://reply.example/v1", apiKey: "test-chat-key", model: "saved-model", activate: false });
  await applySettingsPatch({ apiMode: "official", provider: "openai" });
  const service = createLehui({ dir });
  const { call } = await client(t, service, { chat: true });
  const world = (await call("POST", "/api/lehui/worlds", draft)).json();
  const before = (await call("GET", "/api/chat/history")).json();
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  const requests = [];
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://reply.example/v1/chat/completions");
    const req = JSON.parse(opts.body);
    requests.push(req);
    assert.equal(opts.headers.Authorization, "Bearer test-chat-key");
    const frame = value => "data: " + JSON.stringify({ choices: [{ delta: { content: value } }] }) + "\n\n";
    return new Response(frame("他望向窗外。\n") + frame("「再坐一站吧。」") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  const send = (text, mode = "date") => call("POST", "/api/lehui/reply", {
    modelConnection: "custom:" + config.presets.find(row => row.name === "乐会测试").id,
    model: "window-model", lehui: { mode, worldId: world.id, text, hotspot: "车窗" },
  });
  const first = await send("在窗上画个圈");
  assert.equal(first.statusCode, 200);
  assert.match(first.headers["content-type"], /ndjson/);
  assert.match(first.body, /再坐一站吧/);
  assert.equal(requests[0].model, "window-model");
  assert.match(requests[0].messages[0].content, /线下场景[\s\S]*午夜小站[\s\S]*有雨的电车[\s\S]*车窗/);
  const second = await send("指向远处");
  assert.equal(second.statusCode, 200);
  assert.ok(requests[1].messages.some(row => row.role === "assistant" && row.content.includes("再坐一站吧")));
  await send("", "options");
  assert.match(requests[2].messages[0].content, /JSON 字符串数组/);
  const story = (await call("GET", "/api/lehui/worlds/" + world.id + "/story")).json();
  assert.equal(story.turns.length, 2);
  assert.equal((await call("GET", "/api/lehui/worlds/last-train/story")).json().turns.length, 0);
  assert.deepEqual((await call("GET", "/api/chat/history")).json(), before);
});

test("Codex 约会把最近剧情交给临时线程，保留主聊天线程", async t => {
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const calls = [];
  setCodexBridgeForTests({
    busy: false,
    async runTurn(turn) {
      calls.push(turn);
      turn.handlers.onContent("他看向窗外。\n「再坐一站吧。」");
      return { status: "completed" };
    },
  });
  t.after(() => setCodexBridgeForTests(undefined));
  const service = createLehui({ dir });
  const { call } = await client(t, service, { chat: true });
  const send = text => call("POST", "/api/lehui/reply", {
    modelConnection: "codex", model: "gpt-mock", lehui: { mode: "date", worldId: "last-train", text },
  });
  const before = (await call("GET", "/api/chat/history")).json();
  for (const input of ["坐在窗边", "看向窗外"]) {
    const result = await send(input);
    assert.equal(result.statusCode, 200, result.body);
    assert.match(result.body, /再坐一站吧/);
    assert.doesNotMatch(result.body, /"type":"error"/);
  }
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.cfg.model === "gpt-mock" && call.paper.prompt.includes("末班电车")));
  assert.match(JSON.stringify(calls[1].paper.items), /坐在窗边[\s\S]*再坐一站吧/);
  assert.equal((await service.history("last-train")).turns.length, 2);
  assert.deepEqual((await call("GET", "/api/chat/history")).json(), before);
});
