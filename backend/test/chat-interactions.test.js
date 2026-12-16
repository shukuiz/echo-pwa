import { stripAffectContext } from "../src/affect/tags.js";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";

test("interaction actions accept only the fixed emoji and hide their markers", async () => {
  const { parseInteractionActions, visibleInteractionText } = await import("../src/chat-interactions.js");
  assert.deepEqual(parseInteractionActions("知道啦\n[[echo:react:🥺]]\n[[echo:pat]]"), {
    text: "知道啦", emoji: "🥺", pat: true,
  });
  assert.deepEqual(parseInteractionActions("好 [[echo:react:😊]]\n[[echo:pat:别的]]"), { text: "好" });
  assert.deepEqual(parseInteractionActions("嗯\n[[echo:react:❗]]\n[[echo:react:🙄]]"), { text: "嗯", emoji: "❗️" });
  assert.deepEqual(parseInteractionActions("正文\n[[echo:react:🥵"), { text: "正文" });
  assert.equal(visibleInteractionText("你来啦 [[echo:re"), "你来啦 ");
  assert.equal(visibleInteractionText("你来啦 [[echo:react:❓]]，坐"), "你来啦 ，坐");
  const code = "代码如下\n\`\`\`txt\n[[echo:pat]]\n\`\`\`";
  assert.deepEqual(parseInteractionActions(code), { text: code });
});

