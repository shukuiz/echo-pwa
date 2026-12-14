import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("耳边通过所选连接转发文字和语音，不修改聊天、配置或角色资料", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-erbian-test-"));
  process.env.ECHO_DATA_DIR = dir;
  process.env.NO_PROXY = "api.minimax.io";
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { default: erbianRoute } = await import("../src/routes/erbian.js");
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { installAuth } = await import("../src/auth.js");
  const origin = "https://device.example";
  const password = "test-password-only-not-a-secret";
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(erbianRoute, { secured });
  await ensureDataTree(dir);

  const settings = {
    apiMode: "official", provider: "openai", model: "gpt-5-mini",
    officialKeys: { openai: "official-key-000" },
    presets: [{ id: "window", name: "窗内连接", url: "https://window.example/v1", apiKey: "window-key-000", model: "window-model" }],
    modelPresets: [{ id: "story", name: "故事模型", mode: "custom", presetId: "window", model: "story-model" }],
    charName: "甲",
    voice: { enabled: true, baseUrl: "https://api.minimax.io", apiKey: "voice-key-000", voiceId: "read-aloud", ttsModel: "speech-2.8-hd", speed: 1.2 },
  };
  await writeJSON(paths.config(dir), settings);
  await writeJSON(paths.store(dir), { memory: [
    { tab: "persona", title: "语气", text: "短句和轻声" },
    { tab: "persona", text: "已归档设定", status: "archived" },
    { tab: "text", text: "用户私人资料" },
  ] });
  await writeFile(paths.agents(dir), "当前说明书");
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  assert.equal(login.statusCode, 200);
  const headers = { origin, cookie: login.headers["set-cookie"].split(";")[0] };
  const base = "/api/erbian";
  const get = (endpoint) => app.inject({ url: base + endpoint, headers });
  const post = (endpoint, payload) => app.inject({ method: "POST", url: base + endpoint, headers, payload });
  const { indexFile, windowsDir } = await import("../src/windows-store.js");
  await mkdir(windowsDir(dir), { recursive: true });
  await writeJSON(indexFile(dir), { activeId: "w1", windows: [{ id: "w1", worldbooks: ["active-card"] }] });
  await writeJSON(paths.filesIndex(dir), ["active-card", "other-card"].map(id => ({ id, kind: "worldbook", stored: id + ".json" })));
  for (const id of ["active-card", "other-card"]) {
    await writeJSON(path.join(paths.files(dir), id + ".json"), {
      title: id, format: "PNG 角色卡", entries: [{ title: "性格", constant: true, content: id + "的角色设定" }],
    });
  }
  const baseline = (await readdir(dir, { recursive: true })).sort();
  const config = await readFile(paths.config(dir), "utf8");
  const draftKey = "draft-key-000";
  const title = "桥上的邮差";
  const story = "他把信放进了邮袋。";
  const custom = { mode: "custom", url: "https://story.example/v1///", apiKey: draftKey, model: "story-model" };
  const mockMp3 = "494433000000";
  let upstreamError;
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (upstreamError) return new Response(upstreamError, { status: 429 });
    if (url.endsWith("/models")) return Response.json({ data: [{ id: "b" }, { id: draftKey }, { id: "a" }, { id: "b" }] });
    if (url.endsWith("/responses")) return Response.json({ output: [{ content: [{ type: "output_text", text: title }, { type: "output_text", text: "\n\n" + story }] }] });
    if (url.includes("/v1/t2a_v2")) return Response.json({ data: { audio: mockMp3 }, base_resp: { status_code: 0 } });
    return Response.json({ choices: [{ message: { content: title + "\n\n" + story } }] });
  });

  await t.test("当前角色、声音及窗口模型按配置更新，凭据和无关记忆不出接口", async () => {
    assert.equal((await app.inject({ url: base + "/context" })).statusCode, 401);
    const original = await get("/context?chatConnection=custom:window&chatModel=window-override");
    assert.equal(original.statusCode, 200, original.body);
    assert.equal(original.headers["cache-control"], "no-store");
    const ctx = original.json();
    assert.equal(ctx.character, "甲");
    assert.equal(ctx.self, "她");
    assert.equal(ctx.connection, "窗内连接 · window-override");
    assert.match(ctx.card, /当前说明书[\s\S]*短句和轻声/);
    assert.match(ctx.card, /active-card的角色设定/);
    assert.doesNotMatch(original.body, /other-card|已归档设定|用户私人资料|key-000/);
    assert.equal(ctx.voice.configured, true);
    assert.equal(ctx.voice.voiceId, "read-aloud");
    assert.ok(ctx.voice.presets.length);
    assert.equal(fetchMock.mock.callCount(), 0);

    await writeJSON(paths.config(dir), { ...settings, charName: "", voice: { ...settings.voice, speed: 0.9 } });
    const latest = (await get("/context")).json();
    assert.equal(latest.character, "祂");
    assert.notEqual(latest.voice.cacheKey, ctx.voice.cacheKey);
    await writeJSON(paths.config(dir), settings);
  });

  await t.test("跟随聊天支持 Responses，预设保留自己的地址和模型", async () => {
    const input = { system: "写一篇故事", user: "主题：桥" };
    const response = await post("/text", { ...input, connection: { mode: "chat" } });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { text: title + "\n\n" + story });
    const [url, options] = fetchMock.mock.calls.at(-1).arguments;
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(options.headers.Authorization, "Bearer official-key-000");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body), {
      model: "gpt-5-mini", input: [{ role: "system", content: input.system }, { role: "user", content: input.user }], store: false,
    });

    const preset = await post("/text", { ...input, connection: { mode: "preset", presetId: "story" } });
    assert.equal(preset.statusCode, 200, preset.body);
    const [presetUrl, presetOptions] = fetchMock.mock.calls.at(-1).arguments;
    assert.equal(presetUrl, "https://window.example/v1/chat/completions");
    assert.equal(presetOptions.headers.Authorization, "Bearer window-key-000");
    assert.equal(JSON.parse(presetOptions.body).model, "story-model");
  });

  await t.test("单独连接只用本次请求的 Key，过滤回显和上游错误正文", async () => {
    const listed = await post("/models", { connection: { ...custom, model: "" } });
    assert.equal(listed.statusCode, 200, listed.body);
    assert.deepEqual(listed.json(), { models: ["a", "b"] });
    const [url, options] = fetchMock.mock.calls.at(-1).arguments;
    assert.equal(url, "https://story.example/v1/models");
    assert.equal(options.headers.Authorization, "Bearer " + draftKey);
    const checked = await post("/test", { connection: custom });
    assert.equal(checked.statusCode, 200, checked.body);
    assert.deepEqual(checked.json(), { ok: true });
    const count = fetchMock.mock.callCount();
    const invalid = await post("/models", { connection: { ...custom, url: "https://user:pass@story.example/v1" } });
    assert.equal(invalid.statusCode, 400);
    assert.equal(fetchMock.mock.callCount(), count);
    upstreamError = draftKey + story;
    try {
      const rejected = await post("/text", { connection: custom, system: "写故事", user: "桥" });
      assert.equal(rejected.statusCode, 502);
      assert.match(rejected.json().message, /429/);
      assert.doesNotMatch(rejected.body, /draft-key-000|他把信/);
    } finally {
      upstreamError = undefined;
    }
  });

  await t.test("TTS 只转发已确认段落、沿用 MiniMax 设置，并允许耳边单独选音色", async () => {
    const result = await post("/tts", { text: story, voiceId: "audiobook_male_1" });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.equal(result.headers["content-type"], "audio/mpeg");
    assert.deepEqual(result.rawPayload, Buffer.from(mockMp3, "hex"));
    const [url, options] = fetchMock.mock.calls.at(-1).arguments;
    assert.equal(url, "https://api.minimax.io/v1/t2a_v2");
    assert.equal(options.headers.Authorization, "Bearer voice-key-000");
    const body = JSON.parse(options.body);
    assert.deepEqual(body.voice_setting, { voice_id: "audiobook_male_1", speed: 1.2, vol: 1, pitch: 0 });
    assert.equal(body.text, story);
    assert.equal((await post("/tts", { text: "字".repeat(3001) })).statusCode, 400);
  });

  await t.test("无法保证无落盘的连接在转发前拒绝", async () => {
    const count = fetchMock.mock.callCount();
    const refused = await post("/text", {
      connection: { mode: "chat", chatConnection: "codex", chatModel: "gpt-5.4" },
      system: "写故事", user: "桥",
    });
    assert.equal(refused.statusCode, 400);
    assert.match(refused.json().message, /Codex/);
    assert.equal(fetchMock.mock.callCount(), count);
  });
  assert.deepEqual((await readdir(dir, { recursive: true })).sort(),
    [...baseline, "memory/usage-details.json", "memory/usage-log.json"].sort());
  const calls = JSON.parse(await readFile(path.join(dir, "memory/usage-log.json"), "utf8"));
  assert.ok(calls.length > 0 && calls.every(row => row.kind === "耳边"));
  assert.equal(await readFile(paths.config(dir), "utf8"), config);
});
