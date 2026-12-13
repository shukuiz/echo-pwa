import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Fastify from "fastify";

const dir = await mkdtemp(join(tmpdir(), "echo-offline-"));
process.env.ECHO_DATA_DIR = dir;
process.env.ECHO_OFFLINE_PRESET ||= new URL("../data/offline/preset-moumao.txt", import.meta.url).pathname;
process.env.ECHO_SEREIN_TOKEN = "test-serein";
process.env.ECHO_SEREIN_API_BASE = "https://test.invalid/v1";
delete process.env.ECHO_SEREIN_DATABASE;
delete process.env.ECHO_SEREIN_TOKEN_FILE;
delete process.env.ECHO_CODEX_SEREIN_TOKEN_FILE;
const { buildOfflinePrompt, presetText, summaryPrompt, opening } = await import("../src/offline/prompt.js");
const { regexText } = await import("../src/offline/tavern.js");
const { default: offlineRoute } = await import("../src/routes/offline.js");
const { paths, ensureDataTree, writeJSON } = await import("../src/storage.js");
const { patchActiveWindow } = await import("../src/windows-store.js");
const { installAuth } = await import("../src/auth.js");
test.after(() => rm(dir, { recursive: true, force: true }));

const names = { char: "梨", user: "枣" };
const slots = { Greeting: "开场", OutputSetting: "格式", StyleSamples: "文风", PlotSetting: "事件",
  ItemSystem: "道具", AdversityHandling: "逆境", UserInfo: "{{USER}}的身份" };
const slot = (system, key) => system.split("<" + key + ">\n")[1].split("\n</" + key + ">")[0];

test("某猫预设字节不变，十个空槽逐一填充，OOC 和舞台规则单独插入", () => {
  assert.equal(createHash("sha256").update(presetText).digest("hex"), "7dddbeefa9a08c8f33abcfc6d18e74873f593f481d631f8e8b2f48c02c26604c");
  const [system, user] = buildOfflinePrompt({ names, character: "{{char}}的卡 $&", settings: { slots },
    fragments: ["记忆甲", "记忆乙"], userText: "好啊（去雪庭）($慢些) $要花" });
  const fields = { ...slots, CharaPrompt: "梨的卡 $&", UserInfo: "枣的身份", RecalledFragments: "记忆甲\n\n记忆乙",
    RecentHistory: "【线上聊天】\n【本场线下】" };
  let restored = system.content;
  for (const [key, value] of Object.entries(fields)) {
    assert.equal(slot(system.content, key), value);
    restored = restored.replace("<" + key + ">\n" + value + "\n", "<" + key + ">\n\n");
  }
  assert.match(system.content, /OOC诉求\*\*（如有）：\n（去雪庭）\n\(\$慢些\)\n\$要花/);
  assert.equal(restored.replace("\n（去雪庭）\n($慢些)\n$要花", "").split("\n【舞台规则】")[0], presetText);
  assert.ok(system.content.includes('<scene room="dome|bed|snow|wt" light="day|dusk|night" cam="" act=""/>'));
  assert.match(system.content, /不跳出角色，不催睡/);
  assert.equal(user.content, "好啊（去雪庭）($慢些) $要花");
  assert.equal(slot(buildOfflinePrompt({ names })[0].content, "Greeting"), "");
});

test("只取最近 30 条线上正文，标明来源，接全部本场已选段落", () => {
  const online = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "echo" : "user", text: "消息" + i }));
  online.push({ role: "echo", room: "music", text: "音乐" }, { role: "echo", status: "streaming", text: "半句" });
  const history = Array.from({ length: 34 }, (_, i) => ({ role: "char", text: "线下" + i }));
  const text = slot(buildOfflinePrompt({ names, online, history })[0].content, "RecentHistory");
  assert.equal(text.match(/消息/g).length, 30);
  assert.equal(text.match(/梨：线下/g).length, 34);
  assert.ok(text.startsWith("【线上聊天】\n枣：消息10"));
  assert.ok(text.includes("梨：消息39\n【本场线下】\n梨：线下0"));
  assert.ok(text.endsWith("梨：线下33"));
});

