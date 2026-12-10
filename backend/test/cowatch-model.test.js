import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";

test("共看复用聊天模型、人设和近期消息，素材不写入真实聊天存储", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const old = process.env.ECHO_DATA_DIR;
  process.env.ECHO_DATA_DIR = dir;
  t.after(() => { if (old === undefined) delete process.env.ECHO_DATA_DIR; else process.env.ECHO_DATA_DIR = old; });
  const { paths, writeJSON, writeText, ensureDataTree } = await import("../src/storage.js");
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const { readChat, mutateChat } = await import("../src/chat-store.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  await ensureDataTree(dir);
  await writeText(paths.agents(dir), "我是一起看鸟的老朋友");
  await writeJSON(paths.config(dir), { apiMode: "official", provider: "openai", model: "gpt-5",
    officialModels: { openai: "gpt-5" }, officialKeys: { openai: "fixture-key" } });
  await mutateChat(chat => { chat.messages.push({ id: "yesterday", role: "user", text: "昨天的鹦鹉", at: 100 },
    { id: "old-cowatch", role: "user", text: "旧版共看原话", source: "共看", at: 101 }); });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return String(url).endsWith("/responses") ? Response.json({ output_text: "它还会点头呢。" })
      : Response.json({ choices: [{ message: { content: "还在呢。" } }] });
  });
  const talk = await createCowatchTalk({ env: { ECHO_DATA_DIR: dir }, now: () => 100000, debounceMs: 1 });
  t.after(() => talk.close());
  await talk.setLevel("mute");
  await talk.heartbeat("start", 100000);
  const frame = "一只蓝鸟\n页面：视频\n剧名：《蓝鸟守候》\n标题：《蓝鸟守候》第3集";
  await talk.observe("vision", 100000, frame);
  await talk.observe("vision", 100000, frame);
  await talk.observe("audio", 100000, "鸟鸣");
  await talk.say("你看呢");
  for (let i = 0; i < 200 && !talk.inbox().length; i++) await delay(5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
  assert.equal(calls[0].body.model, "gpt-5");
  const prompt = JSON.stringify(calls[0].body.input);
  for (const snippet of ["一起看鸟的老朋友", "昨天的鹦鹉", "画面：一只蓝鸟", "视频里的声音：鸟鸣", "你看呢"]) assert.ok(prompt.includes(snippet));
  assert.equal(prompt.includes("旧版共看原话"), false);
  assert.deepEqual((await readChat()).messages.map(m => m.text), ["昨天的鹦鹉", "旧版共看原话"]);
  const [out] = talk.inbox();
  assert.equal(out.ja, undefined);
  assert.deepEqual((await talk.detail(out.sessionId)).messages.map(m => m.zh), ["你看呢", "它还会点头呢。"]);
  await talk.acknowledge(talk.inbox()[0].id);
  await mutateChat(chat => { chat.messages.push({ id: "window-choice", role: "echo", text: "换好了",
    via: "api", modelConnection: "official:openai", model: "gpt-5.1", at: 100001 }); });
  await talk.say("继续看");
  for (let i = 0; i < 200 && !talk.inbox().length; i++) await delay(5);
  assert.equal(calls[1].body.model, "gpt-5.1");
  const secondInput = JSON.stringify(calls[1].body.input);
  assert.ok(secondInput.includes("你：它还会点头呢。"));
  assert.equal(secondInput.includes("祂：它还会点头呢。"), false);

  const app = Fastify();
  t.after(() => app.close());
  await app.register(chatRoute);
  const preview = () => app.inject({ method: "POST", url: "/api/prompt-presets/preview", payload: {
    messages: [{ id: "old-cowatch", role: "user", source: "共看", text: "旧版共看原话" }, { role: "user", text: "今天说什么" }],
  } });
  const fromAPI = await preview();
  assert.equal(fromAPI.statusCode, 200);
  const apiPrompt = fromAPI.json().messages.map(message => message.content).join("\n");
  assert.equal(apiPrompt.split("最近一起看过：").length, 2);
  assert.match(apiPrompt, /最近一起看过：《蓝鸟守候》第3集，1 月 1 日/);
  assert.doesNotMatch(apiPrompt, /旧版共看原话|它还会点头呢/);

  await writeJSON(paths.config(dir), { apiMode: "codex" });
  const fromCodex = await preview();
  assert.equal(fromCodex.statusCode, 200);
  const codexPrompt = fromCodex.json().messages[0].content;
  assert.equal(codexPrompt.split("最近一起看过：").length, 2);
  assert.doesNotMatch(codexPrompt, /旧版共看原话|它还会点头呢/);

  await writeJSON(paths.config(dir), { apiMode: "custom", activePresetId: "serein-test", model: "same-model",
    presets: [{ id: "serein-test", name: "Serein", url: "http://127.0.0.1:18217/v1", model: "same-model", apiKey: "fixture" }] });
  await talk.close();
  const gateway = await createCowatchTalk({ env: { ECHO_DATA_DIR: dir }, now: () => 101000, debounceMs: 1,
    getHistory: async () => ({ messages: [{ role: "user", text: "日常原话" }] }) });
  t.after(() => gateway.close());
  await gateway.heartbeat(undefined, 101000);
  await gateway.say("继续陪我");
  for (let i = 0; i < 200 && calls.length < 3; i++) await delay(5);
  const request = calls[2];
  assert.equal(request.body.model, "same-model");
  assert.deepEqual(request.body.serein, { memory: false, window_id: "cowatch-" + gateway.sessionId() });
  for (const { role, content } of request.body.messages) {
    if (role !== "system") assert.match(content, /^<attachment type="echo-cowatch">[\s\S]+<\/attachment>$/);
  }
  for (let i = 0; i < 200 && gateway.inbox().length < 2; i++) await delay(5);

});
