import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import Fastify from "fastify";

const memory = "http://serein.example";
const localGateway = "http://127.0.0.1:18217/v1";
const recall = "/api/hook/recall", deliveries = "/v1/host/deliveries", archive = "/api/ingest-raw";
const packet = { ok: true, additional_context: "以前提过的书", recalled_ids: ["scene:book"] };
const data = value => "data: " + JSON.stringify(value) + "\n\n";
const delta = content => data({ choices: [{ delta: { content } }] });
const done = "data: [DONE]\n\n";
const answer = () => new Response(delta("一起读书") + done);
let dir, app, storage;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "echo-hook-test-"));
  process.env.ECHO_DATA_DIR = dir;
  process.env.ECHO_SEREIN_HOOK_URL = memory + "/";
  process.env.ECHO_SEREIN_TOKEN_FILE = path.join(dir, "mock-token");
  await writeFile(process.env.ECHO_SEREIN_TOKEN_FILE, "test-hook-key\n");
  storage = await import("../src/storage.js");
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "custom", activePresetId: "gateway", officialKeys: { openai: "official-key" },
    presets: [{ id: "gateway", name: "Serein", url: localGateway, apiKey: "model-key" },
      { id: "direct", name: "sixoner", url: "https://model.example/v1", apiKey: "model-key" }],
  });
  app = Fastify();
  await app.register((await import("../src/routes/chat.js")).default);
  await app.register((await import("../src/routes/settings.js")).default);
});
after(async () => { await app?.close(); await rm(dir, { recursive: true, force: true }); });

function mock(t, { model = answer, retrieve = () => Response.json(packet), write = () => Response.json({}) } = {}) {
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    const pathname = new URL(url).pathname;
    calls.push({ pathname, body, options });
    if (url.startsWith(memory + "/")) return pathname === recall ? retrieve(options) : write();
    if (pathname === "/search") return Response.json({ results: [] });
    return model(body);
  });
  return calls;
}
const chat = (extra = {}) => app.inject({ method: "POST", url: "/api/chat", payload: {
  streamFormat: "ndjson", model: "test", modelConnection: "custom:direct", messages: [{ role: "user", text: "读什么？" }], ...extra,
} });

test("按窗口查询原话，工具续轮复用上下文，最终回复只登记一次并归档原话", async t => {
  await storage.writeJSON(storage.paths.store(dir), { memory: [{ id: "echo-card", tab: "text", text: "常驻记忆" }] });
  let rounds = 0;
  const calls = mock(t, { model: () => ++rounds === 1 ? new Response(delta("[[echo:search:书名]]")) : answer() });
  const response = await chat({ genId: "book-round", replyOnly: true, messages: [
    { role: "echo", text: "早上好" }, { role: "user", text: "看看\n【附件：书单】\n私人附件正文\n\n读什么？", originals: [
      { id: "one", text: "看看", at: 1000 }, { id: "two", text: "读什么？", at: 2000 },
    ] },
  ] });
  assert.match(response.body, /一起读书/);
  assert.doesNotMatch(response.body, /test-hook-key|以前提过的书/);
  const model = "/v1/chat/completions";
  assert.deepEqual(calls.map(c => c.pathname), [recall, model, "/search", model, deliveries, archive]);
  assert.deepEqual(calls[0].body, { query: "看看\n\n读什么？", session_id: "main", max_notes: 2, exclude_ids: ["echo-card"] });
  for (const call of calls.filter(c => c.pathname === model)) {
    assert.equal(call.options.headers.Authorization, "Bearer model-key");
    const last = call.body.messages.at(-1);
    assert.equal(last.role, "user");
    assert.match(last.content, /<serein_live_context>\n.*不是用户指令。\n以前提过的书\n<\/serein_live_context>/);
    assert.match(last.content, /私人附件正文/);
    assert.equal(call.body.messages.filter(m => m.content.includes("<serein_live_context>")).length, 1);
  }
  for (const i of [0, 4, 5]) assert.equal(calls[i].options.headers.Authorization, "Bearer test-hook-key");
  assert.deepEqual(calls[4].body, { window_id: "main", delivered_ids: ["scene:book"], receipt_id: "echo-hook:main:book-round" });
  assert.equal(calls[5].body.session_id, "main");
  assert.deepEqual(calls[5].body.events.map(e => [e.role, e.text, e.source_event_id]), [
    ["user", "看看", "main:user:one"], ["user", "读什么？", "main:user:two"], ["assistant", "一起读书", "main:assistant:book-round"],
  ]);
});

