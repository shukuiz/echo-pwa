import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import Fastify from "fastify";

test("pills only reach the current model request, and chat survives offline Eventide", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-pills-eventide-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: settingsRoute } = await import("../src/routes/settings.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const { patchActiveWindow } = await import("../src/windows-store.js");
  const app = Fastify();
  t.after(async () => {
    setCodexBridgeForTests(null);
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    mood: { engine: "eventide" }, apiMode: "custom", activePresetId: "test", model: "test", sereinHookEnabled: false,
    presets: [{ id: "test", name: "test", apiKey: "test", url: "https://model.example/v1" }],
  });
  await app.register(chatRoute);
  await app.register(settingsRoute);

  const requests = [], ticks = [], codexTurns = [];
  let offline = true;
  const card = "<ephemeral_state>测试状态</ephemeral_state>";
  t.mock.method(http, "request", (url, options, onResponse) => {
    const endpoint = new URL(url).pathname;
    assert.equal(options.method, "POST");
    const request = new EventEmitter();
    request.end = body => {
      if (endpoint === "/tick_render") ticks.push(JSON.parse(body));
      if (offline || endpoint === "/settle_prompt") request.emit("error", new Error("ECONNREFUSED"));
      else {
        const result = endpoint === "/tick_render" ? { card, payload: {}, cycle: "stable" } : { applied: {} };
        onResponse(Object.assign(Readable.from([JSON.stringify(result)]), { statusCode: 200 }));
      }
    };
    return request;
  });
  t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url, "https://model.example/v1/chat/completions");
    requests.push(JSON.parse(options.body).messages);
    return new Response('data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: [DONE]\n\n');
  });
  setCodexBridgeForTests({ busy: false, async runTurn({ text, paper, handlers }) {
    codexTurns.push({ text, paper });
    handlers.onContent("收到");
    return { status: "completed" };
  } });

  const catalog = await app.inject("/api/pills");
  assert.equal(catalog.statusCode, 200);
  const pills = catalog.json();
  assert.ok(pills.length >= 13);
  assert.deepEqual(Object.keys(pills[0]).sort(), ["id", "name", "when"]);
  assert.match(pills.find(pill => pill.id === "P001").when, /帮忙/);
  const defaults = { enabled: true, adult: true, dreams: true, callWords: "" };
  assert.deepEqual((await app.inject("/api/settings")).json().eventide, defaults);

  const send = (payload = {}) => app.inject({ method: "POST", url: "/api/chat", payload: {
    ids: { user: "user-1" }, streamFormat: "ndjson",
    messages: [{ role: "user", text: "上一句", at: "2026-12-09T10:00:00Z" }, { role: "user", text: "用户原话" }], ...payload,
  } });
  const response = await send({ pillIds: ["P001", "P001", "unknown"] });
  assert.equal(response.statusCode, 200, response.body);
  assert.match(response.body, /收到/);
  assert.deepEqual(ticks[0], { roleId: "default", now: ticks[0].now, lastUserMessageAt: "2026-12-09T10:00:00.000Z",
    adult: true, callWords: "", userText: "用户原话", recentReplies: false });
  assert.doesNotMatch(requests[0][0].content, /ephemeral_state/);
  assert.match(requests[0].at(-1).content, /^\[药丸 · 具体邀功\]\n[\s\S]*\[\/药丸\]\n\n[\s\S]*用户原话$/);
  assert.equal(requests[0].at(-1).content.match(/\[药丸 · /g).length, 1);
  assert.equal(requests[0].at(-2).content, "上一句");

  const saved = await readFile(storage.paths.chat(dir), "utf8");
  assert.equal(JSON.parse(saved).messages.find(message => message.id === "user-1").text, "用户原话");
  assert.doesNotMatch(saved, /药丸|pillIds|具体邀功/);
  await send({ regenerate: true, pillIds: ["P001"] });
  assert.doesNotMatch(requests[1].at(-1).content, /药丸/);

  const patch = eventide => app.inject({ method: "PUT", url: "/api/settings", payload: { eventide } });
  assert.deepEqual((await patch({ adult: false })).json().eventide, { ...defaults, adult: false });
  offline = false;
  await storage.writeJSON(storage.paths.filesIndex(dir), [{ id: "card-2", kind: "worldbook", stored: "role.json" }]);
  await storage.writeJSON(path.join(storage.paths.files(dir), "role.json"), {
    title: "当前角色", format: "角色卡", entries: [{ title: "设定", content: "角色设定", enabled: true }],
  });
  await patchActiveWindow({ worldbooks: ["card-2"] });
  const batched = await send({ replyOnly: true, messages: [{ role: "user", text: "连发",
    originals: [{ id: "batch-1", at: "2026-12-09T11:00:00Z" }, { id: "batch-2", at: "2026-12-09T11:01:00Z" }],
  }] });
  assert.match(batched.body, /收到/);
  assert.ok(requests.at(-1)[0].content.endsWith(card));
  assert.equal(ticks.at(-1).roleId, "card-2");
  assert.equal(ticks.at(-1).lastUserMessageAt, "2026-12-09T11:00:00.000Z");

  await send({ modelConnection: "codex", model: "test", pillIds: ["P001"] });
  assert.match(codexTurns[0].text, /^\[药丸 · 具体邀功\]/);
  assert.match(codexTurns[0].paper.prompt, /<ephemeral_state>测试状态<\/ephemeral_state>$/);
  assert.equal(ticks.at(-1).adult, false);
  assert.doesNotMatch(JSON.stringify(codexTurns[0].paper.items), /药丸/);

  assert.deepEqual((await patch({ enabled: false })).json().eventide, { ...defaults, enabled: false, adult: false });
  const previousTickCount = ticks.length;
  await send();
  assert.equal(ticks.length, previousTickCount);
  assert.doesNotMatch(requests.at(-1).at(-1).content, /药丸/);
});
