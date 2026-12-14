import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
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
  const calls = [];
  const upstream = [];
  const settlement = { settlement_result: "continued", heat_delta: 2 };
  const dreamPrompt = '<random_output_event kind="dream_card"><dream_seed>潮声</dream_seed></random_output_event>';
  let settled, offline = false, omitData = false, rejectModel = false;
  t.mock.method(http, "request", (url, _options, respond) => {
    const endpoint = new URL(url).pathname;
    const request = new EventEmitter();
    const respondJSON = value => respond(Object.assign(Readable.from([JSON.stringify(value)]), { statusCode: 200 }));
    request.end = body => {
      const data = JSON.parse(body || "{}");
      calls.push({ endpoint, data });
      if (offline) return request.emit("error", new Error("ECONNREFUSED"));
      if (endpoint === "/tick_render") return respondJSON({ card: "身体状态" });
      if (endpoint === "/settle_prompt") return respondJSON({ prompt: "结算提示" });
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
  function answer(body) {
    upstream.push(body);
    if (body.stream) {
      if (rejectModel) return Response.json({ error: { message: "stream_options unsupported" } }, { status: 400 });
      const data = JSON.stringify({ eventide: settlement, invite: "snow", voiceTone: ["收(laughs)到"] });
      const chunks = omitData ? ["收到", "<echo-turn>", '{"eventide":'] :
        ["收到", "<ec", "ho-turn>", data.slice(0, 23), data.slice(23), "</echo-", "turn>"];
      return new Response(chunks.map(content => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n").join("") + "data: [DONE]\n\n");
    }
    const hasDream = body.messages.some(message => message.content.includes("<dream_seed>潮声</dream_seed>"));
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      thought: "想说点什么", summary: "想和她说句话", send: hasDream, message: hasDream ? "刚做梦听见了潮声。" : "",
      ...(hasDream && { after_effect_tags: ["tender"] }),
    }) } }] });
  }
  const model = http.createServer(async (request, response) => {
    assert.equal(request.url, "/v1/chat/completions");
    let input = "";
    for await (const chunk of request) input += chunk;
    const reply = answer(JSON.parse(input));
    response.writeHead(reply.status, Object.fromEntries(reply.headers));
    response.end(await reply.text());
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  t.after(() => new Promise(resolve => model.close(resolve)));
  await ensureDataTree(dir);
  await writeJSON(paths.config(dir), {
    apiMode: "custom", activePresetId: "test", model: "test", sereinHookEnabled: false,
    presets: [{ id: "test", name: "test", apiKey: "fake-key", url: "http://127.0.0.1:" + model.address().port + "/v1" }],
  });
  await app.register(chatRoute);
  await app.register(settingsRoute);
  let turn = 0;
  const send = (extra = {}) => app.inject({ method: "POST", url: "/api/chat", payload: {
    streamFormat: "ndjson", singleTurn: true, voiceBook: "轻声世界书", ids: { user: "turn-" + ++turn }, messages: [{ role: "user", text: "亲爱的" }], ...extra,
  } });

  await t.test("one model request supplies the visible reply, voice tone, invitation and Eventide settlement", { timeout: 3000 }, async () => {
    const finished = new Promise(resolve => { settled = resolve; });
    await applySettingsPatch({ eventide: { callWords: "亲爱的，Echo" } });
    const reply = await send();
    await finished;
    settled = null;
    assert.equal(upstream.length, 1);
    assert.match(upstream[0].messages[0].content, /结算提示/);
    assert.match(upstream[0].messages[0].content, /轻声世界书/);
    const frames = reply.body.trim().split("\n").map(JSON.parse);
    assert.equal(frames.filter(f => f.type === "content").map(f => f.text).join(""), "收到");
    assert.deepEqual(frames.find(f => f.type === "reply_data"), {
      type: "reply_data", offline: { kind: "invite", room: "snow" }, voiceTone: ["收(laughs)到"],
    });
    assert.doesNotMatch(reply.body, /echo-turn|heat_delta|settlement_result/);
    assert.deepEqual(calls.map(call => call.endpoint), ["/tick_render", "/settle_prompt", "/settle"]);
    assert.equal(calls[0].data.callWords, "亲爱的，Echo");
    assert.equal(calls[1].data.userText, "亲爱的");
    assert.equal(calls[2].data.replyText, "收到");
    assert.deepEqual(calls[2].data.settlement, settlement);
    const saved = (await readChat()).messages.at(-1);
    assert.equal(saved.text, "收到");
    assert.equal(saved.offline.room, "snow");
    assert.doesNotMatch(JSON.stringify(saved), /heat_delta|echo-turn/);
  });

  await t.test("the read-only card returns levels and names without internal scores", async () => {
    const response = await app.inject("/api/eventide/state");
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { cycle: "平稳期", activeEvent: "晨间反应", levels: [{ label: "热度", level: "中" }] });
  });

  await t.test("missing metadata, regenerate, call and a rejected request never try a second model", async () => {
    const before = calls.filter(call => call.endpoint === "/settle").length;
    let requests = upstream.length;
    omitData = true;
    const response = await send();
    assert.match(response.body, /收到/);
    assert.doesNotMatch(response.body, /echo-turn|eventide|reply_data/);
    assert.equal(upstream.length, ++requests);
    omitData = false;
    assert.match((await send({ regenerate: true })).body, /收到/);
    assert.equal(upstream.length, ++requests);
    const call = await send({ call: true });
    assert.match(call.body, /voiceTone/);
    assert.doesNotMatch(call.body, /"offline"/);
    assert.equal(upstream.length, ++requests);
    rejectModel = true;
    assert.match((await send()).body, /"type":"error"/);
    assert.equal(upstream.length, ++requests);
    rejectModel = false;
    await setImmediate();
    assert.equal(calls.filter(call => call.endpoint === "/settle").length, before);
  });

  await t.test("Codex applies turn data from one bridge call", { timeout: 3000 }, async () => {
    let codex = 0;
    setCodexBridgeForTests({ busy: false, async runTurn({ handlers, paper }) {
      codex++;
      assert.match(paper.prompt, /结算提示/);
      handlers.onContent("收到<echo-turn>" + JSON.stringify({ eventide: settlement }) + "</echo-turn>");
      return { status: "completed" };
    } });
    const before = upstream.length;
    const callCount = calls.length;
    const finished = new Promise(resolve => { settled = resolve; });
    assert.match((await send({ modelConnection: "codex", model: "test" })).body, /收到/);
    await finished;
    settled = null;
    assert.equal(upstream.length, before);
    assert.equal(codex, 1);
    assert.deepEqual(calls.slice(callCount).map(call => call.endpoint), ["/tick_render", "/settle_prompt", "/settle"]);
    assert.deepEqual(calls.at(-1).data.settlement, settlement);
  });

  await t.test("offline Eventide leaves replies intact and the disabled switch skips all chat requests", async () => {
    offline = true;
    assert.match((await send()).body, /收到/);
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
