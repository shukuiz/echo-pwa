import test from "node:test";
import assert from "node:assert/strict";
import { buildUsage, estTokens, usageFromPayload } from "../src/usage.js";
import { parseBook } from "../src/worldbooks.js";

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