test("quotes, reactions and pats are stored, synced and sent through API, Serein and Codex", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-chat-interactions-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const app = Fastify();
  const origin = "https://echo.example";
  const password = "local-test-password-only";
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "custom", activePresetId: "ordinary", model: "test", provider: "openai",
    eventide: { enabled: false },
    presets: [
      { id: "ordinary", name: "mock", apiKey: "test", url: "https://model.example/v1" },
      { id: "serein", name: "Serein", apiKey: "test", url: "http://127.0.0.1:18217/v1" },
    ],
  });
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password });
  await app.register(chatRoute, { secured, musicService: { turnContext: async () => ({ hint: "", allowControl: false }) } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  const headers = { origin, cookie: login.headers["set-cookie"].split(";")[0] };
  const history = async (query = "") => (await app.inject({ url: "/api/chat/history" + query, headers })).json();
  const { windowId } = await history();
  const interactions = { charName: "小雨", allowPat: true, patSuffix: "的小脸" };
  const append = payload => app.inject({ method: "POST", url: "/api/chat/messages", headers, payload: { windowId, ...payload } });
  const reaction = (id, emoji, access = headers) => app.inject({
    method: "PATCH", url: "/api/chat/messages/" + id + "/reaction", headers: access, payload: { emoji, windowId },
  });
  const respond = (modelConnection, user, echo, messages, options = {}) => app.inject({
    method: "POST", url: "/api/chat", headers, payload: { windowId, interactions, genId: echo + "-generation",
      ids: { user, echo }, modelConnection, model: "test", messages, streamFormat: "ndjson", ...options },
  });
  const calls = [];
  let output = "先说这一句";
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    const chunks = [output.slice(0, 9), output.slice(9)].filter(Boolean);
    return new Response(chunks.map(content => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n").join("") + "data: [DONE]\n\n");
  });
  setCodexBridgeForTests({
    busy: false,
    async runTurn({ text, allowPat, handlers, paper }) {
      calls.push({ text, allowPat, paper });
      handlers.onContent(output);
      return { status: "completed" };
    },
  });

  assert.equal((await respond("custom:ordinary", "first-user", "first-echo", [{ role: "user", text: "第一句" }],
    { interactions: undefined })).statusCode, 200);
  assert.match(calls.at(-1).body.messages[0].content, /\[\[echo:pat\]\]/);
  const beforeReaction = await history();
  assert.equal((await reaction("first-echo", "🥺", { origin })).statusCode, 401);
  assert.equal((await reaction("first-echo", "😊")).statusCode, 400);
  const made = await reaction("first-echo", "🥺");
  assert.equal(made.statusCode, 200, made.body);
  assert.equal(made.json().reaction.emoji, "🥺");
  const delta = await history("?since=" + encodeURIComponent(beforeReaction.version));
  assert.equal(delta.delta, true);
  assert.equal(delta.messages[0].reaction.emoji, "🥺");
  assert.equal((await reaction("first-user", "🙄")).statusCode, 200);
  assert.equal((await reaction("first-user", null)).json().reaction, null);

  const quote = { id: "first-echo", part: 2, who: "ai", text: "先说这一句" + "🥺".repeat(122) };
  assert.equal((await append({ id: "quoted-user", quote, text: "在这句后面聊" })).statusCode, 200);
  assert.equal((await append({ id: "my-pat", kind: "pat", patSuffix: "的脑袋", text: "" })).statusCode, 200);
  assert.equal((await append({ id: "self-pat", kind: "pat", patSelf: true, patSuffix: "", text: "" })).statusCode, 200);
  assert.equal((await append({ id: "quiet-pat", kind: "pat", patQuiet: true, patSuffix: "", text: "" })).statusCode, 200);
  assert.equal((await reaction("my-pat", "🙄")).statusCode, 404);
  const appended = (await history()).messages;
  assert.equal(Array.from(appended.find(row => row.id === "quoted-user").quote.text).length, 120);
  assert.equal(appended.find(row => row.id === "quiet-pat").patQuiet, true);

  const recent = [
    { role: "echo", id: "first-echo", text: "先说这一句", reaction: made.json().reaction },
    { role: "user", id: "my-pat", kind: "pat", patSuffix: "的脑袋", text: "" },
    { role: "user", id: "self-pat", kind: "pat", patSelf: true, patSuffix: "", text: "" },
    { role: "user", text: "在这句后面聊", originals: [{ id: "quoted-user" }, { id: "my-pat", kind: "pat" }],
      turnParts: [{ text: "在这句后面聊", quote }, { kind: "pat", patSuffix: "", text: "" }] },
  ];
  output = "收到啦 [[echo:react:❗️]]\n[[echo:pat]]";
  const serein = await respond("custom:serein", "my-pat", "second-echo", recent, { replyOnly: true });
  assert.equal(serein.statusCode, 200, serein.body);
  assert.doesNotMatch(serein.body, /echo:react|echo:pat/);
  assert.match(serein.body, /"type":"interactions"/);
  const delivered = calls.at(-1).body.messages;
  assert.equal(calls.at(-1).url, "http://127.0.0.1:18217/v1/chat/completions");
  assert.match(delivered[0].content, /\[\[echo:react:🥺\]\][^\n]*偶尔用/);
  assert.match(delivered[0].content, /\[\[echo:pat\]\]/);
  assert.match(delivered.find(m => m.role === "assistant").content, /先说这一句\n（她回应了：🥺）/);
  assert.ok(delivered.some(m => m.content === "（她拍了拍你的脑袋）"));
  assert.ok(delivered.some(m => m.content === "（她拍了拍自己）"));
  assert.match(delivered.at(-1).content, /（引用小雨的话：「先说这一句[^\n]*」）\n在这句后面聊\n\n（她拍了拍你）/);

  let saved = (await history()).messages;
  assert.equal(saved.find(row => row.id === "quoted-user").reaction.emoji, "❗️");
  assert.equal(saved.find(row => row.id === "second-echo").text, "收到啦");
  const echoPat = saved.at(-1);
  assert.deepEqual([echoPat.role, echoPat.kind, echoPat.patSuffix], ["echo", "pat", "的小脸"]);

  output = "[[echo:pat]]";
  const codex = await respond("codex", "third-user", "third-echo", [
    ...recent.slice(0, 1), echoPat,
    { role: "user", id: "third-user", quote: { id: "first-user", who: "me", text: "第一句" }, text: "重提第一句" },
  ], { interactions: { ...interactions, allowPat: false } });
  assert.equal(codex.statusCode, 200, codex.body);
  assert.equal(calls.at(-1).allowPat, false);
  const codexHistory = calls.at(-1).paper.items.map(item => item.content[0].text).join("\n");
  assert.match(codexHistory, /先说这一句\n（她回应了：🥺）/);
  assert.match(codexHistory, /（你拍了拍她的小脸）/);
  assert.match(calls.at(-1).text, /（引用她的话：「第一句」）\n重提第一句/);
  saved = (await history()).messages;
  assert.equal(saved.filter(row => row.role === "echo" && row.kind === "pat").length, 1);
  assert.equal(saved.find(row => row.id === "third-echo").interactionOnly, true);
  assert.equal(saved.find(row => row.id === "third-user").quote.text, "第一句");
  const snapshot = (await app.inject({ url: "/api/chat/generations/third-echo-generation", headers })).json();
  assert.equal(snapshot.interactionOnly, true);

  output = "手劲还挺大 [[echo:react:🥵]]";
  const patTurn = await respond("codex", "direct-pat", "direct-echo", [
    { role: "user", id: "third-user", text: "重提第一句" },
    { role: "user", id: "direct-pat", kind: "pat", patSuffix: "", text: "" },
  ]);
  assert.equal(patTurn.statusCode, 200, patTurn.body);
  assert.equal(stripAffectContext(calls.at(-1).text), "（她拍了拍你）");
  saved = (await history()).messages;
  assert.equal(saved.find(row => row.id === "direct-pat").patSuffix, "");
  assert.equal(saved.find(row => row.id === "direct-echo").text, "手劲还挺大");
  assert.equal(saved.find(row => row.id === "third-user").reaction, undefined);

  const del = await app.inject({ method: "DELETE", url: "/api/chat/messages", headers, payload: { ids: ["first-echo", echoPat.id] } });
  assert.equal(del.json().deleted, 2);
  saved = (await history()).messages;
  assert.equal(saved.find(row => row.id === "quoted-user").quote.id, "first-echo");
  assert.equal(saved.find(row => row.id === "quoted-user").quote.part, 2);
  assert.equal(saved.find(row => row.id === echoPat.id), undefined);

  output = "喂，你听得到吗";
  await respond("custom:ordinary", "call-user", "call-echo", recent, { call: true });
  assert.doesNotMatch(calls.at(-1).body.messages.map(m => m.content).join("\n"), /引用小雨|她回应了|拍了拍|echo:pat|echo:react/);
});
