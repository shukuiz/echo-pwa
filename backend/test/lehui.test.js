import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";

const dir = await mkdtemp(path.join(tmpdir(), "echo-lehui-test-"));
process.env.ECHO_DATA_DIR = dir;
const { installAuth } = await import("../src/auth.js");
const { parseSongShare, createLehui } = await import("../src/lehui.js");
const { cleanImagePrompt, imageSystemPrompt, imageStyles, parseImagePlan } = await import("../src/lehui-prompt.js");
const { applySettingsPatch, createPreset } = await import("../src/config.js");
const { ensureDataTree } = await import("../src/storage.js");
const { default: chatRoute } = await import("../src/routes/chat.js");
const { default: lehuiRoute } = await import("../src/routes/lehui.js");

test.after(() => rm(dir, { recursive: true, force: true }));

const origin = "https://echo.example.com";
const password = "test-only-echo-password";
const draft = { name: "午夜小站", intro: "还有一站。", description: "有雨的电车", song: { id: 42, name: "末班车", artists: "萧煌奇" } };
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+tmFcAAAAASUVORK5CYII=", "base64");
const prompt = [
  "第一行：梦幻童话粉彩像素画，画面里没有任何人",
  "场景：花丛旁有一座车站，远处能看到小镇",
  "时间和光：雨停后的午夜，灯光洒在铁轨上",
  "色调：粉蓝、浅黄、粉绿，阴影是淡紫色",
  "视角：略高的远景，像站在小山坡上看过去，层次分明",
  "质感：pixel art，清晰硬边，方形像素网格",
  "构图：竖版 2:3，最上方留少量天空",
  "不要：人物、文字、水印",
].join("\n");
const plan = [
  { name: "路灯", beat: "一起看看灯罩里的飞蛾。", position: "左中" },
  { name: "邮筒", beat: "给下次约会寄一封信。", position: "右上" },
  { name: "小猫", beat: "给蜷起来的小猫腾出位置。", position: "中" },
];
const planned = (text = prompt, spots = plan) => text + "\n<image-spots>" + JSON.stringify(spots) + "</image-spots>";
const drawingPrompt = prompt.replace("远处能看到小镇", "远处能看到小镇。剧情点必须清晰可见并避开顶部四分之一：左中有路灯，右上有邮筒，中有小猫。");
const unrecognized = async () => { throw new Error("vision unavailable"); };
const imagesUrl = "/api/lehui/images";
const imageSettingsUrl = "/api/settings/lehui-images";

async function client(t, service, { chat = false } = {}) {
  const app = Fastify();
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(lehuiRoute, { secured, service });
  if (chat) await app.register(chatRoute, { secured, lehuiService: service });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { password }, headers: { origin } });
  const cookie = login.headers["set-cookie"].split(";")[0];
  t.after(() => app.close());
  return {
    app, call: (method, url, payload) => app.inject({ method, url, payload, headers: { cookie, origin } }),
  };
}

async function waitForImage(call, id, status) {
  for (let tries = 0; tries < 100; tries++) {
    const response = await call("GET", "/api/lehui/image-jobs/" + id);
    assert.equal(response.statusCode, 200, response.body);
    const job = response.json();
    if (job.status === status || ["done", "failed"].includes(job.status)) return job;
    await delay(5);
  }
  assert.fail("画图任务未进入 " + status);
}

test("网易云分享文字、网页地址、hash 地址和 163cn.tv 短链", async () => {
  assert.deepEqual(parseSongShare("分享歌曲《末班车》：https://music.163.com/song?id=42&userid=71（来自网易云音乐）"), { id: 42 });
  assert.deepEqual(parseSongShare("https://music.163.com/#/song?id=42"), { id: 42 });
  assert.deepEqual(parseSongShare("分享 song?id=42"), { id: 42 });
  assert.deepEqual(parseSongShare("分享 163cn.tv/abcDEF_1。"), { short: "https://163cn.tv/abcDEF_1" });
  for (const value of [
    "https://bad.example/song?id=42", "https://music.163.com.bad.example/song?id=42",
    "https://music.163.com/playlist?id=42", "https://music.163.com/song?id=0",
    "https://music.163.com/song?id=9999999999999999", "https://163cn.tv@bad.example/code",
  ]) assert.equal(parseSongShare(value), null);

  const visited = [];
  const service = createLehui({
    dir, request: async (url, opts) => {
      visited.push(url.href);
      assert.equal(opts.publicOnly, true);
      return { status: 302, location: "https://music.163.com/m/song?id=42" };
    },
    musicService: { detail: async id => ({ ...draft.song, id }) },
  });
  assert.deepEqual(await service.song("https://163cn.tv/abc"), draft.song);
  assert.deepEqual(visited, ["https://163cn.tv/abc"]);
});

