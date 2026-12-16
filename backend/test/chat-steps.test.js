import { stripAffectContext } from "../src/affect/tags.js";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("API thinking, web search, sources and browser action steps survive history reads", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-chat-steps-"));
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
  let failSearch = false;
  globalThis.fetch = async (url, opts) => {
    if (String(url) === "http://mock-search/search") {
      assert.equal(JSON.parse(opts.body).query, "今晚天气");
      return failSearch ? new Response("", { status: 503 }) : Response.json({ results: [
        { title: "天气报道", url: "https://weather.example/today", content: "今晚晴" },
        { title: "重复报道", url: "https://weather.example/today", content: "今晚晴" },
        { title: "未引用报道", url: "https://unused.example/news", content: "夜间预报" },
      ] });
    }
    assert.match(String(url), /^https:\/\/mock-model\/v1/);
    const input = JSON.parse(opts.body);
    if (stripAffectContext(input.messages.at(-1).content) === "early-disconnect") throw new TypeError("fetch failed");
    const followup = input.messages.some(message => message.content.includes("现在根据搜索结果"));
    const chunks = followup ? [{ content: failSearch ? "这次没查到。" : "天气报道说今晚晴。" }] :
      [{ reasoning_content: "I should check." }, { content: "[[echo:search:今晚天气]]" }];
    return new Response(chunks.map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join("") + "data: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } });
  };

  await app.register((await import("../src/routes/chat.js")).default);
  const chat = async (genId, text = "今晚天气如何？") => {
    const res = await app.inject({ method: "POST", url: "/api/chat", payload: {
      streamFormat: "ndjson", chatSteps: true, genId, messages: [{ role: "user", text }],
    } });
    assert.equal(res.statusCode, 200, res.body);
    return res.body.trim().split("\n").map(line => JSON.parse(line)).filter(event => event.type === "step");
  };

  const good = await chat("gen_good");
  assert.deepEqual(good.map(step => [step.kind, step.status]), [
    ["thinking", "running"], ["thinking", "done"], ["search", "running"], ["search", "done"],
    ["sources", "running"], ["sources", "done"],
  ]);
  assert.equal(good[1].durationMs, good[1].endedAt - good[0].startedAt);
  assert.equal(good[1].detail.text, "I should check.");
  assert.equal(good[3].title_args.query, "今晚天气");
  assert.deepEqual(good.at(-1).detail.items.map(item => item.url), ["https://weather.example/today"]);

  failSearch = true;
  const failed = await chat("gen_failure");
  assert.deepEqual(failed.map(step => step.status), ["running", "done", "running", "error"]);
  assert.match(failed.at(-1).detail.error, /HTTP 503/);

  const localStep = { genId: "gen_good", id: "client-1", kind: "voice", status: "error",
    startedAt: 50, endedAt: 150, error: "语音服务不可用" };
  for (let i = 0; i < 2; i++) {
    assert.equal((await app.inject({ method: "POST", url: "/api/chat/action-step", payload: localStep })).statusCode, 200);
  }

  const history = (await app.inject({ method: "GET", url: "/api/chat/history" })).json();
  const saved = history.messages.find(message => message.genId === "gen_good").steps;
  assert.deepEqual(saved.filter(step => step.id !== localStep.id), good.filter(step => step.status === "done"));
  const savedAction = saved.find(step => step.id === localStep.id);
  assert.equal(savedAction.durationMs, 100);
  assert.equal(savedAction.detail.error, "语音服务不可用");
  assert.equal(saved.at(-1).kind, "sources");
  assert.deepEqual(history.messages.find(message => message.genId === "gen_failure").steps, failed.filter(step => step.status !== "running"));
  const snapshot = (await app.inject({ method: "GET", url: "/api/chat/generations/gen_good" })).json();
  assert.deepEqual(snapshot.steps, saved);

  const firstError = async genId => {
    const result = await app.inject({ method: "POST", url: "/api/chat", payload: {
      streamFormat: "ndjson", chatSteps: true, genId,
      messages: [{ role: "user", text: "early-disconnect" }],
    } });
    assert.equal(result.statusCode, 200);
    assert.match(result.headers["content-type"], /application\/x-ndjson/);
    assert.deepEqual(result.json(), {
      type: "error", kind: "network", text: "网络或隧道断开了，模型那边没接上；稍后重试就好", actions: ["retry"],
    });
  };
  await firstError("api_first_error");

  await t.test("Codex app-server item steps report results and failures", async t => {
    await storage.writeJSON(storage.paths.config(dir), { apiMode: "codex", codex: { model: "gpt-mock", showThinking: true } });
    const { setCodexBridgeForTests } = await import("../src/codex.js");
    setCodexBridgeForTests({
      async runTurn({ text, handlers }) {
        if (text.includes("early-disconnect")) throw new Error("fetch failed");
        const reason = { type: "reasoning", id: "reason", summary: ["Thinking about it"] };
        handlers.onThought("我去翻翻记忆");
        handlers.onItem(reason, "start");
        handlers.onThought("Thinking about it", reason.id);
        handlers.onItem(reason, "done");
        const recall = { type: "mcpToolCall", id: "recall", server: "serein", tool: "recall_memory", arguments: { query: "旧事" } };
        handlers.onItem(recall, "start");
        const result = text.includes("recall-error")
          ? { status: "failed", error: { message: "记忆服务不可用" } }
          : { status: "completed", result: { structuredContent: { memories: [{ title: "第一次聊天", text: "你好" }] } } };
        handlers.onItem({ ...recall, ...result }, "done");
        handlers.onContent("你好");
        return { status: "completed" };
      },
    });
    t.after(() => setCodexBridgeForTests(undefined));

    await firstError("codex_first_error");

    const completed = await chat("codex_good", "再讲讲旧事");
    assert.deepEqual(completed.map(step => [step.kind, step.status]), [
      ["thinking", "running"], ["thinking", "done"], ["thinking", "running"], ["thinking", "done"],
      ["recall", "running"], ["recall", "done"],
    ]);
    assert.equal(completed[3].detail.text, "Thinking about it");
    assert.equal(completed[5].detail.items[0].title, "第一次聊天");
    assert.equal(completed[5].durationMs, completed[5].endedAt - completed[4].startedAt);
    const broken = await chat("codex_failure", "recall-error");
    assert.equal(broken.at(-1).status, "error");
    assert.equal(broken.at(-1).detail.error, "记忆服务不可用");
    const history = (await app.inject({ method: "GET", url: "/api/chat/history" })).json().messages;
    assert.deepEqual(history.find(message => message.genId === "codex_failure").steps, broken.filter(step => step.status !== "running"));
  });
});
