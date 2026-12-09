import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import Fastify from "fastify";

test("Eventide runs in the real chat and proactive entry points", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-eventide-turns-"));
  process.env.ECHO_DATA_DIR = dir;
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { applySettingsPatch } = await import("../src/config.js");
  const { readChat } = await import("../src/chat-store.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: settingsRoute } = await import("../src/routes/settings.js");
  const { wake } = await import("../src/proactive.js");
  const app = Fastify();
  t.after(async () => {
    setCodexBridgeForTests(null);
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  await ensureDataTree(dir);
  await writeJSON(paths.config(dir), {
    apiMode: "custom", activePresetId: "test", model: "test", sereinHookEnabled: false,
    presets: [{ id: "test", name: "test", apiKey: "fake-key", url: "https://model.example/v1" }],
  });
  await app.register(chatRoute);
  await app.register(settingsRoute);
  const calls = [];
  const upstream = [];
  const settlement = { settlement_result: "continued", heat_delta: 2 };
  const dreamPrompt = '<random_output_event kind="dream_card"><dream_seed>潮声</dream_seed></random_output_event>';
  let holdPrompt, promptStarted, settled, offline = false, failModel = false;
  t.mock.method(http, "request", (url, _options, respond) => {
    const endpoint = new URL(url).pathname;
    const request = new EventEmitter();
    const respondJSON = value => respond(Object.assign(Readable.from([JSON.stringify(value)]), { statusCode: 200 }));
    request.end = body => {
      const data = JSON.parse(body || "{}");
      calls.push({ endpoint, data });
      if (offline) {
        if (endpoint === "/settle_prompt") promptStarted?.();
        return request.emit("error", new Error("ECONNREFUSED"));
      }
      if (endpoint === "/tick_render") return respondJSON({ card: "身体状态" });
      if (endpoint === "/settle_prompt") {
        promptStarted?.();
        if (holdPrompt) return void (holdPrompt = () => respondJSON({ prompt: "结算提示" }));
        return respondJSON({ prompt: "结算提示" });
      }
      if (endpoint === "/settle") {
        respondJSON({ applied: {} });
        settled?.();
      }
      if (endpoint === "/dream_check") respondJSON({ dream: { id: "dream-1", seed: { theme: "潮声" }, prompt: dreamPrompt } });
      if (endpoint === "/dream_complete") respondJSON({ ok: true });
      if (endpoint === "/state") respondJSON({ cycle: "stable", cycleName: "平稳期", activeEvent: "morning_arousal",
        activeEventName: "晨间反应", payload: { heat: { label: "热度", level: "中", value: 50 } } });
    };
    return request;
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://model.example/v1/chat/completions");
    const body = JSON.parse(options.body);
    upstream.push(body);
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: [DONE]\n\n');
    if (body.messages.at(-1).content === "结算提示") {
      if (failModel) return new Response("unavailable", { status: 503 });
      return Response.json({ choices: [{ message: { content: "\x60\x60\x60json\n" + JSON.stringify(settlement) + "\n\x60\x60\x60" } }] });
    }
    const hasDream = body.messages.some(message => message.content.includes("<dream_seed>潮声</dream_seed>"));
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      thought: "想说点什么", summary: "想和她说句话", send: hasDream, message: hasDream ? "刚做梦听见了潮声。" : "",
      ...(hasDream && { after_effect_tags: ["tender"] }),
    }) } }] });
  });
  let turn = 0;
  const send = (extra = {}) => app.inject({ method: "POST", url: "/api/chat", payload: {
    streamFormat: "ndjson", ids: { user: "turn-" + ++turn }, messages: [{ role: "user", text: "亲爱的" }], ...extra,
  } });

  await t.test("reply finishes while settlement is still waiting, then writes the model result", { timeout: 3000 }, async () => {
    holdPrompt = true;
    const started = new Promise(resolve => { promptStarted = resolve; });
    const finished = new Promise(resolve => { settled = resolve; });
    await applySettingsPatch({ eventide: { callWords: "亲爱的，Echo" } });
    const reply = await send();
    assert.match(reply.body, /收到/);
    await started;
    assert.deepEqual(calls.map(call => call.endpoint), ["/tick_render", "/settle_prompt"]);
    assert.equal(calls[0].data.callWords, "亲爱的，Echo");
    holdPrompt();
    holdPrompt = null;
    await finished;
    assert.equal(calls.at(-1).data.replyText, "收到");
    assert.deepEqual(calls.at(-1).data.settlement, settlement);
    assert.equal(upstream.at(-1).stream, false);
    promptStarted = settled = null;
  });

  await t.test("the read-only card returns levels and names without internal scores", async () => {
    const response = await app.inject("/api/eventide/state");
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { cycle: "平稳期", activeEvent: "晨间反应", levels: [{ label: "热度", level: "中" }] });
  });

  await t.test("model failure falls back to null and a regenerated reply is never settled", { timeout: 3000 }, async () => {
    failModel = true;
    const finished = new Promise(resolve => { settled = resolve; });
    assert.match((await send()).body, /收到/);
    await finished;
    assert.equal(calls.at(-1).data.settlement, null);
    settled = null;
    failModel = false;
    const before = calls.filter(call => call.endpoint === "/settle_prompt").length;
    assert.match((await send({ regenerate: true })).body, /收到/);
    await setImmediate();
    assert.equal(calls.filter(call => call.endpoint === "/settle_prompt").length, before);
  });

  await t.test("Codex replies write back without invoking a model for settlement", { timeout: 3000 }, async () => {
    setCodexBridgeForTests({ busy: false, async runTurn({ handlers }) {
      handlers.onContent("收到");
      return { status: "completed" };
    } });
    const before = upstream.length;
    const callCount = calls.length;
    const finished = new Promise(resolve => { settled = resolve; });
    assert.match((await send({ modelConnection: "codex", model: "test" })).body, /收到/);
    await finished;
    settled = null;
    assert.equal(upstream.length, before);
    assert.deepEqual(calls.slice(callCount).map(call => call.endpoint), ["/tick_render", "/settle"]);
    assert.equal(calls.at(-1).data.settlement, null);
  });

  await t.test("offline Eventide leaves replies intact and the disabled switch skips all chat requests", { timeout: 3000 }, async () => {
    offline = true;
    const attempted = new Promise(resolve => { promptStarted = resolve; });
    assert.match((await send()).body, /收到/);
    await attempted;
    promptStarted = null;
    const count = calls.length;
    await applySettingsPatch({ eventide: { enabled: false } });
    assert.match((await send()).body, /收到/);
    await setImmediate();
    assert.equal(calls.length, count);
    offline = false;
  });

  await t.test("dreams respect both switches and quiet hours, then use the existing proactive writer", async () => {
    await writeJSON(path.join(paths.settings(dir), "proactive.json"), {
      enabled: true, quietStart: "00:00", quietEnd: "00:00", writer: "decider", minGapMin: 0, maxUnanswered: 5,
    });
    const checks = () => calls.filter(call => call.endpoint === "/dream_check").length;
    const { saveProactiveSettings } = await import("../src/proactive.js");
    const { localTime } = await import("../src/local-time.js");
    assert.equal((await wake()).kind, "skipped");
    assert.equal(checks(), 0);
    await applySettingsPatch({ eventide: { enabled: true, dreams: false } });
    assert.equal((await wake()).kind, "skipped");
    assert.equal(checks(), 0);
    await applySettingsPatch({ eventide: { dreams: true } });
    const now = Date.now();
    await saveProactiveSettings({ quietStart: localTime(now - 60_000).time, quietEnd: localTime(now + 60_000).time });
    assert.equal((await wake()).reason, "免打扰");
    assert.equal(checks(), 0);
    await saveProactiveSettings({ quietStart: "00:00", quietEnd: "00:00" });
    const result = await wake();
    assert.equal(result.kind, "sent", JSON.stringify(result));
    assert.equal(checks(), 1);
    const message = (await readChat()).messages.at(-1);
    assert.equal(message.text, "刚做梦听见了潮声。");
    assert.equal(message.proactive, true);
    assert.deepEqual(calls.at(-1).data.tags, ["tender"]);
    assert.equal(calls.at(-1).endpoint, "/dream_complete");
    assert.doesNotMatch(JSON.stringify(message), /dream_seed|after_effect_tags/);
  });
});
