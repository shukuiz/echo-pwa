import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";

const secret = "MUSIC_U=private-test-value";
const song = { id: 71, name: "夜航", ar: [{ name: "乐队" }], al: { name: "晚安", picUrl: "http://p1.music.126.net/cover.jpg" }, dt: 195000 };
const list = { id: 17, name: "我喜欢的音乐", trackCount: 1, specialType: 5 };
const origin = "https://echo.test", password = "music-test-password-12345";
let app, directory, service, cookie, qrCode = 801;
let summaries = 0;
const calls = [];
async function request(url, options) {
  const route = url.pathname, body = JSON.parse(options.body);
  assert.ok(url.searchParams.get("timestamp"));
  assert.ok(!url.href.includes(secret));
  calls.push({ route, body });
  if (!route.includes("/qr/")) assert.equal(body.cookie, secret);
  const fixtures = {
    "/login/qr/key": { data: { unikey: "qr-key" } }, "/login/qr/create": { data: { qrimg: "data:image/png;base64,cXI=" } },
    "/login/qr/check": { code: qrCode, cookie: secret }, "/login/status": { data: { profile: { userId: 88, nickname: "她", vipType: 11, avatarUrl: "http://p1.music.126.net/a" } } },
    "/logout": {}, "/user/playlist": { playlist: [list] }, "/toplist": { list: [list] },
    "/playlist/track/all": { songs: [song] }, "/recommend/songs": { data: { dailySongs: [song] } },
    "/personal_fm": { data: [song] }, "/cloudsearch": { result: { songs: [song] } }, "/song/detail": { songs: [song] },
    "/song/url/v1": { data: [{ url: "http://m7.music.126.net/song.mp3", expi: 180, freeTrialInfo: { start: 20, end: 50 } }] },
    "/lyric/new": { lrc: { lyric: "[00:00]夜风" }, tlyric: { lyric: "[00:00]breeze" }, yrc: { lyric: "[0,1000](0,500,0)夜(500,500,0)风" } },
    "/lyric": { lrc: { lyric: "[00:00]夜风" }, tlyric: { lyric: "[00:00]breeze" } }, "/like": {}, "/likelist": { ids: [71] },
  };
  assert.ok(Object.hasOwn(fixtures, route), route);
  return Response.json({ code: 200, ...fixtures[route], cookie: secret }, { headers: { "set-cookie": secret } });
}
const get = url => app.inject({ url: "/api/music/" + url, headers: { cookie } });
const post = (route, payload) => app.inject({ method: "POST", url: "/api/music/" + route, headers: { cookie, origin }, payload });
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "echo-music-test-"));
  process.env.ECHO_DATA_DIR = directory;
  const { createMusic } = await import("../src/music.js");
  const { default: route } = await import("../src/routes/music.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  service = createMusic({ dir: directory, request, timeZone: "Asia/Shanghai", summarize: async input => {
    summaries++;
    assert.match(input, /夜航/);
    return "一起听了夜航。";
  } });
  app = Fastify();
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: directory });
  await app.register(route, { secured, service });
  await app.register(chatRoute, { secured, musicService: service });
  await app.register((await import("../src/routes/worldbooks.js")).default);
  const storage = await import("../src/storage.js");
  await storage.ensureDataTree(directory);
  await storage.writeJSON(storage.paths.config(directory), {
    apiMode: "official", model: "mock", provider: "openai", officialKeys: {},
    presets: [{ id: "mock", name: "mock", apiKey: "test", url: "https://fixture.invalid/v1" }],
  });
});
after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });

test("音乐需要启用 Echo 登录，且登录会话和来源有效", async () => {
  assert.equal((await app.inject("/api/music/login/status")).statusCode, 401);
  const result = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  cookie = result.headers["set-cookie"].split(";")[0];
  const status = (await get("login/status")).json();
  assert.deepEqual(status, { loggedIn: false, nickname: "", avatar: "", vip: false, aware: true, allowPlaylists: false, allowControl: true, noticeAnomalies: true, timeZone: "Asia/Shanghai" });
  assert.equal((await app.inject({ method: "POST", url: "/api/music/logout", headers: { cookie } })).statusCode, 403);
  const direct = Fastify();
  await direct.register((await import("../src/routes/music.js")).default, { secured: false, service });
  assert.equal((await direct.inject("/api/music/toplist")).statusCode, 401);
  await direct.close();
});
test("扫码状态、600 凭据文件、响应及响应头脱敏", async () => {
  assert.deepEqual((await post("login/qr/key")).json(), { key: "qr-key" });
  assert.match((await post("login/qr/create", { key: "qr-key" })).json().image, /^data:image/);
  for (qrCode of [800, 801, 802, 803]) {
    const result = await post("login/qr/check", { key: "qr-key" });
    assert.deepEqual(result.json(), { code: qrCode });
    assert.equal(result.headers["set-cookie"], undefined);
  }
  const file = path.join(directory, "music.json");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(file)).cookie, secret);
  assert.deepEqual((await get("login/status")).json(), { loggedIn: true, accountId: 88, nickname: "她", avatar: "https://p1.music.126.net/a", vip: true, aware: true, allowPlaylists: false, allowControl: true, noticeAnomalies: true, timeZone: "Asia/Shanghai" });
});
test("曲库列表、歌曲、音质、歌词、喜欢和分享通过受控适配器", async () => {
  for (const route of ["user/playlist?uid=999", "toplist"]) assert.equal((await get(route)).json()[0].id, list.id);
  assert.equal(calls.find(c => c.route === "/user/playlist").body.uid, 88);
  for (const route of ["playlist/track/all?id=17", "recommend/songs", "personal_fm", "cloudsearch?keywords=test"]) {
    const r = await get(route);
    assert.equal(r.json()[0].artists, "乐队");
    assert.ok(!r.body.includes(secret));
  }
  assert.equal((await get("song/detail?id=71")).json().id, 71);
  assert.deepEqual((await get("lyric?id=71")).json(), { original: "[00:00]夜风", translation: "[00:00]breeze" });
  assert.equal((await get("lyric?id=71&timeline=1")).json().wordTimed, "[0,1000](0,500,0)夜(500,500,0)风");
  for (const level of ["", "standard", "higher", "exhigh", "exhigher", "lossless"]) {
    const audio = (await get("song/url/v1?id=71" + (level ? "&level=" + level : ""))).json();
    assert.equal(audio.url, "https://m7.music.126.net/song.mp3");
    assert.equal(audio.expiresIn, 180);
    assert.equal(audio.trial, true);
    assert.equal(audio.trialStartMs, 20000);
    assert.equal(calls.at(-1).body.level, level === "exhigher" || !level ? "exhigh" : level);
  }
  assert.equal((await get("song/url/v1?id=71&level=nope")).statusCode, 400);
  assert.deepEqual((await post("like", { id: 71, like: false })).json(), { ok: true });
  assert.equal(calls.at(-1).body.like, "false");
  assert.deepEqual((await get("likelist")).json(), [71]);
  assert.equal((await post("share", { id: 71 })).json().card.type, "song");
});
test("语音混音音源转发 Safari 的范围请求", async t => {
  t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url.href, "https://m7.music.126.net/song.mp3");
    assert.deepEqual(options.headers, { "Accept-Encoding": "identity", Range: "bytes=0-1" });
    assert.equal(options.redirect, "error");
    return new Response("ab", { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 0-1/30" } });
  });
  const result = await app.inject({
    url: "/api/music/voice-mix-stream?id=71&level=standard",
    headers: { cookie, range: "bytes=0-1" },
  });
  assert.equal(result.statusCode, 206, result.body);
  assert.equal(result.headers["content-range"], "bytes 0-1/30");
  assert.equal(result.body, "ab");
});
test("播放心跳、乱序、暂停、过期、开关和重启恢复", async () => {
  const now = { songId: 71, name: "夜航", artists: "乐队", currentLyric: "月光", positionMs: 62000, durationMs: 195000, playing: true, updatedAt: Date.now() - 600001 };
  await post("now", now);
  assert.doesNotMatch(await service.context(), /她正在听/);
  now.updatedAt = Date.now() - 100;
  await post("now", now);
  const { createMusic } = await import("../src/music.js");
  assert.match(await createMusic({ dir: directory, request }).context(), /夜航.*乐队.*1:02\/3:15.*月光/);
  await post("now", { ...now, playing: false, updatedAt: now.updatedAt - 1 });
  assert.match(await service.context(), /她正在听/);
  await post("settings", { aware: false, allowPlaylists: true });
  assert.doesNotMatch(await service.context(), /她正在听/);
  assert.equal((await get("login/status")).json().allowPlaylists, true);
  await post("settings", { aware: true });
  await post("now", { ...now, playing: false, updatedAt: Date.now() });
  assert.doesNotMatch(await service.context(), /她正在听/);
});
test("API 和 Codex 搜歌后发卡，流式、接续和历史保留同一张卡", async t => {
  const search = "[[echo:music_search:夜航]]", send = "[[echo:music_send:71|下一首听这个]]";
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  setCodexBridgeForTests({ busy: false, async runTurn(input) {
    input.handlers.onContent(input.text.includes("【music_search 结果】") ? send : search);
    return { status: "completed" };
  } });
  t.mock.method(global, "fetch", async (url, opts) => {
    assert.equal(url, "https://fixture.invalid/v1/chat/completions");
    const sent = JSON.parse(opts.body).messages;
    const content = sent.some(m => m.content.includes("【music_search 结果】")) ? send : search;
    return Response.json({ choices: [{ message: { content } }] });
  });
  for (const modelConnection of ["custom:mock", "codex"]) {
    const genId = "music-gen-" + (modelConnection === "codex" ? "c" : "a");
    const r = await app.inject({ method: "POST", url: "/api/chat", headers: { cookie, origin }, payload: {
      genId, modelConnection, model: "mock", streamFormat: "ndjson", messages: [{ role: "user", text: "换首歌" }],
    } });
    const frames = r.body.trim().split("\n").map(JSON.parse);
    assert.equal(frames.find(f => f.type === "song")?.card?.id, 71, r.body);
    assert.equal(frames.findLast(f => f.type === "final_text")?.text, "下一首听这个");
    const history = (await app.inject({ url: "/api/chat/history", headers: { cookie } })).json();
    assert.equal(history.messages.at(-1).card.type, "song");
    assert.equal(history.messages.at(-1).text, "下一首听这个");
    const { generations } = await import("../src/generations.js");
    assert.equal(generations().get(genId).snapshot().card.id, 71);
  }
});
test("收听历史按起听时刻归日，过滤短试听，保留六十天且重报不重复", async t => {
  const now = Date.parse("2026-06-01T16:01:00Z"); // 上海 6 月 2 日 00:01
  t.mock.method(Date, "now", () => now);
  const day = 86400000, file = path.join(directory, "music-history.json");
  const sample = { id: 71, name: "夜航", artist: "乐队", cover: song.al.picUrl, startedAt: now - 30000, listenedSec: 20 };
  assert.equal((await app.inject("/api/music/history")).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: "/api/music/history", headers: { cookie }, payload: sample })).statusCode, 403);
  assert.equal((await post("history", { ...sample, listenedSec: 14.9 })).statusCode, 200);
  assert.deepEqual((await get("history")).json(), []);
  const stale = { ...sample, startedAt: now - 61 * day };
  await writeFile(file, JSON.stringify([stale]), { mode: 0o600 });
  const previous = { ...sample, id: 72, name: "月色", startedAt: now - 90000, listenedSec: 40 };
  const cutoff = { ...sample, id: 73, startedAt: now - 60 * day, listenedSec: 15 };
  await Promise.all([sample, previous, cutoff, stale, sample].map(row => post("history", row)));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(file)).map(row => row.id), [71, 72, 73]);
  await post("history", { ...sample, listenedSec: 25 });
  await post("history", sample);
  const today = (await get("history?day=2026-06-02")).json();
  assert.deepEqual(today, [{ ...sample, listenedSec: 25, day: "2026-06-02", cover: song.al.picUrl.replace("http:", "https:") }]);
  assert.deepEqual((await get("history?limit=2")).json().map(row => row.id), [71, 72]);
  assert.deepEqual((await get("history?day=2026-06-01")).json().map(row => row.id), [72]);
  for (const q of ["?limit=0", "?limit=a", "?day=2026-02-30"]) assert.equal((await get("history" + q)).statusCode, 400);
  assert.equal((await post("history", { ...sample, startedAt: "bad" })).statusCode, 400);
  t.mock.method(Date, "now", () => now + 61 * day);
  assert.deepEqual((await get("history")).json(), []);
  assert.deepEqual(JSON.parse(await readFile(file)), []);
});

