import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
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
    "/song/url/v1": { data: [{ url: "http://m7.music.126.net/song.mp3" }] },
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
  service = createMusic({ dir: directory, request });
  app = Fastify();
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: directory });
  await app.register(route, { secured, service });
  await app.register(chatRoute, { secured, musicService: service });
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
  assert.deepEqual(status, { loggedIn: false, nickname: "", avatar: "", vip: false, aware: true, allowPlaylists: false });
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
  assert.deepEqual((await get("login/status")).json(), { loggedIn: true, nickname: "她", avatar: "https://p1.music.126.net/a", vip: true, aware: true, allowPlaylists: false });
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
  for (const level of ["", "standard", "higher", "exhigher", "lossless"]) {
    assert.equal((await get("song/url/v1?id=71" + (level ? "&level=" + level : ""))).json().url, "https://m7.music.126.net/song.mp3");
    assert.equal(calls.at(-1).body.level, level || "exhigher");
  }
  assert.equal((await get("song/url/v1?id=71&level=nope")).statusCode, 400);
  assert.deepEqual((await post("like", { id: 71, like: false })).json(), { ok: true });
  assert.equal(calls.at(-1).body.like, "false");
  assert.deepEqual((await get("likelist")).json(), [71]);
  assert.equal((await post("share", { id: 71 })).json().card.type, "song");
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
test("退出后清除凭据和播放记录", async () => {
  assert.equal((await post("logout")).statusCode, 200);
  assert.equal((await get("login/status")).json().loggedIn, false);
  assert.equal(JSON.parse(await readFile(path.join(directory, "music-now.json"))), null);
  assert.equal(await service.context(), "");
});