test("生图需要登录，Key 只在后端保存和发给生图服务", async t => {
  const secret = "test-image-secret-that-must-not-return";
  const filename = path.join(dir, "lehui", "image-settings.json");
  let fail = false;
  const service = createLehui({ dir, writePrompt: async () => planned(), seeImage: unrecognized, request: async (url, options) => {
    assert.equal(url.href, "https://api.siliconflow.cn/v1/images/generations");
    assert.equal(options.headers.Authorization, "Bearer " + secret);
    const body = JSON.parse(options.body);
    assert.equal(body.model, "Kwai-Kolors/Kolors");
    assert.equal(body.image_size, "1024x1024");
    assert.equal(body.prompt, drawingPrompt);
    assert.doesNotMatch(options.body, new RegExp(secret));
    if (fail) throw new Error(secret);
    return { status: 200, buffer: Buffer.from(JSON.stringify({ data: [{ b64_json: image.toString("base64") }] })) };
  } });
  const { app, call } = await client(t, service);
  const url = "/api/settings/lehui-images";
  assert.equal((await app.inject({ url })).statusCode, 401);
  const defaults = (await call("GET", url)).json();
  assert.equal(defaults.channel, "codex");
  assert.equal(defaults.styles.length, 1);
  assert.equal(defaults.rules, imageStyles[0].rules);
  const saved = await call("PUT", url, { ...defaults, channel: "compatible", apiKey: secret, rules: "按{世界名}输出八行" });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().hasKey, true);
  assert.equal(saved.json().rules, "按{世界名}输出八行");
  assert.equal((await stat(filename)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(filename, "utf8")).apiKey, secret);
  for (const response of [saved, await call("GET", url)]) {
    assert.doesNotMatch(response.body, new RegExp(secret));
    assert.equal("apiKey" in response.json(), false);
  }
  const generated = await call("POST", "/api/lehui/images", draft);
  assert.equal(generated.statusCode, 202);
  const result = await waitForImage(call, generated.json().id, "done");
  assert.equal(result.status, "done");
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  assert.equal((await app.inject({ url: result.url })).statusCode, 401);
  assert.equal((await app.inject({ url: result.url + "/prompt" })).statusCode, 401);
  assert.equal((await app.inject({ url: "/api/lehui/image-jobs/" + result.id })).statusCode, 401);
  const picture = await call("GET", result.url);
  assert.equal(picture.headers["content-type"], "image/png");
  assert.deepEqual(picture.rawPayload, image);
  assert.deepEqual((await call("GET", result.url + "/prompt")).json(), { prompt: drawingPrompt });
  fail = true;
  const error = await call("POST", "/api/lehui/images", draft);
  const failure = await waitForImage(call, error.json().id, "failed");
  assert.equal(failure.status, "failed");
  assert.doesNotMatch(JSON.stringify(failure), new RegExp(secret));
  const changed = await call("PUT", url, { ...defaults, channel: "compatible", baseUrl: "https://images.example/v1" });
  assert.equal(changed.json().hasKey, false);
});

test("写词规则替换五个占位符并限制工坊对话，清洗后的八行保留原文", () => {
  const recent = [
    { role: "user", text: "不要带这条旧消息" },
    ...Array.from({ length: 7 }, (_, i) => ({ role: "echo", text: "提议 " + i })),
    { role: "user", text: "种绣球花" + "花".repeat(500) + "被截掉" },
  ];
  const system = imageSystemPrompt(imageStyles[0].rules, draft, recent, "新名字");
  assert.match(system, /末班车 - 萧煌奇[\s\S]*午夜小站[\s\S]*有雨的电车[\s\S]*新名字：提议 6[\s\S]*她：种绣球花/);
  assert.doesNotMatch(system, /[{}]|旧消息|被截掉/);
  assert.equal(imageSystemPrompt("{世界名} {歌名}", { name: "{歌名}", song: draft.song }), "{歌名} 末班车");
  assert.equal(cleanImagePrompt("<think>思考</think>\n给你写好了：\n```text\n" + prompt + "\n```\n你觉得如何？"), prompt);
  assert.equal(cleanImagePrompt("生图提示词如下：\r\n" + prompt.replaceAll("\n", "\r\n") + "\r\n以上供参考。"), prompt);
  assert.equal(cleanImagePrompt("写好了：\n" + prompt.split("\n").slice(1).join("\n"), true), "");
  assert.equal(cleanImagePrompt("这次没有写全\n场景：车站"), "");
});

test("旧模板升级到像素规则，兼容接口的 Key 切回后仍可使用", async () => {
  const oldDir = await mkdtemp(path.join(dir, "old-"));
  const service = createLehui({ dir: oldDir });
  const folder = path.join(oldDir, "lehui");
  await mkdir(folder);
  await writeFile(path.join(folder, "image-settings.json"), JSON.stringify({
    baseUrl: "https://api.siliconflow.cn/v1", model: "legacy-model", size: "1024x1024",
    apiKey: "legacy-key", prompt: "{世界名} + {歌曲名}",
  }));
  const settings = await service.settings();
  assert.equal(settings.channel, "codex");
  assert.equal(settings.rules, imageStyles[0].rules);
  assert.equal(settings.model, "legacy-model");
  const compatible = await service.saveSettings({ ...settings, channel: "compatible" });
  assert.equal(compatible.hasKey, true);
  const codex = await service.saveSettings({ ...compatible, channel: "codex" });
  assert.equal(codex.channel, "codex");
  assert.equal((await service.saveSettings({ ...codex, channel: "compatible" })).hasKey, true);
});

test("工坊写词走当前聊天连接，换一张用已保存的上一份提示词，写词失败可重试", async t => {
  const isolated = await mkdtemp(path.join(dir, "writer-"));
  const preset = await createPreset({ name: "生图写词测试", url: "https://writer.example/v1", apiKey: "only-for-chat", model: "saved-model", activate: false });
  const modelConnection = "custom:" + preset.presets.find(item => item.name === "生图写词测试").id;
  const requests = [];
  const drawn = [];
  const service = createLehui({ dir: isolated, seeImage: unrecognized, draw: async value => { drawn.push(value); return image; } });
  const { call } = await client(t, service);
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://writer.example/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer only-for-chat");
    requests.push(JSON.parse(options.body));
    if (requests.length === 2) return new Response(null, { status: 503 });
    const answer = requests.length === 1 ? prompt : prompt.replace("花丛旁", "围栏旁");
    return Response.json({ choices: [{ message: { content: "写好了。\n```\n" + planned(answer) + "\n```" } }] });
  };
  const input = { ...draft, modelConnection, model: "window-model", recent: [{ role: "user", text: "窗边放一盆绣球" }] };
  const first = await call("POST", imagesUrl, input);
  const created = await waitForImage(call, first.json().id, "done");
  assert.equal(created.prompt, drawingPrompt);
  assert.equal(requests[0].model, "window-model");
  assert.equal(requests[0].messages[0].role, "system");
  assert.match(requests[0].messages[0].content, /她：窗边放一盆绣球/);

  const previousImageId = created.imageId;
  const second = await call("POST", imagesUrl, { ...input, previousImageId });
  const failure = await waitForImage(call, second.json().id, "failed");
  assert.match(failure.message, /没能写出提示词.*再试/);
  assert.deepEqual(drawn, [drawingPrompt]);
  assert.equal((await call("GET", created.url + "/prompt")).json().prompt, drawingPrompt);

  const retry = await call("POST", imagesUrl, { ...input, previousImageId });
  const revised = await waitForImage(call, retry.json().id, "done");
  assert.equal(revised.status, "done");
  assert.notEqual(revised.imageId, previousImageId);
  assert.match(requests[2].messages[1].content, /保留同一个地方，换一个角度或几个小细节/);
  assert.ok(requests[2].messages[1].content.endsWith(drawingPrompt));
  assert.deepEqual(drawn, [drawingPrompt, revised.prompt]);
});

