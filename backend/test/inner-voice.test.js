import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import Fastify from "fastify";
import { extractInnerVoice, InnerVoiceStream } from "../src/inner-voice.js";
import { createChatReply } from "../src/chat-reply.js";

test("心声解析只保留首张纸条，正文中的剩余片段按原规则拼接", () => {
  const stream = new InnerVoiceStream();
  assert.equal(stream.push("  正文  <in"), "  正文");
  assert.equal(stream.push("NER_voice>  小纸条 </INNER_voice>  补一句"), "");
  assert.equal(stream.push("<inner_voice>另一张</inner_voice><inner"), "");
  assert.deepEqual(stream.finish(), { reply: "正文\n补一句", voice: "小纸条", suffix: "\n补一句" });
  assert.deepEqual(extractInnerVoice(" 正文 \n"), { reply: " 正文 \n", voice: null });
  assert.deepEqual(extractInnerVoice("正文 <inner_voice>写到一半"), { reply: "正文", voice: null });
  assert.deepEqual(extractInnerVoice("正文<inner_vo"), { reply: "正文", voice: null });
  const literal = new InnerVoiceStream();
  assert.equal(literal.push("正文<in"), "正文");
  assert.equal(literal.push("line>"), "<inline>");
});

test("心声第一段到达就发送纸条，流结束时不重复发送", () => {
  const frames = [];
  const raw = Object.assign(new EventEmitter(), {
    writeHead() {}, write(line) { frames.push(JSON.parse(line)); }, end() {},
  });
  const gen = {
    genId: "paper-live", text: "", listeners: new Set(), touch() {},
    push(type, text) {
      if (type === "content") this.text += text;
      if (type === "inner_voice") this.innerVoice = text;
    },
  };
  const stream = createChatReply({ raw, header() {}, hijack() {}, getHeaders: () => ({}) }, gen, {
    structured: true, innerVoice: true,
  });
  stream.delta("content", "正文 <INNER_voice>想");
  assert.deepEqual(frames.map(frame => frame.type), ["inner_voice_mode", "content", "inner_voice"]);
  assert.equal(frames.at(-1).text, "想");
  stream.delta("content", "你 </inner_");
  stream.delta("content", "voice>");
  assert.deepEqual(frames.at(-1), { type: "inner_voice", text: "想你" });
  assert.equal(gen.innerVoice, "想你");
  stream.delta("content", "<inner_voice>忽略第二张</inner_voice>");
  stream.finishInnerVoice();
  stream.finish();
  assert.equal(frames.filter(frame => frame.type === "inner_voice").length, 2);
  assert.equal(gen.text, "正文");
});

