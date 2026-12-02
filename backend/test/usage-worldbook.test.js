import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify from "fastify";

const dir = await mkdtemp(path.join(tmpdir(), "echo-worldbook-"));
process.env.ECHO_DATA_DIR = dir;
after(() => rm(dir, { recursive: true, force: true }));
const { buildUsage, estTokens, usageFromPayload } = await import("../src/usage.js");
const { packWorldbooks, parseBook } = await import("../src/worldbooks.js");

test("estTokens：中文一个字约一个 token，英文约 4 个字符一个", () => {
  assert.equal(estTokens("你好"), 2);
  assert.equal(estTokens("abcdefgh"), 2);
  assert.equal(estTokens(""), 0);
});

test("usageFromPayload 认 chat/completions 和 responses 两种", () => {
  assert.deepEqual(usageFromPayload({ usage: { prompt_tokens: 10, completion_tokens: 3 } }), { input: 10, output: 3, cached: 0 });
  assert.deepEqual(usageFromPayload({ response: { usage: { input_tokens: 7, output_tokens: 2, input_tokens_details: { cached_tokens: 4 } } } }), { input: 7, output: 2, cached: 4 });
  assert.equal(usageFromPayload({ choices: [] }), null);
});

test("buildUsage：有真实用量时各块按比例缩放到真实输入", () => {
  const u = buildUsage({ parts: { system: "a".repeat(400), memory: "", worldbook: "", history: "b".repeat(400), output: "好" }, real: { input: 1000, output: 5 } });
  assert.equal(u.in, 1000);
  assert.equal(u.out, 5);
  assert.equal(u.real, true);
  assert.equal(u.parts.system + u.parts.history, 1000);
});

test("buildUsage：没有真实用量时用估算", () => {
  const u = buildUsage({ parts: { system: "你好", memory: "", worldbook: "", history: "", output: "嗯" } });
  assert.equal(u.real, false);
  assert.equal(u.in, 2);
  assert.equal(u.out, 1);
});

test("parseBook：统一格式和老的纯文本世界书", () => {
  const b = parseBook({ name: "x" }, JSON.stringify({ title: "冬天", format: "JSON", entries: [{ title: "雪", keys: ["雪"], content: "一直下雪" }, { content: "  " }] }));
  assert.equal(b.title, "冬天");
  assert.equal(b.entries.length, 1);
  assert.equal(b.entries[0].enabled, true);
  const t = parseBook({ name: "旧书" }, "一段设定");
  assert.equal(t.entries[0].constant, true);
});

test("旧 DOCX 读取时拆标题、关闭作者说明，保存后保留手动开关与全文", () => {
  const long = "旧文档正文".repeat(2400);
  const old = {
    title: "旧文档", format: "DOCX",
    entries: [{ title: "", keys: [], constant: true, enabled: true, content: [
      "作者属性：这里是作者资料。", "【禁】二改二传", "【食用指南】：", "这里是读前说明。", "### 免责声明", "声明正文。",
      "人物设定", long, "**场景**", "场景正文。",
    ].join("\n") }],
  };
  const meta = { name: "旧文档" };
  const book = parseBook(meta, JSON.stringify(old));
  assert.equal(book.sectioned, true);
  assert.deepEqual(book.entries.map((e) => [e.title, e.enabled, e.constant, e.authorNote]), [
    ["作者属性", false, true, true], ["【禁】二改二传", false, true, true],
    ["食用指南", false, true, true], ["免责声明", false, true, true],
    ["人物设定", true, true, undefined], ["场景", true, true, undefined],
  ]);
  assert.equal(book.entries[2].content, "这里是读前说明。");
  assert.equal(book.entries[4].content, long);
  book.entries[2].enabled = true;
  assert.deepEqual(parseBook(meta, JSON.stringify(book)), book);
  assert.equal(parseBook(meta, long).entries[0].content, long);
  assert.equal(parseBook(meta, "## 角色\n小猫\n【场景】\n森林").entries.length, 2);
});

test("默认额度可装下三本长书，真实提示文本计入预算并按勾选顺序装完整条目", () => {
  const entry = (content, keys = []) => ({ title: "", keys, content, constant: !keys.length, enabled: true });
  const books = [
    { id: "a", title: "同名", entries: [entry("甲".repeat(8800))] },
    { id: "b", title: "同名", entries: [entry("乙".repeat(1000), ["关键词"]), entry("长".repeat(23_000))] },
    { id: "c", title: "第三本", entries: [entry("丙".repeat(45_600))] },
  ];
  const ids = ["b", "a", "c"];
  const recent = "关键词";
  const all = packWorldbooks(books, ids, recent, { split: true });
  assert.deepEqual(all.details.map((b) => [b.id, b.status]), [["b", "all"], ["a", "all"], ["c", "all"]]);
  assert.equal(all.text.match(/《同名》/g).length, 3);
  assert.ok(estTokens(all.text) > 78_400);
  const count = estTokens(all.text);
  assert.equal(packWorldbooks(books, ids, recent, { split: true, limit: count }).text, all.text);
  assert.equal(packWorldbooks(books, ids, recent, { split: true, limit: count - 1 }).details.at(-1).status, "over_limit");

  const partial = packWorldbooks(books, ids, recent, { split: true, limit: 10_000 });
  assert.deepEqual(partial.details.map((b) => b.status), ["partial", "over_limit", "over_limit"]);
  assert.ok(partial.details[0].injectedTokens < partial.details[0].totalTokens);
  assert.ok(partial.triggered.endsWith("乙".repeat(1000)));
  assert.equal(partial.constant, "");
  assert.ok(estTokens(partial.text) <= 10_000);
  assert.ok(packWorldbooks(books, ids, recent, { limit: 0 }).details.every((b) => b.status === "over_limit"));
  assert.equal(packWorldbooks([{ ...books[1], entries: [books[1].entries[0]] }], ["b"], "没提到").details[0].status, "no_match");
});