test("酒馆世界书、作者注间隔和深度、正则显示和生成各自生效", () => {
  const settings = { world: { entries: [
    { key: ["雪"], keysecondary: ["光"], selective: true, selectiveLogic: 0, content: "{{char}}的花房", position: 0 },
    { key: ["旧"], content: "扫描之外" }, { constant: true, disable: true, content: "禁用条目" },
    { key: ["/SNOW/i"], position: 4, depth: 1, content: "插在末尾" },
  ] }, note: { note_prompt: "{{user}}的作者注", note_interval: 2, note_position: 1, note_depth: 2 },
  regex: { placement: [1], promptOnly: true, findRegex: "/(雪)/g", replaceString: "$1光" } };
  const history = [{ role: "user", text: "旧" }, { role: "char", text: "灯" }];
  const [system, user] = buildOfflinePrompt({ names, settings, userText: "雪snow", history });
  assert.equal(user.content, "雪光snow");
  assert.match(system.content, /梨的花房/);
  assert.doesNotMatch(system.content, /扫描之外|禁用条目/);
  assert.match(slot(system.content, "RecentHistory"), /枣：旧\n【系统】枣的作者注\n梨：灯\n【系统】插在末尾/);
  assert.ok(!buildOfflinePrompt({ names, settings, userText: "雪" })[0].content.includes("枣的作者注"));
  const regex = { markdownOnly: true, findRegex: "/(?<word>月亮)/g", placement: [2], replaceString: "{{match}}-$<word>-{{char}}", trimStrings: ["亮"] };
  assert.equal(regexText("月亮", regex, 2, names, { isMarkdown: true }), "月-月-梨");
  assert.equal(regexText("月亮", regex, 2, names, { isPrompt: true }), "月亮");
});

test("小结 v2 写入双方姓名、当地时刻和房间，只带最近十篇", () => {
  const prompt = summaryPrompt(names, [{ role: "user", text: "说好了", scene: opening, at: 0 }],
    Array.from({ length: 11 }, (_, i) => "小结#" + i));
  assert.match(prompt, /第三人称，直接写 梨 和 枣/);
  assert.match(prompt, /\d\d:\d\d 烛夜卧室 枣：说好了/);
  assert.doesNotMatch(prompt, /小结#0|{{/);
  assert.equal(prompt.match(/小结#/g).length, 10);
});

test("全部线下接口沿用登录校验", async t => {
  const app = Fastify();
  t.after(() => app.close());
  const origin = "https://echo.invalid";
  installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: "x".repeat(21) });
  await app.register(offlineRoute);
  for (const [method, path] of [["GET", "session"], ["PUT", "session"], ["POST", "turn"], ["POST", "end"], ["GET", "models"], ["PUT", "models"]]) {
    assert.equal((await app.inject({ method, url: "/api/offline/" + path, headers: { origin } })).statusCode, 401);
  }
});

test("路由串联聊天角色、主动召回、分片、版本回切、续写改写和封存重试", async t => {
  await ensureDataTree(dir);
  await writeJSON(paths.config(dir), { charName: "梨", apiMode: "custom", activePresetId: "c", model: "test-chat",
    presets: [{ id: "c", name: "Serein", url: process.env.ECHO_SEREIN_API_BASE, apiKey: "secret-main" }] });
  await writeJSON(paths.chat(dir), { messages: [{ role: "echo", text: "线上约定" }] });
  await writeJSON(paths.filesIndex(dir), [{ kind: "worldbook", id: "book", stored: "card" }]);
  await writeJSON(join(paths.files(dir), "card"), { title: "角色", format: "角色卡 JSON", entries: [{ content: "角色卡描述" }] });
  await patchActiveWindow({ worldbooks: ["book"] });
  const app = Fastify();
  await app.register(offlineRoute);
  t.after(() => app.close());
  const call = (method, name, payload) => app.inject({ method, url: "/api/offline/" + name, payload });
  const get = async () => (await call("GET", "session")).json();
  const [initial, concurrent] = await Promise.all([get(), get()]);
  assert.equal(initial.sessionId, concurrent.sessionId);
  const { sessionId } = initial;
  const models = await call("PUT", "models", { secondary: { baseUrl: "https://aux.invalid/v1", apiKey: "secret-aux", model: "aux" } });
  assert.equal(models.json().main.model, "test-chat");
  assert.equal((await stat(join(dir, "offline/models.json"))).mode & 0o777, 0o600);
  assert.doesNotMatch(models.body + (await call("GET", "models")).body, /secret/);
  assert.equal((await call("PUT", "models", { main: { baseUrl: "https://other.invalid", model: "m" } })).statusCode, 400);
  const requests = [], queries = [], summaries = [], writes = [];
  let broken = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : {};
    if (url.endsWith("/v1/recall")) {
      queries.push(body.query);
      return Response.json({ cards: [{ title: "昨天", text: "记得这朵花" }] });
    }
    if (url.includes("/api/buckets/light")) return Response.json({ buckets: [{ id: "stored", scene_cues: ["echo-offline:" + sessionId] }] });
    if (url.endsWith("/v1/tools/call")) {
      writes.push(body);
      throw Error("receipt lost");
    }
    if (!body.stream) {
      summaries.push(body);
      return Response.json({ choices: [{ message: { content: "09:30 雪庭：梨和枣约定再来。【约定】" } }] });
    }
    requests.push(body);
    const chunks = ["<think>秘密</think>段落", String(requests.length), "\n<sc", 'ene room="snow" light="dusk" cam="near" act="2"/>'];
    const sse = chunks.map(content => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n").join("");
    return new Response(sse + (broken ? "" : "data: [DONE]\n\n"), { headers: { "Content-Type": "text/event-stream" } });
  });
  const run = async (mode, userText, settings) => {
    const response = await call("POST", "turn", { mode, userText, settings, sessionId });
    assert.match(response.headers["content-type"], /ndjson/);
    assert.doesNotMatch(response.body, /秘密|<sc|secret/);
    return response.body.trim().split("\n").map(JSON.parse);
  };
  const frames = await run("new", "去看花");
  assert.equal(frames.at(-1).type, "offline_session");
  assert.equal(frames.filter(f => f.type === "content").map(f => f.text).join(""), "段落1");
  assert.deepEqual(queries, ["去看花"]);
  assert.equal(requests[0].serein.memory, false);
  const system = requests[0].messages[0].content;
  assert.match(slot(system, "CharaPrompt"), /角色卡描述/);
  assert.match(slot(system, "RecalledFragments"), /记得这朵花/);
  assert.match(slot(system, "RecentHistory"), /线上约定/);
  assert.equal((await get()).scene.room, "snow");
  await run("reroll", "", { stage: { auto: false } });
  assert.equal((await get()).turns[0].versions.length, 2);
  assert.equal((await get()).scene.room, "bed");
  assert.equal((await call("PUT", "session", { sessionId, version: 0, draft: "待发送" })).json().scene.room, "snow");
  assert.equal((await get()).draft, "待发送");
  assert.equal((await call("PUT", "session", { sessionId, revision: 0, version: 1 })).statusCode, 409);
  await run("continue");
  assert.match(requests.at(-1).messages[0].content, /段落1/);
  assert.doesNotMatch(requests.at(-1).messages[0].content, /段落2/);
  assert.equal(queries.at(-1), "段落1");
  await run("edit", "换一朵");
  assert.equal((await get()).turns.length, 1);
  assert.doesNotMatch(requests.at(-1).messages[0].content, /去看花|段落1/);
  broken = true;
  assert.equal((await run("new", "丢包")).at(-1).type, "error");
  assert.equal((await get()).turns.length, 1);
  assert.match((await call("POST", "end", { sessionId, preview: true })).json().summary, /约定/);
  assert.equal(summaries[0].model, "aux");
  assert.equal(writes.length, 0);
  delete process.env.ECHO_SEREIN_TOKEN;
  assert.equal((await call("POST", "end", { sessionId })).statusCode, 503);
  assert.equal((await get()).pending, false);
  process.env.ECHO_SEREIN_TOKEN = "test-serein";
  assert.equal((await call("POST", "end", { sessionId })).statusCode, 502);
  assert.equal((await get()).sessionId, sessionId);
  assert.equal((await call("POST", "end", { sessionId })).json().id, "stored");
  assert.equal((await call("POST", "end", { sessionId })).json().id, "stored");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, "write_scene");
  assert.equal(summaries.length, 1);
  assert.notEqual((await get()).sessionId, sessionId);
  assert.equal(JSON.parse(await readFile(paths.chat(dir))).messages.length, 1);
});