test("普通 API 与 Codex 分离心声、保留原生摘要，下一轮只读取历史正文", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-inner-voice-"));
  process.env.ECHO_DATA_DIR = dir;
  const app = Fastify();
  const { CodexBridge, setCodexBridgeForTests } = await import("../src/codex.js");
  const bridge = new CodexBridge({ dataDir: dir });
  t.mock.method(bridge, "ensure", async () => {});
  let threadCount = 0;
  const rpc = t.mock.method(bridge, "call", async (method, params) => {
    if (method === "thread/start") return { thread: { id: `thread-${++threadCount}` } };
    if (method === "turn/start") {
      const turn = bridge.turn;
      assert.equal(params.threadId, turn.threadId);
      turn.emit("thought", "Thinking about it", "summary");
      turn.emit("content", `回复${threadCount}：${params.input[0].text}<inner`, "message");
      turn.emit("content", "_voice>今天很想你。</inner_voice>", "message");
      bridge.turn = null;
      turn.done({ status: "completed" });
      return { turn: { id: `turn-${threadCount}` } };
    }
    assert.ok(method === "thread/inject_items" || method === "thread/unsubscribe", method);
    return {};
  });
  t.after(async () => {
    bridge.stop();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: settingsRoute } = await import("../src/routes/settings.js");
  const { ensureDataTree } = await import("../src/storage.js");
  const { setPushPresence } = await import("../src/push.js");
  await ensureDataTree(dir);
  await setPushPresence(true);
  setCodexBridgeForTests(bridge);
  await app.register(chatRoute);
  await app.register(settingsRoute);

  const putSettings = (payload) => app.inject({ method: "PUT", url: "/api/settings", payload });
  const thinking = { mode: "innerVoice", effort: "high", innerVoiceAddress: "小鹿", innerVoiceNative: true };
  const configured = await app.inject({
    method: "POST", url: "/api/presets",
    payload: { name: "测试", url: "https://model.example/v1", apiKey: "test-key", model: "mock", thinking },
  });
  assert.equal(configured.statusCode, 200, configured.body);

  const events = [
    { reasoning_content: "原生摘要" }, { content: " 正文 \n<inner" },
    { content: "_voice> 彩蛋 </inner_voice>" }, { content: " " },
  ].map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response(events.join(""), { headers: { "content-type": "text/event-stream" } }));

  const chat = (genId, messages, streamFormat = "ndjson") => app.inject({
    method: "POST", url: "/api/chat", payload: { genId, messages, streamFormat },
  });
  const input = { role: "user", text: "写张小纸条" };
  const paper = (response) => response.body.trim().split("\n").map(JSON.parse);
  const reply = await chat("voice_api_1", [input]);
  assert.equal(reply.statusCode, 200, reply.body);
  assert.deepEqual(paper(reply).find((event) => event.type === "inner_voice"),
    { type: "inner_voice", text: "彩蛋" });
  assert.ok(paper(reply).some((event) => event.type === "reasoning" && event.text === "原生摘要"));
  assert.doesNotMatch(reply.body, /<inner/);
  const apiSnapshot = (await app.inject("/api/chat/generations/voice_api_1")).json();
  assert.equal(apiSnapshot.innerVoice, "彩蛋");
  assert.equal(apiSnapshot.text, "正文");
  const history = (await app.inject("/api/chat/history")).json().messages;
  const previous = history.at(-1);
  assert.equal(previous.innerVoice, "彩蛋");
  assert.equal(previous.text, "正文");
  const legacy = await chat("voice_api_2", [previous, input], "plain");
  assert.equal(legacy.body.trim(), "正文");
  const modelInput = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
  assert.equal(modelInput.reasoning_effort, "high");
  assert.match(modelInput.messages[0].content, /## 心声\n.*给小鹿/);
  assert.ok(modelInput.messages[0].content.endsWith("</inner_voice>"));
  assert.deepEqual(modelInput.messages[1], { role: "assistant", content: "正文" });

  const codex = await putSettings({
    apiMode: "codex",
    codex: { showThinking: true, thinking: { mode: "innerVoice", innerVoicePrompt: "写给{{她}}的小纸条", innerVoiceAddress: "小鹿" } },
  });
  assert.equal(codex.statusCode, 200, codex.body);
  for (const [id, prior] of [["voice_codex_1", previous], ["voice_codex_2", { role: "echo", text: "回复1：写张小纸条", innerVoice: "今天很想你。" }]]) {
    const response = await chat(id, [prior, input]);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(paper(response).find((event) => event.type === "inner_voice"), { type: "inner_voice", text: "今天很想你。" });
    assert.ok(paper(response).some((event) => event.type === "reasoning" && event.text === "Thinking about it"));
    assert.ok(paper(response).filter((event) => event.type === "content").every((event) => !event.text.includes("今天很想你")));
  }
  const calls = rpc.mock.calls.map(({ arguments: [method, params] }) => ({ method, params }));
  assert.equal(calls.filter(({ method }) => method === "thread/unsubscribe").length, 2);
  const threads = calls.filter(({ method }) => method === "thread/start");
  assert.equal(threads.length, 2);
  for (const { params } of threads) {
    assert.equal(params.ephemeral, true);
    assert.ok(params.developerInstructions.endsWith("写给小鹿的小纸条"));
  }
  const injected = calls.filter(({ method }) => method === "thread/inject_items").map(({ params }) => params.items);
  assert.deepEqual(injected.flat().map((item) => [item.role, item.content[0].text]), [
    ["assistant", "正文"], ["assistant", "回复1：写张小纸条"],
  ]);
});
