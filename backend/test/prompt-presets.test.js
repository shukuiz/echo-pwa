import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, after } from "node:test";
import Fastify from "fastify";

const fingerprint = body => createHash("sha256").update(body).digest("hex");
// 用固定数据和模拟上游捕获的完整请求。0.39.2 更新了两个 API 请求中的逐句译文提示。
const baseline = {
  completions: "9888d1e21892543bf1637f552bda4f6db312a156bd363661566bbcb5b1411f48",
  responses: "94d01c524d443665b23f5796a1f86b21ff138342992a3f5d45e81fa73f130629",
  codex: "c9ce7f90bdfb314ed008fb67734cb07d258583ac7c2a985bb046d746d6bff721",
};

const dir = await mkdtemp(path.join(tmpdir(), "echo-preset-"));
after(() => rm(dir, { recursive: true, force: true }));

async function fixture(t) {
  await rm(dir, { recursive: true, force: true });
  process.env.ECHO_DATA_DIR = dir;
  const { paths, ensureDataTree, writeJSON, writeText } = await import("../src/storage.js");
  const { patchActiveWindow } = await import("../src/windows-store.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const app = Fastify();
  t.after(async () => { setCodexBridgeForTests(); await app.close(); });
  await ensureDataTree(dir);

  const settings = {
    mood: { engine: "off" }, apiMode: "custom", activePresetId: "mock",
    officialKeys: { openai: "test" }, officialModels: { openai: "gpt-5" },
    presets: [{ id: "mock", name: "本地测试", url: "https://model.test/v1", apiKey: "test", model: "test",
      thinking: { mode: "cot", cotPrompt: "测试的思考提示。" } }],
  };
  await writeJSON(paths.config(dir), settings);
  await writeText(paths.agents(dir), "测试说明书");
  await writeText(paths.aboutYou(dir), "关于她");
  await writeText(paths.aboutUs(dir), "你们的约定");
  await writeText(paths.today(dir), "今天的记事");
  await writeJSON(paths.store(dir), { memory: [
    { tab: "persona", text: "测试人设" }, { tab: "text", text: "测试文字记忆" },
    { tab: "summary", text: "测试今日总结" },
  ] });
  await writeJSON(paths.skills(dir), [{ id: "s1", name: "测试技能", prompt: "测试技能正文。", enabled: true }]);
  await writeJSON(paths.filesIndex(dir), [{ id: "wb", kind: "worldbook", stored: "world.json" }]);
  await writeJSON(path.join(paths.files(dir), "world.json"), { title: "测试世界书", entries: [
    { constant: true, content: "测试常驻条目" }, { keys: ["雨"], content: "测试触发条目" },
  ] });
  await patchActiveWindow(win => { win.worldbooks = ["wb"]; win.context = "测试上一窗续接"; });

  const sent = [];
  t.mock.method(global, "fetch", async (url, options) => {
    assert.match(String(url), /^(https:\/\/model.test|https:\/\/api.openai.com)\//);
    sent.push(options.body);
    return new Response('data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: [DONE]\n\n');
  });
  const turns = [];
  setCodexBridgeForTests({
    busy: false,
    async runTurn({ handlers, shouldStop, ...input }) {
      turns.push(input);
      handlers.onContent("收到");
      return { status: "completed" };
    },
  });
  await app.register(chatRoute);
  const chat = async (connection, text = "今天下雨了", picture = false, url = "/api/chat") => {
    const result = await app.inject({ method: "POST", url, payload: {
      modelConnection: connection, model: connection === "official:openai" ? "gpt-5" : "test",
      streamFormat: "ndjson", skillIds: ["s1"], messages: [
        { role: "user", text: "前一条" }, { role: "assistant", text: "前一条回复" },
        { role: "user", text, ...(picture ? { images: ["data:image/png;base64,eA=="] } : {}) },
      ],
    } });
    assert.equal(result.statusCode, 200, result.body);
    return result;
  };
  return { dir, app, sent, turns, chat };
}

async function registerPresets(app) {
  const { default: route } = await import("../src/routes/prompt-presets.js");
  await app.register(route);
}

async function recordBaseline({ chat, sent, turns }) {
  await chat("custom:mock", undefined, true);
  await chat("official:openai", undefined, true);
  await chat("codex", undefined, true);
  return {
    completions: fingerprint(sent.at(-2)), responses: fingerprint(sent.at(-1)), codex: fingerprint(JSON.stringify(turns.at(-1))),
  };
}

test("未启用及内置全开的空预设：两个 API 协议和 Codex 首轮请求逐字节保持基点", async t => {
  const local = await fixture(t);
  await registerPresets(local.app);
  assert.deepEqual(await recordBaseline(local), baseline);
  const state = (await local.app.inject("/api/prompt-presets")).json();
  assert.equal(state.selectedId, null);
  const empty = { id: "empty", name: "空预设", entries: state.catalog.map(({ id, section }) => ({ id, section, enabled: true })).reverse(), connections: [] };
  const saved = await local.app.inject({ method: "PUT", url: "/api/prompt-presets", payload: { ...state, selectedId: empty.id, presets: [...state.presets, empty] } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(await recordBaseline(local), baseline);
});

test("固定区两轮逐字节相同，末尾条目在最新输入前且从未写进聊天历史", async t => {
  const { app, sent, turns, chat } = await fixture(t);
  await registerPresets(app);
  const state = (await app.inject("/api/prompt-presets")).json();
  const builtin = state.catalog.map(({ id, section }) => ({ id, section, enabled: id !== "cot" }));
  const opening = { id: "fixed", name: "自定义开头", section: "opening", enabled: true, role: "system", content: "固定测试内容。" };
  const tail = { id: "tail-user", name: "自定义末尾", section: "tail", enabled: true, role: "assistant", content: "本轮临时内容。{{date}}" };
  const entries = [builtin[0], opening, tail, ...builtin.slice(1)];
  const selected = { id: "checked", name: "自定义预设", connections: [], entries };
  const saved = await app.inject({ method: "PUT", url: "/api/prompt-presets", payload: { ...state, selectedId: selected.id, presets: [selected] } });
  assert.equal(saved.statusCode, 200, saved.body);

  await chat("custom:mock", "这轮下雨");
  await chat("custom:mock", "第二轮没提关键词");
  const [first, second] = sent.map(text => JSON.parse(text).messages);
  assert.equal(JSON.stringify(first[0]), JSON.stringify(second[0]));
  assert.match(first[0].content, /测试说明书[\s\S]*固定测试内容[\s\S]*测试人设[\s\S]*今天的记事[\s\S]*测试常驻条目/);
  assert.doesNotMatch(first[0].content, /测试的思考提示|测试触发条目|【现在】/);
  assert.match(first.find(item => item.role === "assistant" && item.content.startsWith("本轮临时内容")).content, /\d{4}-\d{2}-\d{2}/);
  assert.match(first.at(-1).content, /^这轮下雨$/);
  assert.match(first.at(-2).content, /^【现在】/);
  assert.ok(first.some(item => item.content.includes("测试触发条目")));
  assert.ok(!second.some(item => item.content.includes("测试触发条目")));

  const preview = (await chat("custom:mock", "这轮下雨", false, "/api/prompt-presets/preview")).json();
  assert.equal(preview.sections.opening.find(item => item.id === "manual").content, "【说明书 · 你是谁 / 怎么说话】\n测试说明书");
  assert.equal(preview.sections.opening.find(item => item.id === "cot").enabled, false);
  assert.equal(preview.sections.tail.find(item => item.id === "tail-user").name, "自定义末尾");
  assert.equal(preview.messages[0].content, first[0].content);
  assert.deepEqual(preview.sources[0].slice(0, 3), ["manual", "fixed", "persona"]);
  assert.deepEqual(preview.sources.at(-2), ["now"]);
  assert.equal(sent.length, 2);

  await chat("codex", "她最新说的话");
  const codex = turns.at(-1);
  assert.match(codex.paper.presetOpening, /固定测试内容。/);
  assert.match(codex.text, /本轮临时内容[\s\S]*她最新说的话$/);
  assert.doesNotMatch(JSON.stringify(codex.paper.items), /本轮临时内容/);
  const history = (await app.inject("/api/chat/history")).json();
  assert.doesNotMatch(JSON.stringify(history.messages.map(item => item.text)), /本轮临时内容|【现在】/);
});

test("预设导入导出往返、唯一接口优先级及并发保存", async t => {
  const { dir, app } = await fixture(t);
  await registerPresets(app);
  const { choosePromptPreset, createPromptPresetStore } = await import("../src/prompt-presets.js");
  const state = (await app.inject("/api/prompt-presets")).json();
  const starter = state.presets[0];
  const firstExport = (await app.inject(`/api/prompt-presets/${starter.id}/export`)).json();
  const bad = await app.inject({ method: "POST", url: "/api/prompt-presets/import", payload: { revision: state.revision, text: '{"prompt_order":[]}' } });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().message, /酒馆/);
  const imported = await app.inject({ method: "POST", url: "/api/prompt-presets/import", payload: { revision: state.revision, text: JSON.stringify(firstExport) } });
  assert.equal(imported.statusCode, 200, imported.body);
  const second = imported.json().presets.at(-1);
  assert.equal(second.name, starter.name + " (2)");
  const secondExport = (await app.inject(`/api/prompt-presets/${second.id}/export`)).json();
  assert.deepEqual(secondExport, { ...firstExport, name: second.name });

  const store = createPromptPresetStore(dir);
  const next = { ...imported.json(), selectedId: starter.id, presets: [starter, { ...second, connections: ["custom:mock", "codex"] }] };
  const races = await Promise.allSettled([store.save(next), store.save(next)]);
  assert.equal(races[1].reason.statusCode, 409);
  const saved = await store.get();
  assert.equal(choosePromptPreset(saved, "custom:mock").id, second.id);
  assert.equal(choosePromptPreset(saved, "codex").id, second.id);
  assert.equal(choosePromptPreset(saved, "official:openai").id, starter.id);
  await assert.rejects(store.save({ ...saved, presets: [{ ...starter, connections: ["custom:mock"] }, saved.presets[1]] }), /同一个接口/);
});

test("常驻世界书先占额度，命中变化不影响开头", async () => {
  const { packPresetWorldbooks } = await import("../src/worldbooks.js");
  const entries = [
    { id: "a", title: "触发", entries: [{ enabled: true, keys: ["下雨"], content: "雨".repeat(500) }] },
    { id: "b", title: "常驻", entries: [{ enabled: true, keys: [], content: "常驻测试。" }] },
  ];
  const pack = text => packPresetWorldbooks(entries, ["a", "b"], text, { limit: 100 });
  assert.equal(pack("下雨").constant, pack("晴天").constant);
  assert.match(pack("下雨").constant, /常驻测试/);
  assert.equal(pack("下雨").details[0].status, "over_limit");
});

test("Codex 用临时线程接收固定区，续接只注入原始聊天，失败时释放线程", async t => {
  const { dir } = await fixture(t);
  const { CodexBridge, codexHistoryItems } = await import("../src/codex.js");
  const bridge = new CodexBridge({ dataDir: dir });
  t.mock.method(bridge, "ensure", async () => {});
  const calls = [];
  let fail = false;
  t.mock.method(bridge, "call", async (method, params) => {
    calls.push({ method, params });
    if (method === "thread/start") return { thread: { id: "temporary-test" } };
    if (method === "thread/inject_items" && fail) throw new Error("注入失败");
  });
  const items = codexHistoryItems([{ role: "user", text: "以前的消息" }]);
  const opts = { ephemeral: true, presetOpening: "固定区说明", systemAppend: "" };
  assert.deepEqual(await bridge.startContinuityThread(undefined, items, opts), { threadId: "temporary-test", injected: 1 });
  assert.equal(calls[0].params.ephemeral, true);
  assert.equal(calls[0].params.config.project_doc_max_bytes, 0);
  assert.match(calls[0].params.developerInstructions, /固定区说明$/);
  assert.equal(calls[1].params.items[0].content[0].text, "以前的消息");
  assert.equal((await bridge.loadState()).threadId, undefined);

  fail = true;
  await assert.rejects(bridge.startContinuityThread(undefined, items, opts), /注入失败/);
  assert.deepEqual(calls.at(-1), { method: "thread/unsubscribe", params: { threadId: "temporary-test" } });
});