test("缺失场景标签时由副接口判断，合法标签和关闭自动换房时不额外请求", async t => {
  const { nextScene } = await import("../src/offline/models.js");
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    calls.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: { content: '<scene room="wt" light="day" cam="near" act="2"/>' } }] });
  });
  const chat = { proxyUrl: "https://aux.invalid/v1", provider: "custom", model: "aux", apiKey: "test" };
  const raw = '走进钟楼。\n<scene room="wt" light="day" cam="near" act="2"/>';
  assert.deepEqual(await nextScene(raw, opening, chat, "stage", false), { text: "走进钟楼。", scene: opening });
  assert.equal((await nextScene(raw, opening, chat, "stage", true)).scene.room, "wt");
  assert.equal((await nextScene("牵住手。", opening, chat, "stage", true)).scene.room, "bed");
  assert.equal(calls.length, 0);
  assert.equal((await nextScene("走进钟楼。", opening, chat, "stage", true)).scene.room, "wt");
  assert.equal(calls.length, 1);
});

test("Responses 接口只流出正文，跨分片思考和失败状态不进段落", async t => {
  const { streamStory } = await import("../src/offline/models.js");
  const cfg = { provider: "openai", model: "gpt-5", proxyUrl: "https://test.invalid/v1", apiKey: "test" };
  const events = ["<thi", "nk>省略</think>", "正文"].map(delta => ({ type: "response.output_text.delta", delta }));
  events.push({ type: "response.completed" });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.endsWith("/responses"));
    assert.equal(JSON.parse(options.body).store, false);
    return new Response(events.map(e => "data: " + JSON.stringify(e) + "\n\n").join(""));
  });
  let text = "";
  const run = () => streamStory(cfg, [], "sample", undefined, new AbortController().signal, delta => { text += delta; });
  await run();
  assert.equal(text, "正文");
  events[3].type = "response.incomplete";
  await assert.rejects(run, /截断/);
});
