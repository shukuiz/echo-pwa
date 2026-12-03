// Run after the production build. All account, catalogue, chat and audio requests are fixtures.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");

// node scripts/music-shots.cjs --room [/tmp/room-shots]
const roomShots = process.argv.includes("--room");
const output = process.argv.slice(2).find(arg => arg !== "--room") || (roomShots ? "/tmp/room-shots" : "/tmp/music-shots");
const origin = process.env.ECHO_URL || "http://127.0.0.1:3190";
const root = path.resolve(__dirname, "..");
const fixtureHost = "https://music-fixture.invalid";
const makeSong = (id, name, artists, art) => ({
  id, name, artists, album: "夜航", cover: origin + "/wallpapers/" + art + ".jpg", durationMs: 198000,
});
const songs = [makeSong(71, "蓝色房间", "Echo 乐队", "desktop-photo"), makeSong(72, "海边来信", "白沙", "desktop")];
const playlists = ["我喜欢的音乐", "玫瑰收藏", "晚安之前"].map((name, i) => ({
  id: i + 1, name, cover: songs[i % 2].cover, count: [328, 28, 19][i], favorite: i === 0,
}));
function silentAudio() {
  const rate = 8000, samples = 198 * rate;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(samples, 40);
  return wav;
}
async function capture() {
  const { chromium } = require(process.env.ECHO_PLAYWRIGHT || "playwright");
  const url = new URL(origin);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "使用本地生产构建截图");
  const child = process.env.ECHO_URL ? null : spawn(process.execPath, [
    require.resolve("next/dist/bin/next"), "start", "-H", url.hostname, "-p", url.port,
  ], { cwd: root, stdio: "inherit" });
  let browser;
  try {
    for (let n = 0; !(await fetch(origin + "/music").then(r => r.ok).catch(() => false)); n++) {
      if (n > 60 || child && child.exitCode !== null) throw new Error("本地生产构建未启动");
      await delay(250);
    }
    browser = await chromium.launch({ executablePath: process.env.ECHO_BROWSER });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: "block" });
    const history = [{ id: "shared", role: "user", text: "睡前听这个", at: Date.now(), status: "done", card: { type: "song", ...songs[0] } },
      { id: "sent", role: "echo", text: "下一首换我挑。", at: Date.now(), status: "done", card: { type: "song", ...songs[1] } }];
    const at = Date.now();
    if (roomShots) history.push(
      { id: "room-me", room: "music", role: "user", text: "我把这首加到歌单里了。", at: at - 60000, status: "done" },
      { id: "room-echo", room: "music", role: "echo", text: "那我们就从这首开始。", at: at - 59000, status: "done" },
      { id: "room-song", room: "music", role: "echo", text: "", card: { type: "song", ...songs[0] }, at, status: "done" },
    );
    const json = {
      "/api/auth/session": { authenticated: true }, "/api/chat/history": { windowId: "sample", messages: history },
      "/api/chat/active": { generations: [] }, "/api/windows": { activeId: "sample", windows: [] },
      "/api/skills": { skills: [] }, "/api/memory": { memory: [], reminders: [] },
      "/api/music/login/status": { loggedIn: true, nickname: "她", vip: true, aware: true, allowPlaylists: roomShots, allowControl: true, timeZone: "Asia/Shanghai" },
      "/api/music/room/playlists": playlists.slice(1),
      "/api/music/history": songs.map((song, i) => {
        const startedAt = at - (i ? 86400000 : 60000);
        const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(startedAt);
        return { id: song.id, name: song.name, artist: song.artists, cover: song.cover, listenedSec: 198 - i * 42, startedAt, day };
      }),
      "/api/music/user/playlist": playlists, "/api/music/playlist/track/all": songs, "/api/music/likelist": [71],
      "/api/music/song/url/v1": { url: fixtureHost + "/song.wav" }, "/api/music/now": { ok: true },
      "/api/music/lyric": { original: "[00:00]灯影落在褪色的琴键上\n[01:00]月光落在我的窗边\n[01:20]房间里只剩纸页轻响", translation: "" },
    };
    const audio = silentAudio();
    await context.route("**/*", route => {
      const request = route.request(), target = new URL(request.url());
      if (target.origin === fixtureHost) {
        const range = /bytes=(\d+)-(\d*)/.exec(request.headers().range || "");
        if (!range) return route.fulfill({ contentType: "audio/wav", body: audio });
        const first = Number(range[1]), last = Math.min(range[2] ? Number(range[2]) : audio.length - 1, audio.length - 1);
        return route.fulfill({ status: 206, contentType: "audio/wav", headers: { "Content-Range": `bytes ${first}-${last}/${audio.length}`, "Accept-Ranges": "bytes" }, body: audio.subarray(first, last + 1) });
      }
      if (target.pathname.startsWith("/api/")) return Object.hasOwn(json, target.pathname) ?
        route.fulfill({ json: json[target.pathname], headers: { "Access-Control-Allow-Origin": "*" } }) : route.fulfill({ status: 404, json: {} });
      return target.origin === url.origin ? route.continue() : route.abort();
    });
    const version = (await fs.readFile(path.join(root, "lib/version.ts"), "utf8")).match(/APP_VERSION = "([^"]+)"/)[1];
    await context.addInitScript(value => {
      localStorage.setItem("echo-seen-version", value);
      localStorage.setItem("echo-beauty-v1", JSON.stringify({ items: [
        { id: "music-app", kind: "app", app: "music" },
        { id: "music-widget", kind: "w", type: "cloudmusic", size: "m", page: 0 },
      ] }));
    }, version);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await fs.mkdir(output, { recursive: true });
    await page.goto(origin + "/music");
    await page.getByText("玫瑰收藏", { exact: true }).waitFor();
    const nav = page.getByRole("navigation", { name: "音乐导航" });
    assert.deepEqual(await nav.getByRole("link").allTextContents(), ["音乐", "一起听", "我的"]);
    const { width, links } = await nav.evaluate(el => ({
      width: el.getBoundingClientRect().width,
      links: Array.from(el.querySelectorAll("a"), link => link.getBoundingClientRect().width),
    }));
    assert.equal(links.length, 3);
    assert.ok(links.every(linkWidth => Math.abs(linkWidth - width / 3) < 1));
    await page.locator(".cm-hero").getByRole("button", { name: "播放" }).click();
    const position = page.getByRole("slider", { name: "播放进度" });
    await position.waitFor();
    await page.waitForFunction(() => { const a = document.querySelector("audio"); return a && !a.paused && a.readyState >= 2; });
    await position.evaluate(input => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "62000");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.getByText("月光落在我的窗边", { exact: true }).waitFor();
    if (roomShots) {
      await page.getByRole("button", { name: "收起播放器" }).click();
      await page.getByRole("link", { name: "一起听", exact: true }).click();
      await page.getByText("那我们就从这首开始。", { exact: true }).waitFor();
      assert.equal(await page.getByText("睡前听这个", { exact: true }).count(), 0);
      await page.screenshot({ path: path.join(output, "01-together.png") });
      for (const route of ["/music?tab=chat", "/music?view=chat", "/music/chat"]) {
        await page.goto(origin + route);
        assert.equal(page.url(), origin + "/music?view=together");
        await page.getByRole("log", { name: "一起听房间消息" }).waitFor();
      }
      for (const [file, route, text] of [
        ["02-perspective", "/music?view=perspective", "玫瑰收藏"],
        ["03-room-style", "/music/room-style", "我的预设"],
        ["04-color", "/music/room-style?view=color", "应用颜色"],
        ["05-export", "/music/room-style?view=export", "导出 ZIP"],
      ]) {
        await page.goto(origin + route);
        await page.getByText(text, { exact: true }).first().waitFor();
        await page.screenshot({ path: path.join(output, file + ".png") });
      }
      assert.deepEqual(errors, []);
      return;
    }
    await page.screenshot({ path: path.join(output, "02-player.png") });
    const element = await page.locator("audio").elementHandle();
    const sourceChanges = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/music/song/url/v1") sourceChanges.push(request.url());
    });
    await element.evaluate(el => {
      el.dataset.reloads = "0";
      el.addEventListener("loadstart", () => { el.dataset.reloads = String(+el.dataset.reloads + 1); });
    });
    const checkPlayer = async paused => {
      const state = await element.evaluate(el => ({
        same: el === document.querySelector("audio"), paused: el.paused, time: el.currentTime, loads: el.dataset.reloads,
      }));
      assert.equal(state.same, true);
      assert.equal(state.loads, "0");
      assert.equal(state.paused, paused);
      assert.ok(state.time >= 62);
      assert.deepEqual(sourceChanges, []);
      return state.time;
    };
    await page.getByRole("button", { name: "收起播放器" }).click();
    await page.getByText("玫瑰收藏", { exact: true }).waitFor();
    await page.locator(".cm-mini").getByRole("button", { name: "暂停" }).waitFor();
    await page.screenshot({ path: path.join(output, "01-home.png") });
    await nav.getByRole("link", { name: "我的" }).click();
    await page.getByRole("button", { name: "设置" }).click();
    await page.getByRole("button", { name: "夜蓝" }).click();
    assert.equal(await page.locator(".ios-back").evaluate(el => getComputedStyle(el).color), "rgb(74, 99, 128)");
    await nav.getByRole("link", { name: "音乐", exact: true }).click();
    assert.equal(await page.locator(".cm-hero img").evaluate(el => getComputedStyle(el).filter), "none");
    await checkPlayer(false);
    await page.getByRole("link", { name: "桌面", exact: true }).click();
    await page.getByRole("button", { name: "音乐", exact: true }).click();
    await page.locator(".cm-mini").getByRole("button", { name: "暂停" }).click();
    const pausedAt = await checkPlayer(true);
    await page.getByRole("link", { name: "桌面", exact: true }).click();
    await page.locator(".cm-widget strong").tap();
    await nav.waitFor();
    assert.equal(await checkPlayer(true), pausedAt);
    await page.locator(".cm-mini").getByRole("button", { name: "播放" }).click();
    await page.getByRole("link", { name: "桌面", exact: true }).click();
    await page.getByRole("navigation", { name: "常用应用" }).getByRole("button", { name: "聊天", exact: true }).click();
    await page.getByRole("button", { name: "播放 海边来信" }).waitFor();
    await page.locator(".cm-chat-pill").waitFor();
    await page.screenshot({ path: path.join(output, "03-chat.png") });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (child && child.exitCode === null) { const done = once(child, "exit"); child.kill(); await done; }
  }
}
capture().catch(error => { console.error(error.message); process.exitCode = 1; });