test("普通聊天只注入一行近三天收听反常，一起听保留独立的播放与歌单授权", async t => {
  const now = Date.parse("2026-10-02T06:00:00Z");
  t.mock.method(Date, "now", () => now);
  const row = { id: 1, name: "凌晨听的歌", artist: "测试", cover: "", startedAt: now - 12 * 3600000, listenedSec: 2400 };
  await post("history", row);
  await post("history", { ...row, id: 2, name: "白天听的歌", startedAt: now - 24 * 3600000 });
  await service.anomalies.scan();
  const snapshot = {
    songId: 90, name: "正在听的歌", artists: "测试", currentLyric: "正在唱的词", durationMs: 180000, positionMs: 69000,
    playing: true, updatedAt: now, queue: Array.from({ length: 7 }, (_, i) => ({ id: i + 1, name: "队列" + i, artists: "歌手" })),
  };
  await post("settings", { aware: true, allowPlaylists: false });
  assert.equal((await get("room/playlists")).statusCode, 403);
  const prompt = (await service.turnContext("music", snapshot)).hint;
  assert.doesNotMatch(prompt, /收听记录摘要|收听小记|凌晨听的歌|白天听的歌|队列5|我喜欢的音乐/);
  assert.match(prompt, /队列4/);
  assert.match(prompt, /正在听的歌.*1:09\/3:00.*正在唱的词/);
  const ordinary = await service.context();
  assert.match(ordinary, /近三天的收听小记.*凌晨听的歌/);
  assert.equal((ordinary.match(/收听小记/g) || []).length, 1);
  assert.doesNotMatch(ordinary, /白天听的歌/);
  await post("settings", { aware: false, allowPlaylists: true, noticeAnomalies: false });
  assert.equal((await get("room/playlists")).json()[0].name, "我喜欢的音乐");
  const privatePrompt = (await service.turnContext("music", snapshot)).hint;
  assert.match(privatePrompt, /我喜欢的音乐/);
  assert.doesNotMatch(privatePrompt, /收听小记|正在听的歌|正在唱的词|队列4/);
  assert.doesNotMatch(await service.context(), /收听小记/);
  await post("settings", { aware: true, allowPlaylists: false, noticeAnomalies: true });
});

