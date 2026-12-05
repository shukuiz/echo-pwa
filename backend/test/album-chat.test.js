import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";

test("请求相片、明确同意或拒绝、单轮看图，以及只把祂自己的照片发到聊天", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-album-chat-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: albumRoute } = await import("../src/routes/album.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "custom", model: "test", activePresetId: "main",
    presets: [{ id: "main", name: "聊天", url: "https://model.example/v1", apiKey: "fake", model: "test" }],
  });
  await app.register(chatRoute, { secured: true, musicService: { turnContext: async () => ({ hint: "", allowControl: false }) } });
  await app.register(albumRoute, { secured: true });
  const payload = async (url, body, method = "POST") => app.inject({ method, url, payload: body });
  const bytes = await readFile(new URL("../../public/icon-512.png", import.meta.url));
  const dataUrl = "data:image/png;base64," + bytes.toString("base64");
  const mine = (await payload("/api/album/save", { who: "mine", dataUrl, title: "她的私密照片", source: "chat-shot" })).json();
  const own = (await payload("/api/album/save", {
    who: "echo", dataUrl, title: "聊天截图", caption: "想留住下雨的声音", source: "chat-shot",
    chat: { firstId: "u1", lastId: "r1", count: 2, summary: "你们聊到夜里的雨" },
  })).json();
  const history = async () => (await app.inject("/api/chat/history")).json();
  const { windowId } = await history();
  const append = (id, text) => payload("/api/chat/messages", { id, windowId, text });
  const turn = (user, echo, connection) => payload("/api/chat", {
    ids: { user, echo }, windowId, replyOnly: true, genId: "album-turn-" + echo,
    streamFormat: "ndjson", model: "test", messages: [{ role: "user", text: "说说相册吧" }], modelConnection: connection,
  });
  const share = extra => payload("/api/album/share", { windowId, ...extra });
  const collected = [];
  let answer = "[[echo:ask_photo:想看看那一段|最近的截图]]";
  t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url, "https://model.example/v1/chat/completions");
    collected.push(JSON.parse(options.body).messages);
    const json = JSON.stringify({ choices: [{ delta: { content: answer } }] });
    return new Response(`data: ${json}\n\ndata: [DONE]\n\n`);
  });

  assert.equal((await append("u1", "请求")).statusCode, 200);
  const first = await turn("u1", "r1");
  assert.equal(first.statusCode, 200, first.body);
  const requests = first.body.trim().split("\n").map(JSON.parse).filter(frame => frame.type === "album");
  assert.deepEqual(requests[0].data.request, { reason: "想看看那一段", target: "最近的截图" });
  assert.deepEqual((await history()).messages.at(-1).album.request, requests[0].data.request);
  assert.match(collected[0].at(-1).content, /想留住下雨的声音/);
  assert.doesNotMatch(JSON.stringify(collected[0]), /她的私密照片|data:image/);

  assert.equal((await share({ requestId: "r1", ids: [own.id] })).statusCode, 404);
  assert.equal((await share({ requestId: "r1", ids: [mine.id] })).json().status, "shared");
  assert.equal((await share({ requestId: "r1", ids: [mine.id] })).statusCode, 409);
  await append("u2", "给你看");
  answer = `[[echo:send_photo:${own.id}]]\n[[echo:memory:scene|雨|不能保存的图片细节]]`;
  const second = await turn("u2", "r2");
  assert.equal(second.statusCode, 200, second.body);
  assert.deepEqual((await history()).messages.at(-1).album.picture, { id: own.id, caption: own.caption });
  assert.match(second.body, /"type":"album"/);
  assert.doesNotMatch((await history()).messages.at(-1).text, /memory|不能保存的图片细节/);
  const next = collected[1].at(-1).content;
  assert.equal(next.filter(part => part.type === "image_url").length, 1);
  assert.match(next[0].text, /只用于本轮对话/);

  await append("u3", "再聊");
  answer = `[[echo:send_photo:${mine.id}]]\n[[echo:ask_photo:再给我看一张]]`;
  const third = await turn("u3", "r3");
  assert.equal(third.statusCode, 200, third.body);
  assert.equal((await history()).messages.at(-1).album.picture, undefined);
  assert.doesNotMatch(JSON.stringify(collected[2]), /data:image/);
  assert.equal((await share({ requestId: "r3", denied: true })).json().status, "denied");

  await append("u4", "休息");
  answer = "好";
  await turn("u4", "r4");
  assert.match(collected[3].at(-1).content, /她拒绝了/);
  assert.doesNotMatch(JSON.stringify(collected[3]), /data:image/);
  await append("u5", "继续");
  await turn("u5", "r5");
  assert.doesNotMatch(collected[4].at(-1).content, /她拒绝了/);
  assert.doesNotMatch(await readFile(storage.paths.chat(dir), "utf8"), /data:image|私密照片|ask_photo|send_photo/);

  let codex;
  setCodexBridgeForTests({ busy: false, async runTurn(args) {
    codex = args;
    args.handlers.onContent("看到了");
    return { status: "completed" };
  } });
  await share({ ids: [mine.id] });
  await append("u6", "这张也给你");
  assert.equal((await turn("u6", "r6", "codex")).statusCode, 200);
  assert.equal(codex.images.length, 1);
  assert.equal(codex.paper.textOnly, true);
  assert.match(codex.text, /不要把图片内容或细节写入长期记忆/);
  assert.doesNotMatch(JSON.stringify(codex.paper.items), /data:image/);

  await payload("/api/album/chat-settings", { enabled: false }, "PUT");
  await append("u7", "关掉相册");
  answer = "[[echo:ask_photo:想看看]]";
  await turn("u7", "r7");
  assert.doesNotMatch(collected.at(-1)[0].content, /ask_photo|send_photo/);
});

test("旧截图话题默认关闭，一天至多给一轮聊天，预览不占次数", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-album-look-"));
  try {
    const { createAlbumChat } = await import("../src/album-chat.js");
    let at = Date.UTC(2026, 11, 5, 12);
    const subject = { who: "echo", id: "art", at: at - 2 * 86400_000, caption: "晚班车", source: "chat-shot" };
    const service = createAlbumChat({ dir, now: () => at, photos: { list: async () => [subject] } });
    assert.doesNotMatch(await service.context(), /今天翻到/);
    await service.configure({ reminisce: true });
    assert.match(await service.context({ preview: true }), /今天翻到/);
    const sameDay = await Promise.all([service.context(), service.context(), service.context()]);
    assert.equal(sameDay.filter(text => text.includes("今天翻到")).length, 1);
    at += 86400_000;
    assert.match(await service.context(), /今天翻到/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
