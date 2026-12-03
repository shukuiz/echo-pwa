import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("追加消息不运行模型，随后 API 和 Codex 可一次回复累积消息", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-chat-send-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "official", model: "test", provider: "openai", officialKeys: {},
    presets: [{ id: "test", name: "mock", apiKey: "test", url: "https://model.example/v1" }],
  });
  await app.register(chatRoute, { secured: true, musicService: { turnContext: async () => ({ hint: "", allowControl: false }) } });
  let upstream = 0;
  t.mock.method(global, "fetch", async (_url, options) => {
    upstream++;
    const { messages } = JSON.parse(options.body);
    assert.match(messages.at(-1).content, /第一条[\s\S]*第二条/);
    return new Response('data: {"choices":[{"delta":{"content":"一起收到"}}]}\n\ndata: [DONE]\n\n');
  });
  let codex = 0;
  setCodexBridgeForTests({
    busy: false,
    async runTurn({ text, handlers }) {
      codex++;
      assert.match(text, /一起听第一条[\s\S]*一起听第二条/);
      handlers.onContent("一起收到");
      return { status: "completed" };
    },
  });
  const history = async () => (await app.inject("/api/chat/history")).json();
  const { windowId } = await history();
  const append = payload => app.inject({ method: "POST", url: "/api/chat/messages", payload: { windowId, ...payload } });
  assert.equal((await append({ id: "invalid", text: "" })).statusCode, 400);
  assert.equal((await append({ id: "wrong-window", text: "这条不能串窗", windowId: "w-other" })).statusCode, 409);
  assert.equal((await append({ id: "one", text: "第一条", role: "echo" })).statusCode, 200);
  assert.equal((await append({ id: "one", text: "重复" })).statusCode, 200);
  assert.equal((await append({ id: "two", text: "第二条", imageCount: 1 })).statusCode, 200);
  assert.equal((await append({ id: "sticker", text: "", sticker: true })).statusCode, 200);
  assert.equal((await append({ id: "file", files: [{ name: "例子.txt", chars: 8, bytes: 24, text: "不写这段正文" }] })).statusCode, 200);
  assert.deepEqual((await history()).messages.map(({ id, role }) => [id, role]), [
    ["one", "user"], ["two", "user"], ["sticker", "user"], ["file", "user"],
  ]);
  assert.equal((await history()).messages[1].imageCount, 1);
  assert.equal((await history()).messages[2].sticker, true);
  assert.deepEqual((await history()).messages[3].files, [{ name: "例子.txt", chars: 8, bytes: 24 }]);
  assert.deepEqual([upstream, codex], [0, 0]);

  const reply = (modelConnection, text, room) => app.inject({
    method: "POST", url: "/api/chat",
    payload: { replyOnly: true, windowId, room, modelConnection, model: "test", streamFormat: "ndjson", messages: [{ role: "user", text }] },
  });
  const ordinary = await reply("custom:test", "第一条\n\n第二条");
  assert.equal(ordinary.statusCode, 200, ordinary.body);
  assert.match(ordinary.body, /一起收到/);
  for (const [id, text] of [["room-1", "一起听第一条"], ["room-2", "一起听第二条"]]) {
    assert.equal((await append({ id, text, room: "music" })).statusCode, 200);
  }
  assert.deepEqual([upstream, codex], [1, 0]);
  const room = await reply("codex", "一起听第一条\n\n一起听第二条", "music");
  assert.equal(room.statusCode, 200, room.body);
  assert.match(room.body, /一起收到/);
  const saved = (await history()).messages;
  assert.equal(saved.filter(m => m.role === "user").length, 6);
  assert.equal(saved.filter(m => m.role === "echo").length, 2);
  assert.equal(saved.at(-1).room, "music");
  assert.deepEqual([upstream, codex], [1, 1]);
});
