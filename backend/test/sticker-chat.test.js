import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("API and Codex can reply to a local sticker and never store its metadata", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-test-sticker-chat-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "official", model: "default-model", provider: "openai", officialKeys: {},
    presets: [{ id: "local-test", name: "mock", apiKey: "test", url: "https://model.example/v1" }],
  });
  await app.register(chatRoute);
  const rawReply = "收到 [表情:未开放][表情:开心]";
  const context = {
    stickerRate: "sometimes", kaomojiRate: "sometimes",
    stickers: [{ name: "开心", tags: ["快乐"] }], favoriteKaomoji: ["(^_^)"],
  };
  const expected = "收到 [表情:开心]";
  const userSticker = { role: "user", text: "【她发了一张表情包】", sticker: { name: "私藏名字", tags: ["私藏标签"] } };
  const mockApi = t.mock.method(global, "fetch", async (url, opts) => {
    assert.equal(url, "https://model.example/v1/chat/completions");
    const input = JSON.parse(opts.body);
    assert.equal(input.model, "window-model");
    assert.match(input.messages.at(-1).content, /开心.*快乐/);
    assert.match(input.messages.at(-1).content, /私藏名字.*私藏标签/);
    assert.equal(typeof input.messages.at(-1).content, "string");
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: rawReply } }] })}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  let codexRequest;
  setCodexBridgeForTests({
    busy: false,
    async runTurn(input) {
      codexRequest = input;
      input.handlers.onContent(rawReply);
      return { status: "completed" };
    },
  });
  for (const modelConnection of ["custom:local-test", "codex"]) {
    const codex = modelConnection === "codex";
    const result = await app.inject({
      method: "POST", url: "/api/chat",
      payload: {
        modelConnection, model: "window-model", expressions: context,
        streamFormat: "ndjson", messages: [userSticker], ids: { user: codex ? "u2" : "u1", echo: codex ? "e2" : "e1" },
      },
    });
    assert.equal(result.statusCode, 200, result.body);
    const frames = result.body.trim().split("\n").map(JSON.parse);
    assert.equal(frames.find((frame) => frame.type === "final_text").text, expected);
  }
  assert.equal(mockApi.mock.callCount(), 1);
  assert.equal(codexRequest.cfg.model, "window-model");
  assert.match(codexRequest.text, /私藏名字.*私藏标签/);
  assert.match(codexRequest.text, /开心.*快乐/);
  assert.deepEqual(codexRequest.images, []);
  const history = (await app.inject("/api/chat/history")).json().messages;
  assert.deepEqual(history.filter((m) => m.role === "user").map(({ text, sticker }) => ({ text, sticker })), [
    { text: "", sticker: true }, { text: "", sticker: true },
  ]);
  assert.deepEqual(history.filter((m) => m.role === "echo").map((m) => m.text), [expected, expected]);
  assert.doesNotMatch(JSON.stringify(history), /私藏名字|私藏标签|未开放|base64/);
});
