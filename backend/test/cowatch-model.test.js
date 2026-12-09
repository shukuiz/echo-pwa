import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test("共看复用聊天模型、人设和近期消息，素材不写入真实聊天存储", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const old = process.env.ECHO_DATA_DIR;
  process.env.ECHO_DATA_DIR = dir;
  t.after(() => { if (old === undefined) delete process.env.ECHO_DATA_DIR; else process.env.ECHO_DATA_DIR = old; });
  const { paths, writeJSON, writeText, ensureDataTree } = await import("../src/storage.js");
  const { createCowatchTalk } = await import("../src/cowatch-talk.js");
  const { readChat, mutateChat } = await import("../src/chat-store.js");
  await ensureDataTree(dir);
  await writeText(paths.agents(dir), "我是一起看鸟的老朋友");
  await writeJSON(paths.config(dir), { apiMode: "official", provider: "openai", model: "gpt-5",
    officialModels: { openai: "gpt-5" }, officialKeys: { openai: "fixture-key" } });
  await mutateChat(chat => { chat.messages.push({ id: "yesterday", role: "user", text: "昨天的鹦鹉", at: 100 }); });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return Response.json({ output_text: "它还会点头呢。" });
  });
  const talk = await createCowatchTalk({ env: { ECHO_DATA_DIR: dir }, now: () => 100000, debounceMs: 1 });
  t.after(() => talk.close());
  await talk.setLevel("mute");
  talk.heartbeat("start", 100000);
  talk.observe("vision", 100000, "一只蓝鸟");
  talk.observe("audio", 100000, "鸟鸣");
  await talk.say("你看呢");
  for (let i = 0; i < 200 && !talk.inbox().length; i++) await delay(5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
  assert.equal(calls[0].body.model, "gpt-5");
  const prompt = JSON.stringify(calls[0].body.input);
  for (const snippet of ["一起看鸟的老朋友", "昨天的鹦鹉", "画面：一只蓝鸟", "视频里的声音：鸟鸣", "你看呢"]) assert.ok(prompt.includes(snippet));
  assert.deepEqual((await readChat()).messages.map(m => m.text), ["昨天的鹦鹉", "你看呢", "它还会点头呢。"]);
  await talk.acknowledge(talk.inbox()[0].id);
  await mutateChat(chat => { chat.messages.push({ id: "window-choice", role: "echo", text: "换好了",
    via: "api", modelConnection: "official:openai", model: "gpt-5.1", at: 100001 }); });
  await talk.say("继续看");
  for (let i = 0; i < 200 && !talk.inbox().length; i++) await delay(5);
  assert.equal(calls[1].body.model, "gpt-5.1");
});