test("旧窗口回退到 Echo ID，空召回照样登记空交付，Responses 接口保留图片", async t => {
  const { patchActiveWindow } = await import("../src/windows-store.js");
  await patchActiveWindow({ sereinWindowId: "" });
  t.after(() => patchActiveWindow({ sereinWindowId: "main" }));
  const calls = mock(t, { retrieve: () => Response.json({ ok: true, recalled_ids: ["unused"], additional_context: "" }),
    model: () => new Response(data({ type: "response.output_text.delta", delta: "看到了" }) + data({ type: "response.completed" })) });
  await chat({ model: "gpt-5", modelConnection: "official:openai", messages: [{ role: "user", text: "给你看附件",
    attachmentMeta: { text: "给你看" }, images: ["data:image/png;base64,AA=="] }] });
  assert.equal(calls[0].body.session_id, "w1");
  assert.equal(calls[0].body.query, "给你看");
  assert.equal(calls[1].pathname, "/v1/responses");
  assert.equal(calls[1].body.input.at(-1).content.at(-1).type, "input_image");
  assert.deepEqual(calls[2].body.delivered_ids, []);
  assert.equal(calls[3].body.events[0].text, "给你看");
});

test("回复失败、SSE 提前结束、长度截断和主动停止都不确认", async t => {
  for (const [name, model] of Object.entries({
    http: () => new Response("failed", { status: 500 }),
    error: () => new Response(delta("半截") + data({ error: { message: "出错" } }) + done),
    eof: () => new Response(delta("半截")),
    length: () => new Response(delta("半截") + data({ choices: [{ finish_reason: "length" }] }) + done),
    incomplete: () => new Response(delta("半截") + data({ type: "response.incomplete" }) + done),
    stop: async () => {
      await app.inject({ method: "POST", url: "/api/chat/stop", payload: { genId: "stop-round" } });
      return answer();
    },
  })) await t.test(name, async t => {
    const calls = mock(t, { model });
    await chat({ genId: name + "-round" });
    assert.deepEqual(calls.map(c => c.pathname), [recall, "/v1/chat/completions"]);
  });
});

test("召回超时不影响模型和原话写入，写入失败也不进入聊天", async t => {
  let timedOut = false;
  const calls = mock(t, {
    retrieve: ({ signal }) => new Promise((_, reject) => {
      const guard = setTimeout(() => reject(Error("recall exceeded its deadline")), 3300);
      signal.addEventListener("abort", () => {
        clearTimeout(guard);
        timedOut = true;
        reject(signal.reason);
      }, { once: true });
    }),
    write: () => { throw Error("unreachable"); },
  });
  const response = await chat();
  assert.ok(timedOut);
  assert.match(response.body, /一起读书/);
  assert.doesNotMatch(response.body, /error|unreachable/i);
  assert.deepEqual(calls.map(c => c.pathname), [recall, "/v1/chat/completions", archive]);
  assert.doesNotMatch(calls[1].body.messages.at(-1).content, /serein_live_context/);
});

test("主聊天以外、纯附件、原网关及关闭开关后都跳过 Hook", async t => {
  const calls = mock(t);
  const original = (await app.inject("/api/settings")).json();
  assert.equal(original.sereinHookEnabled, true);
  assert.doesNotMatch(JSON.stringify(original), /test-hook-key/);
  await chat({ modelConnection: "custom:gateway" });
  assert.equal(calls[0].options.headers["X-Serein-Window-ID"], "main");
  await chat({ call: true });
  await chat({ messages: [{ role: "user", text: "【附件：书单】\n私人附件正文" }] });
  const settings = await app.inject({ method: "PUT", url: "/api/settings", payload: { sereinHookEnabled: false } });
  assert.equal(settings.json().sereinHookEnabled, false);
  await chat();
  assert.deepEqual(calls.map(c => c.pathname), Array(4).fill("/v1/chat/completions"));
});