test("本机 Codex 串行绘画，超时的任务结束后会继续队列", async t => {
  const isolated = await mkdtemp(path.join(dir, "queue-"));
  let attempts = 0;
  let expire;
  const service = createLehui({
    dir: isolated, writePrompt: async () => planned(), seeImage: unrecognized,
    draw: async () => {
      attempts++;
      if (attempts === 1) await new Promise((_, reject) => {
        expire = () => reject(Object.assign(new Error("process details"), { name: "TimeoutError" }));
      });
      return image;
    },
  });
  const { call } = await client(t, service);
  const first = (await call("POST", imagesUrl, draft)).json();
  assert.equal((await waitForImage(call, first.id, "drawing")).channel, "codex");
  const second = (await call("POST", imagesUrl, draft)).json();
  assert.equal((await waitForImage(call, second.id, "queued")).status, "queued");
  assert.equal(attempts, 1);
  expire();
  const failed = await waitForImage(call, first.id, "failed");
  assert.match(failed.message, /画图等得太久了.*重试/);
  assert.doesNotMatch(JSON.stringify(failed), /process details/);
  assert.equal((await waitForImage(call, second.id, "done")).status, "done");
  assert.equal(attempts, 2);
  assert.equal((await call("GET", imageSettingsUrl)).json().hasKey, false);
});

test("聊天走 Codex 时在独立的纯文本线程写词，写词超时不进入生图", async t => {
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const isolated = await mkdtemp(path.join(dir, "codex-writer-"));
  const turns = [];
  let drawings = 0;
  setCodexBridgeForTests({
    async runTurn(turn) {
      turns.push(turn);
      if (turns.length === 1) throw Object.assign(new Error("internal timeout"), { name: "TimeoutError" });
      turn.handlers.onContent(planned());
      return { status: "completed" };
    },
  });
  t.after(() => setCodexBridgeForTests(undefined));
  const service = createLehui({ dir: isolated, seeImage: unrecognized, draw: async () => { drawings++; return image; } });
  const { call } = await client(t, service);
  const input = { ...draft, modelConnection: "codex", model: "window-codex" };
  const first = (await call("POST", imagesUrl, input)).json();
  const failed = await waitForImage(call, first.id, "failed");
  assert.match(failed.message, /写提示词等得太久了.*重试/);
  assert.equal(drawings, 0);
  const second = (await call("POST", imagesUrl, input)).json();
  assert.equal((await waitForImage(call, second.id, "done")).prompt, drawingPrompt);
  assert.equal(drawings, 1);
  assert.deepEqual(turns[1].paper.items, []);
  assert.equal(turns[1].paper.textOnly, true);
  assert.equal(turns[1].cfg.model, "window-codex");
  assert.match(turns[1].paper.prompt, /午夜小站/);
});

test("约会沿用窗口选择的接口和实时流，剧情只写进对应唱片", async t => {
  await ensureDataTree(dir);
  const config = await createPreset({ name: "乐会测试", url: "https://reply.example/v1", apiKey: "test-chat-key", model: "saved-model", activate: false });
  await applySettingsPatch({ apiMode: "official", provider: "openai" });
  const service = createLehui({ dir });
  const { call } = await client(t, service, { chat: true });
  const world = (await call("POST", "/api/lehui/worlds", draft)).json();
  const before = (await call("GET", "/api/chat/history")).json();
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  const requests = [];
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://reply.example/v1/chat/completions");
    const req = JSON.parse(opts.body);
    requests.push(req);
    assert.equal(opts.headers.Authorization, "Bearer test-chat-key");
    const frame = value => "data: " + JSON.stringify({ choices: [{ delta: { content: value } }] }) + "\n\n";
    return new Response(frame("他望向窗外。\n") + frame("「再坐一站吧。」") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  const send = (text, mode = "date") => call("POST", "/api/lehui/reply", {
    modelConnection: "custom:" + config.presets.find(row => row.name === "乐会测试").id,
    model: "window-model", lehui: { mode, worldId: world.id, text, hotspot: "车窗" },
  });
  const first = await send("在窗上画个圈");
  assert.equal(first.statusCode, 200);
  assert.match(first.headers["content-type"], /ndjson/);
  assert.match(first.body, /再坐一站吧/);
  assert.equal(requests[0].model, "window-model");
  assert.match(requests[0].messages[0].content, /线下场景[\s\S]*午夜小站[\s\S]*有雨的电车[\s\S]*车窗/);
  const second = await send("指向远处");
  assert.equal(second.statusCode, 200);
  assert.ok(requests[1].messages.some(row => row.role === "assistant" && row.content.includes("再坐一站吧")));
  await send("", "options");
  assert.match(requests[2].messages[0].content, /JSON 字符串数组/);
  const story = (await call("GET", "/api/lehui/worlds/" + world.id + "/story")).json();
  assert.equal(story.turns.length, 2);
  assert.equal((await call("GET", "/api/lehui/worlds/last-train/story")).json().turns.length, 0);
  assert.deepEqual((await call("GET", "/api/chat/history")).json(), before);
});

test("Codex 约会把最近剧情交给临时线程，保留主聊天线程", async t => {
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const calls = [];
  setCodexBridgeForTests({
    busy: false,
    async runTurn(turn) {
      calls.push(turn);
      turn.handlers.onContent("他看向窗外。\n「再坐一站吧。」");
      return { status: "completed" };
    },
  });
  t.after(() => setCodexBridgeForTests(undefined));
  const service = createLehui({ dir });
  const { call } = await client(t, service, { chat: true });
  const send = text => call("POST", "/api/lehui/reply", {
    modelConnection: "codex", model: "gpt-mock", lehui: { mode: "date", worldId: "last-train", text },
  });
  const before = (await call("GET", "/api/chat/history")).json();
  for (const input of ["坐在窗边", "看向窗外"]) {
    const result = await send(input);
    assert.equal(result.statusCode, 200, result.body);
    assert.match(result.body, /再坐一站吧/);
    assert.doesNotMatch(result.body, /"type":"error"/);
  }
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.cfg.model === "gpt-mock" && call.paper.prompt.includes("末班电车")));
  assert.match(JSON.stringify(calls[1].paper.items), /坐在窗边[\s\S]*再坐一站吧/);
  assert.equal((await service.history("last-train")).turns.length, 2);
  assert.deepEqual((await call("GET", "/api/chat/history")).json(), before);
});

