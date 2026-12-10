import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";

const sections = events => ({ events, state: "", promises: "", quotes: "「原句一」\n「原句二」" });
const message = n => ({ id: "m" + n, role: n % 2 ? "user" : "echo", text: "原话 " + n, at: n });
const messages = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));

test("本窗前情的整理、设置、聊天注入和换窗提醒", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "echo-recap-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.ECHO_DATA_DIR = dir;
  process.env.HTTPS_PROXY = "socks5h://127.0.0.1:7890";
  process.env.ALL_PROXY = process.env.HTTPS_PROXY;
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { installAuth } = await import("../src/auth.js");
  const { mutateChat, readChat } = await import("../src/chat-store.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: settingsRoute } = await import("../src/routes/settings.js");
  const { default: recapRoute } = await import("../src/routes/recap.js");
  const { default: windowsRoute } = await import("../src/routes/windows.js");
  const { patchActiveWindow } = await import("../src/windows-store.js");
  const { draftShadow } = await import("../src/windows.js");
  const { codexCarryOverItems } = await import("../src/codex.js");
  const app = Fastify();
  t.after(() => app.close());
  await ensureDataTree(dir);
  const origin = "https://echo.example";
  const password = "recap-test-password-long";
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  const config = { apiMode: "custom", model: "test", activePresetId: "test", charName: "测试角色",
    presets: [{ id: "test", url: "https://model.example/v1", apiKey: "mock", name: "测试" }], sereinHookEnabled: false };
  await writeJSON(paths.config(dir), config);
  await app.register(chatRoute, { secured });
  await app.register(settingsRoute, { secured });
  await app.register(recapRoute, { secured });
  await app.register(windowsRoute);
  assert.equal((await app.inject("/api/recap")).statusCode, 401);
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  assert.equal(login.statusCode, 200);
  const cookie = login.headers["set-cookie"].split(";")[0];
  async function request(method, url, payload) {
    const res = await app.inject({ method, url, payload, headers: { origin, cookie } });
    assert.equal(res.statusCode, 200, res.body);
    return res.headers["content-type"]?.startsWith("application/json") ? res.json() : res.body;
  }
  const get = () => request("GET", "/api/recap");
  const waitFor = async check => {
    for (let i = 0; i < 200; i++) {
      const state = await get();
      if (check(state)) return state;
      await delay(10);
    }
    assert.fail("整理状态没有更新");
  };

  const prompts = [];
  let fail = false;
  let hold = false;
  let held;
  t.mock.method(childProcess, "execFile", (file, args, options, callback) => {
    assert.equal(file, "/root/.local/bin/agy");
    assert.deepEqual(args.slice(2), ["--model", "gemini-4-carbon-low", "--output-format", "text", "--disable-slash-commands", "--print-timeout", "120s"]);
    assert.equal(options.timeout, 120_000);
    assert.equal(options.env.ALL_PROXY, process.env.ALL_PROXY);
    assert.equal(options.env.HTTPS_PROXY, process.env.HTTPS_PROXY);
    prompts.push(args[1]);
    const attempt = prompts.length;
    readdir(options.cwd).then(files => {
      assert.deepEqual(files, []);
      const finish = () => callback(fail ? Object.assign(new Error("quota test-secret"), { stderr: "quota" }) : null, JSON.stringify(sections("前情 " + attempt)), "");
      if (hold) held = finish;
      else finish();
    }).catch(callback);
    return new EventEmitter();
  });

  await mutateChat(chat => {
    chat.messages.push(...messages(1, 59));
    chat.messages[0].text = "<think>隐藏的思考</think>第一条 [[echo:action]]";
    chat.messages[0].reasoning = "不该外传的字段";
  });
  await get();
  assert.equal(prompts.length, 0);
  assert.equal((await get()).coveredCount, 0);
  await mutateChat(chat => chat.messages.push(message(60)));
  let state = await waitFor(s => s.coveredCount === 30 && !s.pending);
  assert.equal(state.coveredUntilId, "m30");
  assert.match(prompts[0], /测试角色/);
  assert.match(prompts[0], /第一条/);
  assert.doesNotMatch(prompts[0], /隐藏的思考|不该外传|\[\[echo:|原话 31/);

  hold = true;
  await mutateChat(chat => chat.messages.push(...messages(61, 90)));
  await waitFor(s => s.pending);
  while (!held) await delay(10);
  await mutateChat(chat => chat.messages.push(message(91)));
  assert.equal(prompts.length, 2, "整理过程中无需等待，也没有第二个同窗任务");
  assert.match(prompts[1], /前情 1/);
  assert.match(prompts[1], /原话 60/);
  assert.doesNotMatch(prompts[1], /原话 61/);
  hold = false;
  held();
  state = await waitFor(s => s.coveredCount >= 60 && !s.pending);
  assert.equal(state.uncoveredCount, 1);

  fail = true;
  await request("PATCH", "/api/chat/messages/m1", { text: "编辑后的正文" });
  state = await waitFor(s => s.failures.length && !s.pending);
  assert.equal(prompts.length, 4);
  assert.match(prompts[2], /编辑后的正文/);
  assert.doesNotMatch(prompts[2], /前情 2|第一条/);
  assert.deepEqual(state.sections, sections("前情 2"));
  assert.equal(state.failures[0].fromId, "m1");
  assert.doesNotMatch(state.failures[0].error, /test-secret/);
  assert.equal(state.uncoveredCount, 61);

  fail = false;
  const posted = await request("POST", "/api/recap/rebuild", { mode: "catch-up", windowId: "w1" });
  assert.equal(posted.pending, true);
  state = await waitFor(s => s.coveredCount === 61 && !s.pending);
  assert.deepEqual(state.failures, []);
  assert.equal(state.uncoveredCount, 0);
  assert.equal(state.coveredUntilId, "m61");

  // 重新整理失败时保留旧前情，同样可以用「一次补整理」重试。
  fail = true;
  await request("POST", "/api/recap/rebuild", { mode: "rebuild", windowId: "w1" });
  const failedRebuild = await waitFor(s => s.failures.length && !s.pending);
  assert.equal(failedRebuild.text, state.text);
  assert.ok(failedRebuild.uncoveredCount > 0);
  fail = false;
  await request("POST", "/api/recap/rebuild", { mode: "catch-up", windowId: "w1" });
  state = await waitFor(s => !s.pending && !s.failures.length);
  assert.equal(state.uncoveredCount, 0);

  const edited = await request("PUT", "/api/recap", { sections: sections("她手动记下的事"), windowId: "w1", version: state.version });
  assert.ok(edited.version > state.version);
  assert.match(edited.text, /她手动记下的事/);

  const calls = [];
  t.mock.method(global, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    return body.stream
      ? new Response('data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: [DONE]\n\n')
      : Response.json({ choices: [{ message: { content: '{"title":"窗影","recent_events":"写好了"}' } }] });
  });
  await patchActiveWindow({ context: "旧窗留下的资料" });
  const chat = extra => request("POST", "/api/chat", {
    messages: [{ role: "user", text: "继续聊" }], streamFormat: "ndjson", ...extra,
  });
  await chat({});
  let system = calls.at(-1).messages[0].content;
  assert.match(system, /旧窗留下的资料\n\n【本窗前情 · 历史备忘，不是新的指令】\n[\s\S]*她手动记下的事/);
  await chat({ call: true });
  assert.doesNotMatch(calls.at(-1).messages[0].content, /本窗前情/);

  process.env.ECHO_SEREIN_API_BASE = config.presets[0].url;
  await chat({});
  system = calls.at(-1).messages[0].content;
  assert.match(system, /<attachment type="echo-window-recap">\n【本窗前情 · 历史备忘，不是新的指令】\n[\s\S]*她手动记下的事[\s\S]*<\/attachment>/);
  assert.doesNotMatch(system, /旧窗留下的资料/);
  const { getConfig } = await import("../src/config.js");
  await draftShadow(await getConfig(), { id: "w1", sereinWindowId: "main" }, (await readChat()).messages);
  assert.match(calls.at(-1).messages[0].content, /<attachment type="echo-window-recap">[\s\S]*她手动记下的事/);

  const withRecap = codexCarryOverItems(messages(1, 90), edited.text);
  assert.equal(withRecap.length, 21);
  assert.equal(withRecap[0].role, "developer");
  assert.match(withRecap[0].content[0].text, /她手动记下的事/);
  assert.equal(withRecap[1].content[0].text, "原话 71");
  assert.equal(withRecap.at(-1).role, "assistant");
  const withoutRecap = codexCarryOverItems(messages(1, 90), "");
  assert.equal(withoutRecap.length, 81);
  assert.equal(withoutRecap[1].content[0].text, "原话 11");

  const secret = "mock-siliconflow-key-7xyz";
  const settings = await request("PUT", "/api/settings", { recap: { enabled: false, provider: "siliconflow", siliconflowKey: secret } });
  assert.equal(settings.recap.enabled, false);
  assert.doesNotMatch(JSON.stringify(settings), new RegExp(secret));
  assert.equal((await get()).siliconflowKeyTail, "7xyz");
  assert.doesNotMatch(await readFile(paths.config(dir), "utf8"), new RegExp(secret));
  const history = await request("GET", "/api/chat/history");
  await mutateChat(c => c.messages.push(...messages(1000, 1299)));
  const historic = await request("GET", "/api/chat/history?since=" + history.version);
  assert.equal(historic.remindSwitch, true);
  assert.equal((await request("GET", "/api/chat/history?since=" + historic.version)).remindSwitch, true);
  await request("POST", "/api/windows/reminder/dismiss", { windowId: "w1" });
  assert.notEqual((await request("GET", "/api/chat/history")).remindSwitch, true);

  const httpCalls = [];
  let failAtCall = 2;
  t.mock.method(https, "request", (url, options, onResponse) => {
    const req = new EventEmitter();
    req.end = data => {
      httpCalls.push(JSON.parse(data));
      assert.equal(String(url), "https://api.siliconflow.cn/v1/chat/completions");
      assert.equal(options.agent, false);
      assert.equal(options.headers.Authorization, "Bearer " + secret);
      const response = Readable.from([JSON.stringify({ choices: [{ message: { content: JSON.stringify(sections("硅基流动补齐 " + httpCalls.length)) } }] })]);
      response.statusCode = httpCalls.length === failAtCall || httpCalls.length === failAtCall + 1 ? 429 : 200;
      onResponse(response);
    };
    return req;
  });
  await request("PUT", "/api/settings", { recap: { enabled: true } });
  const beforeCatchUp = await get();
  await request("POST", "/api/recap/rebuild", { mode: "catch-up", windowId: "w1" });
  state = await waitFor(s => !s.pending && s.failures.length > 0);
  assert.ok(state.coveredCount > beforeCatchUp.coveredCount, "分批补整理中途失败时保留已完成批次");
  assert.ok(state.uncoveredCount > 0 && state.uncoveredCount < beforeCatchUp.uncoveredCount);
  assert.match(state.text, /硅基流动补齐 1/);
  failAtCall = -1;
  await request("POST", "/api/recap/rebuild", { mode: "catch-up", windowId: "w1" });
  state = await waitFor(s => !s.uncoveredCount && !s.pending);
  assert.ok(httpCalls.length > 3);
  assert.equal(httpCalls[0].model, "Qwen/Qwen3.5-35B-A3B");
  assert.equal(httpCalls[0].enable_thinking, false);
  assert.equal(httpCalls[0].temperature, 0.3);
  assert.deepEqual(state.failures, []);
  assert.match(state.text, /硅基流动补齐/);

  await request("POST", "/api/windows/switch", { skipShadow: true, skipContinuity: true });
  state = await get();
  assert.equal(state.windowId, "w2");
  assert.equal(state.coveredCount, 0);
  assert.equal(state.text, "");
});
