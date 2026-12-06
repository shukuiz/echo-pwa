import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import webpush from "web-push";

test("普通 API 与 Codex 收发表情，纯文本回退且图片不落盘", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-test-sticker-chat-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "official", model: "default-model", provider: "openai", officialKeys: { openai: "mock" },
    presets: [{ id: "local-test", name: "mock", apiKey: "test", url: "https://model.example/v1" }],
  });
  await app.register(chatRoute);
  const { subscribePush, setPushPresence } = await import("../src/push.js");
  await subscribePush({ endpoint: "https://push.example/echo", keys: { p256dh: "a", auth: "b" } }, "iPhone");
  const push = t.mock.method(webpush, "sendNotification", async () => {});
  const rawReply = "收到 [表情:未开放][表情:happy]";
  const context = {
    stickerRate: "sometimes", kaomojiRate: "sometimes",
    stickers: [{ id: "happy", name: "开心", tags: ["快乐"] }], favoriteKaomoji: ["(^_^)"],
  };
  const expected = "收到 [表情:happy]";
  const image = "data:image/png;base64,YQ==";
  const historyImage = "data:image/webp;base64,Yg==";
  const label = { id: "local1", name: "哈士奇", tags: ["歪头"] };
  const userSticker = { role: "user", text: "", sticker: label, stickerImages: [image] };
  const userHistory = { role: "user", text: "", sticker: { name: "小猫", tags: ["偷笑"] }, stickerImages: [historyImage] };
  const mockApi = t.mock.method(global, "fetch", async (url, opts) => {
    const input = JSON.parse(opts.body);
    const responses = url.endsWith("/responses");
    const messages = responses ? input.input : input.messages;
    const content = messages.at(-1).content;
    const earlier = messages.at(-3).content;
    const text = typeof content === "string" ? content : content[0].text;
    assert.match(text, /happy.*开心.*快乐/);
    assert.match(text, /\[表情：哈士奇 \/ 歪头\]/);
    assert.doesNotMatch(text, /local1/);
    if (Array.isArray(content)) {
      assert.deepEqual(content[1], responses ? { type: "input_image", image_url: image } : { type: "image_url", image_url: { url: image } });
      assert.match(earlier[0].text, /小猫 \/ 偷笑/);
      assert.equal(JSON.stringify(earlier).includes(historyImage), true);
      // 不收图的接口：有的回 400，有的（sixoner gemini-4-carbon）回 404
      if (!responses) return Response.json({ error: { message: "Resource not found", type: "not_found_error" } }, { status: 404 });
    } else {
      assert.equal(responses, false);
      assert.equal(earlier, "[表情：小猫 / 偷笑]");
    }
    const delta = responses ? { type: "response.output_text.delta", delta: rawReply } : { choices: [{ delta: { content: rawReply } }] };
    return new Response(`data: ${JSON.stringify(delta)}\n\ndata: [DONE]\n\n`, {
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
  await setPushPresence(true, { clientId: "pwa", revision: 1 });
  for (const [index, [modelConnection, model]] of [
    ["custom:local-test", "window-model"], ["official:openai", "gpt-5"], ["codex", "window-model"],
  ].entries()) {
    if (index === 1) await setPushPresence(false, { clientId: "pwa", revision: 2 });
    const ids = { user: `u${index}`, echo: `e${index}` };
    const appended = await app.inject({ method: "POST", url: "/api/chat/messages", payload: { id: ids.user, sticker: true, stickerLabel: label } });
    assert.equal(appended.statusCode, 200, appended.body);
    const result = await app.inject({
      method: "POST", url: "/api/chat",
      payload: {
        modelConnection, model, expressions: context, replyOnly: true,
        streamFormat: "ndjson", messages: [userHistory, { role: "echo", text: "好呀" }, userSticker], ids,
      },
    });
    assert.equal(result.statusCode, 200, result.body);
    const frames = result.body.trim().split("\n").map(JSON.parse);
    assert.equal(frames.find((frame) => frame.type === "final_text")?.text, expected, result.body);
    if (index === 0) assert.equal(push.mock.callCount(), 0);
  }
  assert.equal(mockApi.mock.callCount(), 3);
  assert.equal(codexRequest.cfg.model, "window-model");
  assert.match(codexRequest.text, /哈士奇.*歪头/);
  assert.match(codexRequest.text, /小猫.*偷笑/);
  assert.match(codexRequest.text, /happy.*开心.*快乐/);
  assert.deepEqual(codexRequest.images, [historyImage, image]);
  const history = (await app.inject("/api/chat/history")).json().messages;
  assert.deepEqual(history.filter((m) => m.role === "user").map(({ text, sticker, stickerLabel }) => ({ text, sticker, stickerLabel })),
    Array.from({ length: 3 }, () => ({ text: "", sticker: true, stickerLabel: label })));
  assert.deepEqual(history.filter((m) => m.role === "echo").map((m) => m.text), [expected, expected, expected]);
  assert.doesNotMatch(JSON.stringify(history), /未开放|base64/);
  for (let i = 0; i < 50 && push.mock.callCount() < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(push.mock.callCount(), 2);
});