test("工坊控制块只确认允许的字段，坏块和截断块都留住正文", async () => {
  const { parseWorkshopReply, workshopCount } = await import("../src/lehui-workshop.js");
  const reply = "那就叫午夜小站吧。";
  assert.deepEqual(parseWorkshopReply(reply + '\n<record-update>{"name":" 午夜小站 ","intro":"还有一站。","description":"雨夜的车厢","draw":true,"imageId":"ignored"}</record-update>'), {
    text: reply, update: { name: "午夜小站", intro: "还有一站。", description: "雨夜的车厢" }, draw: true,
  });
  for (const malformed of [
    '<record-update>{"name":</record-update>', '<record-update>{"name":"没写完"}',
    '<record-upd', '```json\n{\n"name": "没有外层标记"\n}\n```',
    '{\n"description": "没有外层标记"\n}',
  ]) {
    assert.deepEqual(parseWorkshopReply(reply + "\n" + malformed), { text: reply, update: {}, draw: false });
  }
  const complete = { ...draft, imageId: "selected" };
  assert.equal(workshopCount({}), 0);
  assert.equal(workshopCount(complete), 5);
  for (const field of Object.keys(complete)) assert.equal(workshopCount({ ...complete, [field]: null }), 4, field);
  assert.equal(workshopCount({ ...complete, name: " ", intro: "\n" }), 3);
});

