import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("an imported preset sends Echo continuity and uses the imported streaming setting", async t => {
  const root = await mkdtemp(join(tmpdir(), "echo-imported-turn-"));
  process.env.ECHO_DATA_DIR = root;
  process.env.ECHO_SEREIN_TOKEN = "fixture";
  process.env.ECHO_SEREIN_CORE_URL = "http://serein.invalid";
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { mutateChat } = await import("../src/chat-store.js");
  const { readState, save } = await import("../src/offline/session.js");
  const { preview } = await import("../src/offline/imports.js");
  const { opening } = await import("../src/offline/prompt.js");
  const { default: offlineRoute } = await import("../src/routes/offline.js");
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  await ensureDataTree(root);
  await writeJSON(paths.config(root), {
    apiMode: "custom", activePresetId: "fixture", model: "fixture",
    presets: [{ id: "fixture", name: "Fixture", url: "http://model.invalid/v1", apiKey: "fixture" }],
  });
  await app.register(offlineRoute);
  const call = (method, path, payload) => app.inject({ method, url: "/api/offline/" + path, payload });
  await mutateChat(chat => {
    chat.messages.push(
      { id: "user", role: "user", text: "线上聊过紫藤花。" },
      { id: "echo", role: "echo", text: "我听见了。" },
      { id: "call", role: "echo", text: "通话记录不进入上下文", call: { turns: [] } },
      { id: "invite", role: "echo", text: "", offline: { kind: "invite", room: "wt" } },
    );
  });
  const accept = { inviteId: "invite" };
  const created = await call("POST", "sessions", accept);
  assert.equal(created.statusCode, 200, created.body);
  assert.equal(created.json().scene.room, "wt");
  assert.equal((await call("POST", "sessions", accept)).json().sessionId, created.json().sessionId);
  const { sessionId, revision } = created.json();
  const state = await readState();
  const session = state.sessions.find(row => row.sessionId === sessionId);
  session.rolling = "已有摘要。";
  session.covered = 0;
  session.inventory = [{ name: "玫瑰", source: "past" }];
  session.turns = Array.from({ length: 10 }, (_, i) => ({
    at: Date.now(), input: "线下第" + i + "句", version: 0,
    versions: [{ text: "祂回复第" + i + "句", at: Date.now(), scene: opening }],
  }));
  state.sessions.push({
    role: session.role, carry: true, sealed: Date.now(), sessionId: "past", summary: "封存前情：约好下次留信。",
    receipts: [{ fact: "信封在穹顶厅找到。" }],
  });
  await save(state);
  const { patch: settings } = preview(Buffer.from(JSON.stringify({
    stream_openai: false,
    prompts: [
      { identifier: "main", content: "导入的开头" },
      { identifier: "chatHistory", marker: true },
      { identifier: "jailbreak", content: "导入的后置提示" },
    ],
  })), "Fixture.json");
  const sent = [];
  const replyText = '祂推开门。<scene room="snow" light="day"/>走进花房。';
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "http://serein.invalid/v1/recall")
      return Response.json({ cards: [{ title: "记忆片段", text: "一起看过树影。" }] });
    assert.equal(url, "http://model.invalid/v1/chat/completions");
    const body = JSON.parse(options.body);
    sent.push(body);
    if (body.stream) {
      const chunks = ["祂", replyText.slice(1)];
      return new Response(chunks.map(content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join("") + "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } });
    }
    const content = body.messages.length === 1 ? "滚动摘要：记下了窗边的约定。" : replyText;
    return Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });
  });
  const payload = {
    sessionId, revision, settings, mode: "new", userText: "把这封信带上（去花房）。",
    action: { gift: "信", source: "past" },
  };
  const result = await call("POST", "turn", payload);
  assert.equal(result.statusCode, 200, result.body);
  const frames = result.body.trim().split("\n").map(JSON.parse);
  assert.equal(sent.length, 2);
  assert.match(sent[0].messages.at(-1).content, /已有摘要[\s\S]*线下第0句/);
  const prompt = sent[1].messages.map(m => m.content).join("\n");
  for (const part of [
    "线上聊过紫藤花", "本场摘要：滚动摘要", "封存前情", "信封在穹顶厅找到", "记忆片段：一起看过树影",
    "动作事件（已发生，请直接回应）", "随身物：玫瑰", "【舞台规则】", "<scene room=", "【玩家的剧情控制/OOC诉求】",
  ]) assert.ok(prompt.includes(part), part);
  assert.doesNotMatch(prompt, /通话记录不进入上下文|线下第0句/);
  assert.equal(sent[1].messages.at(-1).content, "导入的后置提示");
  assert.equal(sent[1].stream, false);
  assert.equal(frames.some(f => f.type === "content" || f.type === "offline_cue"), false);
  const finished = frames.at(-1).data;
  assert.equal(finished.scene.room, "snow");
  assert.equal(finished.scene.light, "day");
  assert.equal(finished.covered, 16);
  assert.match(frames.find(f => f.type === "final_text").text, /祂推开门。走进花房。/);

  const streamed = await call("POST", "turn", {
    ...payload, revision: finished.revision, settings: { ...settings, preset: { ...settings.preset, stream_openai: true } },
  });
  const deltas = streamed.body.trim().split("\n").map(JSON.parse);
  assert.equal(sent.length, 3);
  assert.equal(sent.at(-1).stream, true);
  assert.equal(deltas.find(f => f.type === "content").text, "祂");
  assert.equal(deltas.some(f => f.type === "offline_cue"), true);
  assert.equal(deltas.at(-1).type, "offline_session");
});