test("播放器工具在 API 和 Codex 共用回复帧、恢复快照和当前窗记录，关闭后拒绝执行", async t => {
  const sent = [];
  let control;
  t.mock.method(global, "fetch", async (url, opts) => {
    assert.equal(url, "https://fixture.invalid/v1/chat/completions");
    sent.push(JSON.parse(opts.body).messages.map(m => m.content).join("\n"));
    return Response.json({ choices: [{ message: { content: control } }] });
  });
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  setCodexBridgeForTests({ busy: false, async runTurn(input) {
    sent.push(input.text);
    input.handlers.onContent(control);
    return { status: "completed" };
  } });
  const commands = [
    ["queue_add:71|next", "queue_add", "next"], ["skip", "skip"], ["pause", "pause"],
    ["resume", "resume"], ["play_now:71", "play_now"], ["queue_add:71|end", "queue_add", "end"],
  ];
  async function turn(suffix, modelConnection, room) {
    const genId = "room-command-" + suffix;
    const result = await app.inject({ method: "POST", url: "/api/chat", headers: { cookie, origin }, payload: {
      genId, ids: { user: "room-u-" + suffix, echo: "room-e-" + suffix }, room, modelConnection, model: "mock", streamFormat: "ndjson",
      musicNow: { songId: 71, name: "实时听", currentLyric: "此刻歌词", positionMs: 71000, durationMs: 184000, playing: true, updatedAt: Date.now() },
      messages: [{ role: "user", text: "选一首" }],
    } });
    assert.equal(result.statusCode, 200, result.body);
    const frames = result.body.trim().split("\n").map(JSON.parse);
    const snapshot = (await app.inject({ url: "/api/chat/generations/" + genId, headers: { cookie } })).json();
    const { messages } = (await app.inject({ url: "/api/chat/history", headers: { cookie } })).json();
    const [user, echo] = messages.slice(-2);
    assert.equal(user.room, room);
    assert.equal(echo.room, room);
    assert.equal(snapshot.room, room);
    assert.equal(snapshot.messageId, echo.id);
    assert.deepEqual(snapshot.card, echo.card);
    assert.doesNotMatch(echo.text, /\[\[echo/);
    return { frames, echo };
  }
  for (const [i, [syntax, action, position]] of commands.entries()) {
    const room = i % 2 === 0 ? "music" : undefined;
    control = `[[echo:music_${syntax}]]`;
    const { frames, echo } = await turn(i, i % 2 === 0 ? "codex" : "custom:mock", room);
    assert.match(sent.at(-1), /music_queue_add/);
    assert.doesNotMatch(sent.at(-1), /收听记录摘要/);
    if (room) assert.match(sent.at(-1), /实时听.*1:11\/3:04.*此刻歌词/);
    else assert.doesNotMatch(sent.at(-1), /一起听房间|此刻歌词/);
    assert.deepEqual(frames.find(f => f.type === "player_command").card, echo.card);
    assert.equal(echo.card.action, action);
    assert.equal(echo.card.position, position);
    if (syntax.includes(":71")) assert.equal(echo.card.song.id, 71);
    const expectedLabel = {
      skip: "切到了下一首", pause: "暂停了播放", resume: "继续播放了音乐",
      play_now: `点播了《${echo.card.song?.name}》`,
      queue_add: `把《${echo.card.song?.name}》加到了${position === "next" ? "下一首" : "队尾"}`,
    };
    assert.equal(echo.card.label, expectedLabel[action]);
  }
  await post("settings", { allowControl: false, allowPlaylists: false });
  assert.equal((await get("login/status")).json().allowControl, false);
  const { frames, echo } = await turn("off", "custom:mock", "music");
  assert.doesNotMatch(sent.at(-1), /music_(?:queue_add|skip|pause|resume|play_now)/);
  assert.match(sent.at(-1), /music_send/);
  assert.equal(frames.some(f => f.type === "player_command"), false);
  assert.equal(echo.card, undefined);
});

test("一起听加入、播放上报、结束和世界书分类走现有登录边界", async () => {
  const played = { songId: 71, name: "夜航", artists: "乐队", playing: true, updatedAt: Date.now() };
  const joined = (await post("room/join", { now: played })).json();
  assert.match(joined.id, /^[a-f\d-]{36}$/);
  assert.deepEqual((await get("room")).json(), joined);
  assert.equal((await post("now", { ...played, roomId: joined.id })).json().roomId, joined.id);
  assert.equal((await post("room/end", { id: "bad" })).statusCode, 400);
  assert.equal((await post("room/end", { id: joined.id })).json().id, "");
  await service.room.flush();
  assert.equal(summaries, 1);
  const worldbooks = (await app.inject({ url: "/api/worldbooks", headers: { cookie } })).json();
  assert.equal(worldbooks.books[0].category, "音乐记忆");
  assert.deepEqual(worldbooks.books[0].entries[0].keys, ["那首歌", "夜航", "乐队"]);
  assert.match(worldbooks.books[0].entries[0].content, /听了夜航/);
});

test("一起听把无时间轴的整首歌词和当前句送进实际聊天请求", async t => {
  let prompt = "";
  t.mock.method(global, "fetch", async (_url, options) => {
    prompt = JSON.stringify(JSON.parse(options.body).messages);
    return Response.json({ choices: [{ message: { content: "听到了。" } }] });
  });
  const result = await app.inject({
    method: "POST", url: "/api/chat", headers: { cookie, origin },
    payload: { room: "music", modelConnection: "custom:mock", model: "mock", streamFormat: "ndjson",
      messages: [{ role: "user", text: "唱到哪里了？" }],
      musicNow: { songId: 71, name: "夜航", artists: "乐队", playing: true, updatedAt: Date.now(),
        currentLyric: "月光", lyrics: "[ar:乐队]\n[00:00]夜风\n[00:02][00:05]月光\n[00:09]回家\n" + "长".repeat(4900) + "超出上限" } },
  });
  assert.equal(result.statusCode, 200, result.body);
  assert.match(prompt, /夜航.*乐队.*正唱到：月光/);
  assert.match(prompt, /整首歌词.*夜风.*月光.*回家/);
  assert.doesNotMatch(prompt, /\[ar:|\[00:|超出上限/);
  assert.ok((prompt.match(/长/g) || []).length <= 4000);
  const cold = (await service.turnContext("music", {
    songId: 702, name: "另一首歌", artists: "乐队", positionMs: 1500, playing: true, updatedAt: Date.now(),
  })).hint;
  assert.match(cold, /正唱到：夜风/);
  assert.match(cold, /整首歌词[^\n]*\n夜风/);
});

test("一起听识别心跳或聊天快照中的切歌，迟到的上报不会把曲目切回去", async () => {
  const night = { songId: 71, name: "夜航", artists: "乐队", playing: true, updatedAt: Date.now() - 100 };
  const moon = { ...night, songId: 72, name: "月光", artists: "歌手", playing: false, updatedAt: night.updatedAt + 1 };
  const { id: roomId } = (await post("room/join", { now: night })).json();
  try {
    await post("now", { ...night, roomId });
    const first = (await service.turnContext("music", { ...night, roomId })).hint;
    assert.match(first, /夜航.*乐队/);
    assert.doesNotMatch(first, /刚切歌/);
    await post("now", { ...moon, roomId });
    await post("now", { ...night, roomId });
    const next = (await service.turnContext("music", null)).hint;
    assert.match(next, /已暂停《月光》.*歌手/);
    assert.match(next, /刚切歌：现在是《月光》/);
    assert.doesNotMatch((await service.turnContext("music", { ...moon, roomId })).hint, /刚切歌/);
    const sunrise = { ...moon, roomId, songId: 73, name: "日出", updatedAt: moon.updatedAt + 1 };
    assert.match((await service.turnContext("music", sunrise)).hint, /刚切歌：现在是《日出》/);
    assert.match((await service.turnContext("music", { ...moon, roomId })).hint, /已暂停《日出》/);
  } finally {
    await post("room/end", { id: roomId });
    await service.room.flush();
  }
});

test("附件元资料在聊天刷新后保留，原文件与抽取正文没有写进聊天历史", async t => {
  t.mock.method(global, "fetch", async () =>
    Response.json({ choices: [{ message: { content: "收到文件了。" } }] }));
  const name = "长文件名测试.zip";
  const result = await app.inject({
    method: "POST", url: "/api/chat", headers: { cookie, origin },
    payload: { modelConnection: "custom:mock", model: "mock", streamFormat: "ndjson", ids: { user: "fixture-attachment" },
      messages: [{ role: "user", text: "【附件：长文件名测试.zip（仅文件名）】",
        attachmentMeta: { text: "", files: [{ name, bytes: 100022, chars: 0, text: "临时正文", raw: "binary" }] } }] },
  });
  assert.equal(result.statusCode, 200, result.body);
  const { messages } = (await app.inject({ url: "/api/chat/history", headers: { cookie } })).json();
  const entry = messages.find(m => m.id === "fixture-attachment");
  assert.equal(entry.text, "");
  assert.deepEqual(entry.files, [{ name, bytes: 100022, chars: 0 }]);
});

test("退出后清除凭据和播放记录", async () => {
  assert.equal((await post("logout")).statusCode, 200);
  assert.equal((await get("login/status")).json().loggedIn, false);
  assert.equal(JSON.parse(await readFile(path.join(directory, "music-now.json"))), null);
  assert.equal(await service.context(), "");
});
