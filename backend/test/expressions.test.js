import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import stickersRoute, { visionRequest } from "../src/routes/stickers.js";
import visionRoute, { configuredVisionRequest } from "../src/routes/vision.js";
import { cleanRecognition, expressionPrompt, extractOnlineKaomoji, filterStickerReply, userStickerContext } from "../src/expressions.js";

test("chat and Codex share the expression prompt, output allowlist, and call restrictions", () => {
  const expressions = {
    stickerRate: "often", kaomojiRate: "sometimes", favoriteKaomoji: ["(^_^)", "🐱"],
    stickers: [{ name: "开心", tags: ["笑"] }, { name: "猫猫", tags: ["害羞"] }],
  };
  const hint = expressionPrompt({ expressions });
  assert.match(hint, /开心.*笑/);
  assert.match(hint, /优先用她收藏的/);
  assert.doesNotMatch(hint, /🐱/);
  assert.match(expressionPrompt({ expressions, call: true }), /通话中不用/);
  assert.doesNotMatch(expressionPrompt({ expressions, call: true }), /猫猫/);
  assert.equal(filterStickerReply("你好[表情:我没有][表情：猫猫][表情:开心]", { expressions }), "你好[表情:猫猫]");
  assert.equal(filterStickerReply("好[表情:猫猫]", { expressions, messages: [{ role: "echo", usedSticker: true }] }), "好");
  assert.equal(filterStickerReply("好[表情:猫猫]", { expressions, call: true }), "好");
  assert.equal(filterStickerReply("好[表情:猫猫]", { expressions: { ...expressions, stickerRate: "off" } }), "好");
  assert.equal(userStickerContext({ sticker: { name: "开心", tags: ["笑"], image: "PRIVATE" } }), '[表情：开心 / 笑]');
});

test("vision adapters send the same data URL in each upstream protocol and validate the response", () => {
  const image = "data:image/jpeg;base64,AA==";
  const custom = visionRequest({ kind: "custom" }, "vision", image);
  assert.equal(custom.endpoint, "/chat/completions");
  assert.deepEqual(custom.body.messages[0].content[1], { type: "image_url", image_url: { url: image } });
  const responses = visionRequest({ kind: "openai" }, "gpt-5", image);
  assert.equal(responses.endpoint, "/responses");
  assert.deepEqual(responses.body.input[0].content[1], { type: "input_image", image_url: image });
  assert.deepEqual(cleanRecognition(responses.text({ output: [{ content: [{ type: "output_text", text: ' ```json\n{"name":"偷偷乐","tags":["开心","害羞"],"group":"日常"}\n```' }] }] })), {
    name: "偷偷乐", tags: ["开心", "害羞"], group: "日常",
  });
  const anthropic = configuredVisionRequest({ kind: "anthropic", apiKey: "test-only" }, "claude-vision", image);
  assert.equal(anthropic.endpoint, "/messages");
  assert.equal(anthropic.headers["anthropic-version"], "2023-06-01");
  assert.deepEqual(anthropic.body.messages[0].content[1], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AA==" } });
  assert.throws(() => cleanRecognition('{"name":"a","tags":["开心","开心"],"group":"日常"}'), /格式/);
});

test("kaomoji proxy extracts clipboard text and filters pictographs", () => {
  assert.deepEqual(extractOnlineKaomoji('<span data-clipboard-text="(&gt;_&lt;)"></span><div class="combo-text">(^_^)</div><button data-copy-text="(^_^)❤"></button>'), ["(>_<)", "(^_^)"]);
});

test("recognition and online kaomoji require a signed-in Echo session", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-test-stickers-"));
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const origin = "https://echo.example.com";
  const password = "test-only-password-for-echo";
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(stickersRoute, { secured });
  await app.register(visionRoute, { secured });
  const invalidRecognition = { method: "POST", url: "/api/stickers/recognize", headers: { origin }, payload: { image: "bad" } };
  assert.equal((await app.inject(invalidRecognition)).statusCode, 401);
  assert.equal((await app.inject({ ...invalidRecognition, url: "/api/vision/sticker" })).statusCode, 401);
  assert.equal((await app.inject("/api/stickers/kaomoji?q=grin")).statusCode, 401);
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  const cookie = login.headers["set-cookie"].split(";")[0];
  assert.equal((await app.inject({ ...invalidRecognition, headers: { origin, cookie } })).statusCode, 400);
  assert.equal((await app.inject({ ...invalidRecognition, url: "/api/vision/sticker", headers: { origin, cookie } })).statusCode, 400);
  assert.deepEqual((await app.inject({ url: "/api/stickers/kaomoji?q=!", headers: { cookie } })).json(), { faces: [] });
});

test("vision and kaomoji are unavailable when legacy backend authentication is disabled", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(stickersRoute, { secured: false });
  assert.equal((await app.inject({ method: "POST", url: "/api/stickers/recognize", payload: {} })).statusCode, 401);
  assert.equal((await app.inject("/api/stickers/kaomoji?q=grin")).statusCode, 401);
});