test("工坊从开场到上架，分享即打勾，控制块隐去，对话和背景随草稿恢复", async t => {
  const isolated = await mkdtemp(path.join(dir, "workshop-"));
  await ensureDataTree(dir);
  const config = await createPreset({ name: "工坊测试", url: "https://workshop.example/v1", apiKey: "test-chat-key", model: "saved-model", activate: false });
  const song = { ...draft.song, cover: "https://p1.music.126.net/test/42.jpg", durationMs: 232000 };
  const imageRequests = [], sightRequests = [];
  const services = {
    dir: isolated, musicService: { detail: async id => { assert.equal(id, song.id); return song; } },
    writePrompt: async ({ system, user, selection }) => {
      imageRequests.push({ system, user, selection });
      return planned();
    },
    seeImage: async ({ prompt: task }) => {
      sightRequests.push(task);
      if (task.includes("长椅")) return JSON.stringify([{ name: "长椅", x: 63, y: 78 }]);
      return JSON.stringify([{ name: "路灯", x: 16, y: 48 }]);
    },
    draw: async () => image,
  };
  const service = createLehui(services);
  const { app, call } = await client(t, service, { chat: true });
  const route = "/api/lehui/workshops/new";
  const state = async () => (await call("GET", route)).json();
  const edit = (action, fields) => call("PATCH", route, { action, ...fields });
  const history = (await call("GET", "/api/chat/history")).json();
  const active = (await call("GET", "/api/chat/active")).json();
  const memory = await readFile(path.join(dir, "memory", "store.json"), "utf8");
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  const requests = [];
  const modelConnection = "custom:" + config.presets.find(row => row.name === "工坊测试").id;
  const replies = [
    ["这次想去哪个世界？\n先放首歌给我听听吧", "\n<record-", "update>{}</record-update>"],
    ["这首歌适合一个雨夜。\n<record-update>{坏 JSON}</record-update>"],
    ["好，留一个靠窗的位置。", '\n<record-update>{"name":"午夜小站","intro":"还有一站。","description":"有雨的电车"}</record-update>'],
  ];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://workshop.example/v1/chat/completions");
    requests.push(JSON.parse(options.body));
    const frames = replies.shift().map(value => "data: " + JSON.stringify({ choices: [{ delta: { content: value } }] }) + "\n\n");
    return new Response(frames.join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  const send = (fields = {}) => call("POST", "/api/lehui/reply", {
    modelConnection, model: "window-model", lehui: { mode: "workshop", workshopId: "new", ...fields },
  });

  assert.equal((await app.inject({ url: route })).statusCode, 401);
  assert.equal((await state()).count, 0);
  assert.equal((await call("POST", route + "/publish")).statusCode, 409);
  const opened = await send({ opening: true });
  assert.match(opened.body, /这次想去哪个世界/);
  // 工坊的话逐字流出来，但控制块（连同半截标签）不会漏到前端。
  assert.doesNotMatch(opened.body, /record-/);
  assert.match(opened.body, /"type":"content"/);
  assert.equal(requests[0].model, "window-model");
  assert.match(requests[0].messages[0].content, /唱片工坊.*\n/);
  assert.equal((await state()).messages.length, 2);
  assert.equal((await send({ opening: true })).statusCode, 409);

  const shared = (await edit("song", { share: "分享 https://music.163.com/#/song?id=42" })).json();
  assert.equal(shared.count, 1);
  assert.deepEqual(shared.world.song, song);
  assert.deepEqual(shared.messages.at(-1).song, song);
  assert.equal(shared.messages.at(-1).type, "song");
  const response = await send();
  assert.match(response.body, /这首歌适合一个雨夜/);
  assert.doesNotMatch(response.body, /坏 JSON|record-update/);
  assert.equal((await state()).count, 1);
  assert.match(JSON.stringify(requests[1].messages.slice(1)), /分享网易云歌曲《末班车》/);

  const text = "就叫午夜小站，窗外下雨，引言是还有一站。";
  const savedTurn = await send({ text });
  assert.match(savedTurn.body, /留一个靠窗的位置/);
  assert.doesNotMatch(savedTurn.body, /record-update|description/);
  const developing = await state();
  assert.equal(developing.count, 4);
  assert.equal(developing.world.imageId, "");
  const card = developing.messages.at(-1);
  assert.equal(card.type, "image");
  assert.deepEqual(developing.world, { ...draft, song, imageId: "" });
  const drawn = await waitForImage(call, card.id, "done");
  assert.equal(drawn.status, "done");
  assert.deepEqual(drawn.spots.map(({ name, x, y }) => [name, x, y]), [
    ["路灯", 16, 48], ["邮筒", 78, 34], ["小猫", 50, 56],
  ]);
  assert.match(imageRequests[0].system, /她：就叫午夜小站.*\n祂：好，留一个靠窗的位置/);
  assert.equal(imageRequests[0].selection.connection, modelConnection);

  const reopened = await createLehui(services).workshop.read("new");
  assert.equal(reopened.count, 4);
  assert.equal(reopened.messages.at(-1).imageId, drawn.imageId);
  assert.ok(reopened.messages.some(row => row.text === text));

  const revised = (await edit("image", { modelConnection, model: "window-model" })).json().messages.at(-1);
  const replacement = await waitForImage(call, revised.id, "done");
  assert.match(imageRequests[1].user, /保留同一个地方.*\n\n上一次的提示词/);
  assert.ok(imageRequests[1].user.endsWith(drawingPrompt));
  assert.equal((await edit("accept", { cardId: "unknown-card" })).statusCode, 409);
  const reselected = await edit("accept", { cardId: card.id });
  assert.equal(reselected.statusCode, 200);
  assert.equal(reselected.json().world.imageId, drawn.imageId);
  const confirmed = (await edit("accept", { cardId: revised.id })).json();
  assert.equal(confirmed.count, 5);
  assert.equal(confirmed.world.imageId, replacement.imageId);
  assert.equal(confirmed.messages.at(-2).text, "都定好啦");

  const renamed = [{ ...plan[0], name: "长椅" }, ...plan.slice(1)];
  replies.push(["好，改成树下那张长椅。\n<record-update>" + JSON.stringify({ spots: renamed }) + "</record-update>"]);
  assert.match((await send({ text: "把路灯那个剧情点换成长椅。" })).body, /改成树下那张长椅/);
  let edited = await state();
  assert.deepEqual(edited.world.spots[0], { name: "长椅", beat: plan[0].beat, x: 63, y: 78 });
  assert.deepEqual(edited.messages.find(row => row.id === revised.id).spots, edited.world.spots);
  assert.equal(edited.messages.find(row => row.id === card.id).spots[0].name, "路灯");
  assert.equal(imageRequests.length, 2);
  assert.equal(sightRequests.length, 3);

  renamed[0] = { ...renamed[0], beat: "我们可以把纸袋暂放在长椅上。" };
  replies.push(["那就把纸袋先放在这里。\n<record-update>" + JSON.stringify({ spots: renamed }) + "</record-update>"]);
  await send({ text: "长椅可以用来放纸袋，位置不要变。" });
  edited = await state();
  assert.deepEqual(edited.world.spots[0], { name: "长椅", beat: renamed[0].beat, x: 63, y: 78 });
  assert.equal(sightRequests.length, 3);

  const publication = await call("POST", route + "/publish");
  assert.equal(publication.statusCode, 200, publication.body);
  const world = publication.json();
  const publishedDraft = await createLehui(services).workshop.read(world.id);
  assert.equal(publishedDraft.count, 5);
  assert.deepEqual(publishedDraft.messages, edited.messages);
  assert.deepEqual(world.spots, edited.world.spots);
  assert.equal((await state()).count, 0);
  assert.equal((await service.history(world.id)).turns.length, 0);
  assert.deepEqual((await call("GET", "/api/chat/history")).json(), history);
  assert.deepEqual((await call("GET", "/api/chat/active")).json(), active);
  assert.equal(await readFile(path.join(dir, "memory", "store.json"), "utf8"), memory);

  const legacy = (await call("POST", "/api/lehui/worlds", draft)).json();
  const legacyDraft = (await call("GET", "/api/lehui/workshops/" + legacy.id)).json();
  assert.equal(legacyDraft.count, 4);
  assert.equal(legacyDraft.world.description, draft.description);
  assert.deepEqual(legacyDraft.messages, []);
  replies.push(["那我把雨夜画下来。\n<record-update>{}</record-update>"]);
  assert.match((await send({ workshopId: legacy.id, text: "画一张吧。" })).body, /把雨夜画下来/);
  const legacyImage = (await service.workshop.read(legacy.id)).messages.at(-1);
  assert.equal(legacyImage.type, "image");
  assert.equal((await waitForImage(call, legacyImage.id, "done")).status, "done");
  assert.match(imageRequests[2].system, /有雨的电车[\s\S]*她：画一张吧/);
});

test("工坊 Codex 走带人设的纯文本临时会话，失败后保留用户消息并可重试", async t => {
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const isolated = await mkdtemp(path.join(dir, "workshop-codex-"));
  const calls = [];
  setCodexBridgeForTests({
    busy: false,
    async runTurn(turn) {
      calls.push(turn);
      if (calls.length < 3) return { status: "failed", error: "mock error" };
      turn.handlers.onContent("我们去海边。\n<record-update>{\"name\":\"海边的雨\"}</record-update>");
      return { status: "completed" };
    },
  });
  t.after(() => setCodexBridgeForTests(undefined));
  const service = createLehui({ dir: isolated, musicService: { detail: async id => ({ ...draft.song, id }) } });
  const { call } = await client(t, service, { chat: true });
  const send = fields => call("POST", "/api/lehui/reply", {
    modelConnection: "codex", model: "gpt-mock", lehui: { mode: "workshop", workshopId: "new", ...fields },
  });
  const route = "/api/lehui/workshops/new";
  await send({ opening: true });
  const fallback = await service.workshop.read("new");
  assert.match(fallback.messages[0].text, /想去哪个世界/);
  const shared = (await call("PATCH", route, { action: "song", songId: 42 })).json();
  assert.equal(shared.count, 1);
  assert.equal(shared.world.song.id, 42);
  const failure = await send({ text: "我们去海边好吗？" });
  assert.match(failure.body, /"type":"error"/);
  const failedDraft = await createLehui({ dir: isolated }).workshop.read("new");
  assert.equal(failedDraft.canRetry, true);
  assert.equal(failedDraft.messages.at(-1).text, "我们去海边好吗？");
  const retried = await send({});
  assert.match(retried.body, /我们去海边/);
  assert.doesNotMatch(retried.body, /record-update/);
  const done = await service.workshop.read("new");
  assert.equal(done.count, 2);
  assert.equal(done.canRetry, false);
  assert.equal(done.messages.filter(row => row.text === "我们去海边好吗？").length, 1);
  assert.ok(calls.every(turn => turn.cfg.model === "gpt-mock" && turn.paper.textOnly && turn.paper.usePersona));
  assert.equal(calls[2].text, "我们去海边好吗？");
});

test("写词一次返回八行和三个不同位置的剧情点，坐标按物体匹配并逐项兜底", async () => {
  const { spotCoordinates } = await import("../src/lehui-spots.js");
  assert.deepEqual(parseImagePlan(planned(), true), { prompt: drawingPrompt, spots: plan });
  assert.equal(parseImagePlan(prompt, true), undefined);
  assert.equal(parseImagePlan(planned(prompt, [plan[0], plan[0], plan[2]]), true), undefined);
  assert.equal(parseImagePlan(planned(prompt, plan.map(spot => ({ ...spot, position: "中" }))), true), undefined);
  const answer = JSON.stringify([
    { name: "小猫", x: -4, y: 98 },
    { name: "路灯", x: "35", y: 61 },
    { name: "窗外", x: 15, y: 50 },
  ]);
  const coordinates = spots => spots.map(({ x, y }) => [x, y]);
  assert.deepEqual(coordinates(spotCoordinates(answer, plan)), [[22, 56], [78, 34], [8, 92]]);
  assert.deepEqual(coordinates(spotCoordinates("坏 JSON", plan)), [[22, 56], [78, 34], [50, 56]]);
  assert.equal(spotCoordinates("坏 JSON"), undefined);
});

test("旧唱片看图补点，约会一次拿齐选项并随回复刷新，坏 JSON 继续沿用旧缓存", async t => {
  const isolated = await mkdtemp(path.join(dir, "scene-options-"));
  const config = await createPreset({ name: "行动选项测试", url: "https://options.example/v1", apiKey: "test-key", model: "saved-model", activate: false });
  const modelConnection = "custom:" + config.presets.find(row => row.name === "行动选项测试").id;
  const { promptPresets } = await import("../src/prompt-presets.js");
  const originalPresets = await promptPresets.get();
  const selected = originalPresets.presets[0];
  await promptPresets.save({ ...originalPresets, selectedId: selected.id, presets: originalPresets.presets.map(row =>
    row.id === selected.id ? { ...row, connections: [modelConnection],
      entries: row.entries.map(entry => entry.id === "skills" ? { ...entry, enabled: false } : entry) } : row) });
  t.after(async () => {
    const { revision } = await promptPresets.get();
    await promptPresets.save({ ...originalPresets, revision });
  });
  const imageId = "11111111-1111-1111-1111-111111111111";
  const imageDir = path.join(isolated, "lehui", "images");
  await mkdir(imageDir, { recursive: true });
  await writeFile(path.join(imageDir, imageId), image);
  const spots = plan.map(({ name, beat }, i) => ({ name, beat, x: 24 + i * 25, y: 38 + i * 21 }));
  const sightings = [];
  const seeImage = async call => { sightings.push(call); return JSON.stringify(spots); };
  const service = createLehui({ dir: isolated, seeImage });
  const { call } = await client(t, service, { chat: true });
  const world = (await call("POST", "/api/lehui/worlds", { ...draft, imageId })).json();
  assert.equal(world.spots, undefined);
  const route = `/api/lehui/worlds/${world.id}/story`;
  const storyDir = path.join(isolated, "lehui", "stories");
  const oldTurn = { text: "把耳机放下", hotspot: "", reply: "「雨还没停。」", at: 1 };
  await mkdir(storyDir, { recursive: true });
  await writeFile(path.join(storyDir, world.id + ".json"), JSON.stringify([oldTurn]));

  const initial = {
    路灯: ["拉着他走近那盏灯", "踩水绕去灯柱背面", "用手影给灯罩添耳朵"],
    邮筒: ["牵着他的手去投信", "在信封上写下次日期", "把票根塞成神秘信件"],
    小猫: ["靠着他蹲在小猫旁", "给小猫腾个干燥座位", "给小猫封个站长头衔"],
  };
  const refreshed = { ...initial, 小猫: ["挽着他给小猫让路", "把纸盒搬到站牌下", "学声猫叫把他吓一跳"] };
  const responses = [
    [JSON.stringify(initial)], ["他移开了纸盒。\n", "「你来选位置。」\n<spo", "t-options>" + JSON.stringify(refreshed), "</spot-options>"],
    ["他走到灯下。\n", "「能看清了。」\n<spot-options>{坏 JSON"],
  ];
  const requests = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://options.example/v1/chat/completions");
    requests.push(JSON.parse(opts.body));
    const chunks = responses.shift();
    assert.ok(chunks, "没有预期之外的模型调用");
    const frames = chunks.map(content => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n");
    return new Response(frames.join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  async function send(mode, text) {
    const response = await call("POST", "/api/lehui/reply", { modelConnection, model: "window-model",
      lehui: { mode, worldId: world.id, text, hotspot: text ? "小猫" : undefined } });
    assert.equal(response.statusCode, 200, response.body);
    const frames = response.body.trim().split("\n").map(JSON.parse);
    assert.ok(!frames.some(frame => frame.type === "error"), response.body);
    return frames;
  }
  const state = frames => frames.find(frame => frame.type === "lehui_scene")?.data;
  const opened = await send("spot-options");
  assert.deepEqual(state(opened), { spots, spotOptions: initial, spotOptionsStoryCount: 1 });
  assert.equal(requests.length, 1);
  assert.equal(sightings.length, 1);
  assert.match(sightings[0].image, /^data:image\/png;base64,/);
  assert.match(sightings[0].prompt, /旧唱片.*三个分散/);
  assert.deepEqual(sightings[0].selection, { modelConnection, model: "window-model" });
  const instructions = requests[0].messages.filter(row => row.content.includes("乐会 · 线下场景"));
  assert.equal(instructions.length, 1);
  assert.match(instructions[0].content, /末班车[\s\S]*靠近他[\s\S]*推进[\s\S]*意外[\s\S]*路灯[\s\S]*邮筒[\s\S]*小猫/);
  assert.ok(requests[0].messages.some(row => row.content.includes("雨还没停")));
  assert.deepEqual(state(await send("spot-options")), state(opened));
  assert.equal(requests.length, 1);
  assert.deepEqual((await call("GET", route)).json().turns, [oldTurn]);

  const action = await send("date", "给小猫腾个干燥座位");
  assert.deepEqual(state(action), { spots, spotOptions: refreshed, spotOptionsStoryCount: 2 });
  assert.equal(requests.length, 2);
  assert.ok(action.some(frame => frame.type === "content" && frame.text.includes("移开了纸盒")));
  assert.doesNotMatch(action.filter(frame => ["content", "final_text"].includes(frame.type)).map(frame => frame.text).join(""), /<spo|纸盒搬到/);

  const malformed = await send("date", "看灯下有什么");
  assert.equal(state(malformed), undefined);
  assert.doesNotMatch(JSON.stringify(malformed), /坏 JSON|spot-options/);
  assert.equal(requests.length, 3);
  assert.equal(sightings.length, 1);

  const reopened = createLehui({ dir: isolated, seeImage });
  const saved = await reopened.history(world.id);
  assert.equal(saved.turns.length, 3);
  assert.equal(saved.turns[1].reply, "他移开了纸盒。\n「你来选位置。」");
  assert.equal(saved.turns[2].reply, "他走到灯下。\n「能看清了。」");
  assert.deepEqual(saved.spots, spots);
  assert.deepEqual(saved.spotOptions, refreshed);
  assert.equal(saved.spotOptionsStoryCount, 2);
  assert.deepEqual(state(await send("spot-options")), { spots, spotOptions: refreshed, spotOptionsStoryCount: 2 });
  assert.equal(requests.length, 3);
  assert.deepEqual((await reopened.list()).find(row => row.id === world.id).spotOptions, refreshed);
  assert.deepEqual((await reopened.save(world.id, { ...draft, imageId })).spotOptions, refreshed);
  assert.equal((await reopened.save(world.id, { ...draft, imageId, spots: spots.map(spot => ({ ...spot, y: 83 })) })).spotOptions, undefined);
});

test("内置电车保留四个既有剧情点，首组选项格式错误时只用本地动作兜底", async () => {
  const isolated = await mkdtemp(path.join(dir, "train-options-"));
  const service = createLehui({ dir: isolated });
  let requests = 0, release, started;
  const entered = new Promise(resolve => { started = resolve; });
  const run = async scene => {
    if (scene.cached) return scene.cached;
    requests++;
    assert.match(scene.prompt, /末班车 · 萧煌奇/);
    const waiting = new Promise(resolve => { release = resolve; });
    started();
    await waiting;
    return scene.complete('{"车窗":["一起看一会儿"]}', "");
  };
  const input = { mode: "spot-options", worldId: "last-train" };
  const firstRequest = service.turn(input, run);
  await entered;
  // 想选项不占着唱片：第二个想选项的请求直接拿现有状态，约会记录也不算忙。
  assert.equal((await service.turn(input, run)).spotOptions, undefined);
  assert.equal((await service.history("last-train")).busy, false);
  release();
  const first = await firstRequest;
  assert.deepEqual(Object.keys(first.spotOptions), ["车窗", "窗外灯光", "座位", "耳机"]);
  assert.ok(Object.values(first.spotOptions).every(items => items.length === 3 && items.every(item => item.length >= 6)));
  assert.equal(first.spots, undefined);
  assert.equal(first.spotOptionsStoryCount, 0);
  assert.deepEqual(await service.turn(input, run), first);
  assert.equal(requests, 1);
});

test("生图用同一个聊天连接写词和看图，各调用一次并保留像素提示词", async t => {
  const isolated = await mkdtemp(path.join(dir, "image-vision-"));
  const config = await createPreset({ name: "剧情点识图测试", url: "https://image-vision.example/v1", apiKey: "test-key", model: "vision-model", activate: false });
  const modelConnection = "custom:" + config.presets.find(row => row.name === "剧情点识图测试").id;
  const requests = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://image-vision.example/v1/chat/completions");
    const body = JSON.parse(opts.body);
    requests.push(body);
    assert.equal(opts.headers.Authorization, "Bearer test-key");
    const text = requests.length === 1 ? planned() : JSON.stringify([
      { name: "邮筒", x: 108, y: 36 }, { name: "小猫", x: 48, y: 64 }, { name: "路灯", x: 20, y: 46 },
    ]);
    return Response.json({ choices: [{ message: { content: text } }] });
  };
  const service = createLehui({ dir: isolated, draw: async value => {
    assert.equal(value, drawingPrompt);
    assert.equal(requests.length, 1);
    return image;
  } });
  const { call } = await client(t, service);
  const job = await call("POST", imagesUrl, { ...draft, modelConnection, model: "vision-model" });
  const result = await waitForImage(call, job.json().id, "done");
  assert.equal(requests.length, 2);
  assert.match(requests[0].messages[1].content, /三个互不相同[\s\S]*顶部四分之一/);
  assert.deepEqual(requests[1].messages[0].content[1], {
    type: "image_url", image_url: { url: "data:image/png;base64," + image.toString("base64") },
  });
  assert.equal(result.spots[1].x, 92);
  const direct = await service.save("", { ...draft, imageId: result.imageId });
  assert.deepEqual(direct.spots, result.spots);
});

test("约会生成进行中查询快照也只会读到正文", async () => {
  const { isolatedGeneration } = await import("../src/generations.js");
  const { visibleDateReply } = await import("../src/lehui-options.js");
  const gen = isolatedGeneration({ projectReply: visibleDateReply });
  try {
    gen.push("content", "他靠近了车窗。\n「你看。」\n<spot-");
    assert.equal(gen.snapshot().text.trim(), "他靠近了车窗。\n「你看。」");
    gen.push("content", "options 不完整的控制块");
    assert.doesNotMatch(gen.snapshot().text, /控制块|spot-/);
  } finally {
    gen.finish("done");
  }
});

test("想选项时也能先说话；重新开始清空剧情；删除唱片连同剧情", async () => {
  const isolated = await mkdtemp(path.join(dir, "reset-remove-"));
  const service = createLehui({ dir: isolated });
  let release, started;
  const entered = new Promise(resolve => { started = resolve; });
  const valid = { 车窗: ["拉他来画同一个圈", "在玻璃上画出下一站", "用水气给他画个胡子"],
    窗外灯光: ["靠着他找最亮的窗", "挑一盏灯当下次见面", "给闪过的灯起个怪名"],
    座位: ["挨着他坐下并肩取暖", "把外套叠好给他当靠垫", "把隔壁座位封作检票口"],
    耳机: ["把左耳耳机轻轻塞给他", "把副歌倒回开头重听", "趁间奏给他打一个怪拍子"] };
  const options = service.turn({ mode: "spot-options", worldId: "last-train" }, async scene => {
    started();
    await new Promise(resolve => { release = resolve; });
    return scene.complete(JSON.stringify(valid), "");
  });
  await entered;
  // 选项还在想，她先开口：这一轮正常写进剧情，并带回更新的选项。
  const fresh = { ...valid, 车窗: ["靠着他看雨点赛跑", "在玻璃上写下一站名", "朝玻璃哈气画个笑脸"] };
  const date = await service.turn({ mode: "date", worldId: "last-train", text: "你好" },
    scene => scene.complete(`他笑了。\n「坐吧。」\n<spot-options>${JSON.stringify(fresh)}</spot-options>`, "他笑了。\n「坐吧。」"));
  assert.equal(date.spotOptionsStoryCount, 1);
  release();
  // 晚到的旧选项不会盖掉新的。
  assert.deepEqual((await options).spotOptions.车窗, fresh.车窗);
  assert.equal((await service.history("last-train")).turns.length, 1);

  const reset = await service.resetStory("last-train");
  assert.deepEqual(reset.turns, []);
  const after = await service.history("last-train");
  assert.equal(after.turns.length, 0);
  assert.equal(after.spotOptions, undefined);
  await assert.rejects(service.remove("last-train"), { statusCode: 400 });

  const world = await service.save("", { name: "只有名字和场景", description: "海边的小站" });
  await service.turn({ mode: "date", worldId: world.id, text: "嗨" }, scene => scene.complete("「嗨。」", "「嗨。」"));
  assert.equal((await service.history(world.id)).turns.length, 1);
  assert.deepEqual(await service.remove(world.id), { ok: true });
  assert.ok(!(await service.list()).some(item => item.id === world.id));
  await assert.rejects(service.history(world.id), { statusCode: 404 });
  await assert.rejects(stat(path.join(isolated, "lehui", "stories", world.id + ".json")), { code: "ENOENT" });
});
