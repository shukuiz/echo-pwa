import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

// sixoner 一类中转偷偷给模型挂了 search_web 工具：模型发 tool_calls 不写暗号，回复不能变空白
test("native search tool_calls from a relay run echo's own web search", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-native-search-"));
  const originalFetch = globalThis.fetch;
  process.env.ECHO_DATA_DIR = dir;
  process.env.ECHO_WSF_URL = "http://mock-search";
  const storage = await import("../src/storage.js");
  await storage.ensureDataTree(dir);
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "custom", provider: "openai", officialKeys: {},
    presets: [{ id: "p", name: "mock", url: "https://mock-model/v1", apiKey: "k" }], activePresetId: "p", model: "mock",
  });
  const app = Fastify();
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  let searches = 0;
  let mode = "search";
  const sse = (deltas, finish) => new Response(deltas.map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join("") +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  const toolDeltas = (name, args) => [{ reasoning_content: "想查一下" },
    { tool_calls: [{ index: 0, id: "toolu_1", type: "function", function: { name, arguments: "" } }] },
    { tool_calls: [{ index: 0, function: { arguments: args } }] }];
  globalThis.fetch = async (url, opts) => {
    if (String(url) === "http://mock-search/search") {
      searches++;
      assert.equal(JSON.parse(opts.body).query, "茶百道 新品");
      return Response.json({ results: [{ title: "茶百道冬季新品", url: "https://tea.example/new", content: "新品上市" }] });
    }
    const input = JSON.parse(opts.body);
    const all = input.messages.map(message => typeof message.content === "string" ? message.content : "").join("\n");
    if (mode === "search") {
      if (all.includes("茶百道冬季新品")) return sse([{ content: "查到了，冬季新品刚上。" }], "stop");
      return sse(toolDeltas("search_web", "{\"query\":\"茶百道 新品\"}"), "tool_calls");
    }
    // mode other：别的工具，提醒之后改写文字
    if (all.includes("你现在没有任何工具可以调用")) return sse([{ content: "好，我直接说。" }], "stop");
    return sse(toolDeltas("get_weather", "{\"city\":\"上海\"}"), "tool_calls");
  };

  const { searchToolQuery } = await import("../src/routes/chat.js");
  assert.equal(searchToolQuery({ name: "search_web", args: "{\"query\":\"a b\"}" }), "a b");
  assert.equal(searchToolQuery({ name: "WebSearch", args: "{\"q\":\"x\"}" }), "x");
  assert.equal(searchToolQuery({ name: "music_search", args: "{\"query\":\"x\"}" }), "");
  assert.equal(searchToolQuery({ name: "get_weather", args: "{\"city\":\"x\"}" }), "");

  await app.register((await import("../src/routes/chat.js")).default);
  const chat = async (genId) => {
    const res = await app.inject({ method: "POST", url: "/api/chat", payload: {
      streamFormat: "ndjson", chatSteps: true, genId, messages: [{ role: "user", text: "搜搜茶百道新品" }],
    } });
    assert.equal(res.statusCode, 200, res.body);
    return res.body.trim().split("\n").map(line => JSON.parse(line));
  };
  const text = events => events.filter(e => e.type === "delta" && e.kind === "content").map(e => e.text ?? e.delta ?? e.content ?? "").join("");

  const good = await chat("gen_tool_search");
  assert.equal(searches, 1);
  assert.ok(good.some(e => e.type === "step" && e.kind === "search" && e.status === "done"), JSON.stringify(good));
  const history = (await app.inject({ method: "GET", url: "/api/chat/history" })).json();
  assert.equal(history.messages.find(m => m.genId === "gen_tool_search").text, "查到了，冬季新品刚上。");

  mode = "other";
  await chat("gen_tool_other");
  const history2 = (await app.inject({ method: "GET", url: "/api/chat/history" })).json();
  assert.equal(history2.messages.find(m => m.genId === "gen_tool_other").text, "好，我直接说。");
});
