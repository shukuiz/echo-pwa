import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("旧版共看原话不会进入窗影草稿、主动消息和邮局写信提示词", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-cowatch-filter-"));
  const oldDir = process.env.ECHO_DATA_DIR;
  process.env.ECHO_DATA_DIR = dir;
  t.after(async () => {
    if (oldDir === undefined) delete process.env.ECHO_DATA_DIR;
    else process.env.ECHO_DATA_DIR = oldDir;
    await rm(dir, { recursive: true, force: true });
  });

  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { mutateChat } = await import("../src/chat-store.js");
  const { draftShadow } = await import("../src/windows.js");
  const { saveProactiveSettings, wake } = await import("../src/proactive.js");
  const { generateLetter } = await import("../src/mail/generate.js");
  await ensureDataTree(dir);

  const cfg = {
    apiMode: "custom",
    provider: "custom",
    proxyUrl: "https://mock-llm.example/v1",
    apiKey: "mock-key",
    model: "mock-model",
    presets: [{ id: "p1", name: "Mock", url: "https://mock-llm.example/v1", model: "mock-model", apiKey: "mock-key" }],
    activePresetId: "p1",
    charName: "测试角色",
  };
  await writeJSON(paths.config(dir), cfg);

  const legacyOnly = [
    { id: "cowatch-1001", role: "echo", text: "旧共看台词一", at: 100 },
    { id: "u-cw", role: "user", source: "共看", text: "旧共看台词二", at: 101 },
    { id: "e-cw", role: "echo", note: "共看", text: "旧共看台词三", at: 102 },
  ];
  const mixed = [
    ...legacyOnly,
    { id: "u-daily", role: "user", text: "今天散步见到一只橘猫", at: 200 },
    { id: "e-daily", role: "echo", text: "橘猫有没有过来蹭你", at: 201 },
  ];
  await mutateChat(chat => { chat.messages.push(...mixed); });

  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : {};
    requests.push({ url: String(url), body });
    const joined = JSON.stringify(body);
    if (joined.includes("写这一窗")) {
      return Response.json({
        choices: [{ message: { content: '{"title":"橘猫","user_view":"遇见橘猫","self_view":"很开心","recent_events":"聊了橘猫"}' } }],
      });
    }
    if (joined.includes("<subject>") || joined.includes("写信")) {
      return Response.json({
        choices: [{ message: { content: "<subject>秋日散步</subject><body>小雨：\n\n想到你今天遇到的橘猫，心情也轻快起来。\n\n测试角色</body><ps>晚上早点歇着。</ps>" } }],
      });
    }
    return Response.json({
      choices: [{ message: { content: '{"thought":"想起橘猫","summary":"问候","send":false,"message":""}' } }],
    });
  });

  // 1) 窗影草稿：只有旧共看原话时视为没聊过；混合时剔除旧共看原话。
  await assert.rejects(() => draftShadow(cfg, { id: "w1", sereinWindowId: "main" }, legacyOnly), /还没有聊过/);
  await draftShadow(cfg, { id: "w1", sereinWindowId: "main" }, mixed);
  const shadowPayload = JSON.stringify(requests.at(-1).body);
  assert.ok(shadowPayload.includes("橘猫"));
  assert.doesNotMatch(shadowPayload, /旧共看台词/);

  // 2) 主动消息：决定模型上下文不包含旧共看原话。
  await saveProactiveSettings({
    enabled: true, deciderMode: "custom", writer: "decider",
    deciderCustom: { url: "https://mock-llm.example/v1", model: "mock-model", apiKey: "mock-key" },
    quietStart: "00:00", quietEnd: "00:00", minGapMin: 0, maxUnanswered: 5,
  });
  await wake(true);
  const proactivePayload = JSON.stringify(requests.at(-1).body);
  assert.ok(proactivePayload.includes("橘猫"));
  assert.doesNotMatch(proactivePayload, /旧共看台词/);

  // 3) 邮局写信：近期对话摘要与角色原句不包含旧共看原话。
  await generateLetter(
    { prompt: "摘要：\n{近期对话摘要，每条不超过30字，最多10条}\n原句：\n{近期3–5条角色聊天原句}\n<subject><body><ps>" },
    { reason: "self", note: "", letter_request: "", length: "short" },
    [],
    Date.UTC(2026, 11, 10, 4),
  );
  const mailPayload = JSON.stringify(requests.at(-1).body);
  assert.ok(mailPayload.includes("橘猫"));
  assert.doesNotMatch(mailPayload, /旧共看台词/);
});

test("Codex 换窗建立新常驻线程后重置 threadCowatch，下轮补带最近共看行", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-codex-cowatch-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { ensureDataTree } = await import("../src/storage.js");
  const { CodexBridge } = await import("../src/codex.js");
  await ensureDataTree(dir);

  const bridge = new CodexBridge({ dataDir: dir });
  const rpc = [];
  bridge.ensure = async () => {};
  bridge.agentsHash = async () => "hash-1";
  bridge.call = async (method, params) => {
    rpc.push({ method, params });
    if (method === "thread/start") return { thread: { id: "thread-new" } };
    if (method === "thread/resume") return { thread: { id: params.threadId } };
    return {};
  };

  // 模拟换窗前旧线程已经带过同一行最近共看。
  bridge.threadId = "thread-old";
  bridge.threadLoaded = true;
  bridge.threadCowatch = "最近一起看过：《山海》第1集，12 月 10 日";

  await bridge.startContinuityThread({}, [], { albumEnabled: false, allowPat: false });
  assert.equal(bridge.threadId, "thread-new");
  assert.equal(bridge.threadCowatch, "");

  // 换窗后下一轮仍带同一行最近共看，必须触发 thread/resume 更新 developerInstructions。
  await bridge.ensureThread({}, false, false, "最近一起看过：《山海》第1集，12 月 10 日");
  const resume = rpc.find(item => item.method === "thread/resume");
  assert.ok(resume, "新常驻线程应通过 thread/resume 补带最近共看行");
  assert.equal(resume.params.threadId, "thread-new");
  assert.match(resume.params.developerInstructions, /最近一起看过：《山海》第1集，12 月 10 日/);
});
