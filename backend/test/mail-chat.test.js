import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";

test("邮件使用独立的模型预设，回信引用只进模型上下文，角色动作只登记待寄", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-mail-chat-"));
  process.env.ECHO_DATA_DIR = dir;
  const config = await import("../src/storage.js");
  const { postOffice } = await import("../src/mail/index.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: mailRoute } = await import("../src/routes/mail.js");
  const app = Fastify();
  const nativeFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = nativeFetch;
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  await config.ensureDataTree(dir);
  await config.writeJSON(config.paths.config(dir), {
    apiMode: "custom", charName: "阿宁", model: "live-chat", activePresetId: "main",
    presets: [
      { id: "main", name: "聊天", url: "https://models.example/v1", apiKey: "fake", model: "live-chat" },
      { id: "mail", name: "写信", url: "https://mail-model.example/v1", apiKey: "fake", model: "letter-model",
        thinking: { innerVoiceAddress: "小雨" } },
    ],
    modelPresets: [{ id: "draft", name: "写信模型", mode: "custom", presetId: "mail", model: "letter-model" }],
  });
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const input = JSON.parse(options.body);
    calls.push({ url, input });
    if (input.stream === false && /请帮阿宁记住它/.test(input.messages.at(-1).content)) return Response.json({ choices: [{ message: {
      content: "<summary>阿宁写信说窗边的灯还亮着。</summary><keywords>窗边的灯、灯</keywords>",
    } }] });
    if (input.stream === false) return Response.json({ choices: [{ message: {
      content: "<subject>窗边的灯</subject><body>小雨：\n\n窗边的灯还亮着。\n\n阿宁</body><ps></ps>",
    } }] });
    const sse = JSON.stringify({ choices: [{ delta: { content: "我记得。\n[[echo:write_letter:她提到窗边的灯]]" } }] });
    return new Response(`data: ${sse}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  };
  const origin = "https://echo.example.com";
  const password = "only-a-post-office-test-password";
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(chatRoute, { secured });
  await app.register(mailRoute, { secured });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  const headers = { origin, cookie: login.headers["set-cookie"].split(";")[0] };
  await postOffice.saveSettings({ email: "reader@example.com", resendKey: "re_fake_secret", modelPresetId: "draft", quietStart: "00:00", quietEnd: "00:00" });

  const request = await app.inject({ method: "POST", url: "/api/mail/request", headers, payload: { letter_request: "写窗边的灯", length: "short", sendEmail: false } });
  assert.equal(request.statusCode, 200, request.body);
  const { letter } = request.json();
  assert.equal(calls[0].url, "https://mail-model.example/v1/chat/completions");
  assert.equal(calls[0].input.model, "letter-model");
  assert.match(calls[0].input.messages[0].content, /给小雨写一封/);
  assert.match(calls[0].input.messages[0].content, /150–300/);
  assert.equal(letter.send_status, "local");

  // 信写好后总结进长期记忆，来源标成这封信
  let memory;
  for (let i = 0; i < 50 && !memory; i++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    memory = (await config.readJSON(config.paths.store(dir), { memory: [] })).memory.find(row => row.source?.letterId === letter.id);
  }
  assert.ok(memory, "信件总结写进了记忆");
  assert.match(memory.text, /窗边的灯还亮着/);
  assert.deepEqual(memory.cues, ["窗边的灯"]);
  const summarized = (await postOffice.get(letter.id));
  assert.equal(summarized.summary, "阿宁写信说窗边的灯还亮着。");
  const chatCalls = () => calls.filter(call => call.input.stream !== false);

  const append = await app.inject({ method: "POST", url: "/api/chat/messages", headers, payload: { id: "user1", text: "我也记得", letterIds: [letter.id] } });
  assert.equal(append.statusCode, 200, append.body);
  const reply = await app.inject({ method: "POST", url: "/api/chat", headers, payload: {
    messages: [{ role: "user", text: "我也记得", letterIds: [letter.id] }], ids: { user: "user1", echo: "echo1" },
    replyOnly: true, streamFormat: "ndjson", genId: "mail-chat-generation",
  } });
  assert.equal(reply.statusCode, 200, reply.body);
  assert.equal(chatCalls()[0].input.model, "live-chat");
  assert.match(chatCalls()[0].input.messages.at(-1).content, /她在回这封信：窗边的灯[\s\S]*窗边的灯还亮着。/);
  assert.match(chatCalls()[0].input.messages[0].content, /write_letter/);
  const { messages } = (await app.inject({ method: "GET", url: "/api/chat/history", headers })).json();
  assert.deepEqual(messages.map(message => message.text), ["我也记得", "我记得。"]);
  assert.deepEqual(messages[0].letterIds, [letter.id]);
  const [pending] = await postOffice.pending();
  assert.equal(pending.reason, "self");
  assert.ok(pending.due_at > Date.now());
  const letterSteps = response => response.body.trim().split("\n").map(line => JSON.parse(line))
    .filter(frame => frame.type === "step" && frame.kind === "write_letter");
  assert.equal(letterSteps(reply).at(-1).status, "done");
  for (const [genId, echo] of [["mail-second-generation", "echo2"], ["mail-chat-generation", "echo1"]]) {
    const repeated = await app.inject({ method: "POST", url: "/api/chat", headers, payload: {
      messages: [{ role: "user", text: "嗯，我在。" }], ids: { echo }, replyOnly: true, streamFormat: "ndjson", genId,
    } });
    assert.equal(repeated.statusCode, 200, repeated.body);
    assert.deepEqual(letterSteps(repeated), [], "已有待寄的信时，后续消息和重试都不再提示登记");
  }
  assert.deepEqual(await postOffice.pending(), [pending]);

  await postOffice.cancel(pending.id);
  const results = await Promise.all(["race-a", "race-b"].map(id => postOffice.enqueue("晚点写信", id)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await postOffice.pending()).length, 1);

  t.mock.method(postOffice, "enqueue", async () => { throw new Error("磁盘写入失败"); });
  const failed = await app.inject({ method: "POST", url: "/api/chat", headers, payload: {
    messages: [{ role: "user", text: "你接着说。" }], ids: { echo: "echo3" }, replyOnly: true,
    streamFormat: "ndjson", genId: "mail-real-failure",
  } });
  assert.equal(failed.statusCode, 200);
  const failure = letterSteps(failed).at(-1);
  assert.equal(failure.status, "error");
  assert.equal(failure.detail.error, "磁盘写入失败");
});