test("接口输入低于本地估算的 20% 时使用估算，达到阈值时保留实报", () => {
  const parts = { system: "设".repeat(40), history: "聊".repeat(10), worldbook: "书".repeat(50), output: "收到" };
  const low = buildUsage({ parts, real: { input: 11, output: 50, cached: 10 } });
  assert.equal(low.real, false);
  assert.equal(low.estimateReason, "input_underreported");
  assert.equal(low.in, 100);
  assert.equal(low.out, 2);
  assert.equal(low.cached, 0);
  assert.equal(low.parts.worldbook, 50);
  const acceptable = buildUsage({ parts, real: { input: 20, output: 5 } });
  assert.equal(acceptable.real, true);
  assert.equal(acceptable.estimateReason, undefined);
  assert.equal(acceptable.parts.worldbook, 10);
});

test("设置、聊天和世界书列表共用每轮预算与注入明细", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  await ensureDataTree(dir);
  await writeJSON(paths.config(dir), { apiKey: "test-key", proxyUrl: "https://model.example/v1", model: "test-model" });
  for (const { default: route } of await Promise.all([
    import("../src/routes/files.js"), import("../src/routes/settings.js"),
    import("../src/routes/worldbooks.js"), import("../src/routes/chat.js"),
  ])) await app.register(route);
  const getBooks = async () => (await app.inject("/api/worldbooks")).json();
  const setLimit = (worldbookTokenLimit) => app.inject({ method: "PUT", url: "/api/settings", payload: { worldbookTokenLimit } });
  const { defaultTokenLimit, tokenLimit } = await getBooks();
  assert.equal(tokenLimit, 100_000);
  assert.equal(defaultTokenLimit, tokenLimit);
  for (const value of [-1, 1.5, "150", null]) assert.equal((await setLimit(value)).statusCode, 400);
  assert.equal((await setLimit(150)).json().worldbookTokenLimit, 150);
  assert.equal((await getBooks()).tokenLimit, 150);

  const ids = [];
  for (const [name, entries] of [
    ["甲书", [{ content: "甲".repeat(45) }]],
    ["乙书", [{ content: "乙".repeat(45), keys: ["关键词"] }, { content: "长".repeat(300) }]],
    ["丙书", [{ content: "末册正文" }]],
  ]) {
    const res = await app.inject({ method: "POST", url: "/api/files", payload: { kind: "worldbook", name, content: JSON.stringify({ entries }) } });
    assert.equal(res.statusCode, 200, res.body);
    ids.push(res.json().id);
  }
  const selection = await app.inject({ method: "PUT", url: "/api/worldbooks/active", payload: { ids } });
  assert.deepEqual(selection.json().active, ids);
  assert.equal((await getBooks()).injection, undefined);
  const send = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://model.example/v1/chat/completions");
    return new Response([
      'data: {"choices":[{"delta":{"content":"收到"}}]}',
      'data: {"usage":{"prompt_tokens":11,"completion_tokens":1}}',
      "data: [DONE]", "",
    ].join("\n\n"));
  });
  const chat = await app.inject({ method: "POST", url: "/api/chat", payload: { streamFormat: "ndjson", messages: [{ role: "user", text: "关键词" }] } });
  assert.equal(chat.statusCode, 200, chat.body);
  const { messages } = JSON.parse(send.mock.calls[0].arguments[1].body);
  assert.match(messages[0].content, /《甲书》/);
  assert.match(messages[1].content, /《乙书》/);
  assert.ok(messages.every((m) => !m.content.includes("《丙书》") && !m.content.includes("长".repeat(10))));
  const usage = chat.body.trim().split("\n").map(JSON.parse).find((frame) => frame.type === "usage").usage;
  assert.equal(usage.estimateReason, "input_underreported");
  assert.equal(usage.parts.history, estTokens("关键词"));
  assert.ok(usage.parts.worldbook <= 150);
  assert.deepEqual(usage.worldbooks.map((b) => [b.id, b.status]), [[ids[0], "all"], [ids[1], "partial"], [ids[2], "over_limit"]]);
  assert.deepEqual((await getBooks()).injection, usage.worldbooks);
  assert.deepEqual((await app.inject("/api/chat/history")).json().messages.at(-1).usage, usage);
  assert.equal((await setLimit(defaultTokenLimit)).json().worldbookTokenLimit, 100_000);
});
