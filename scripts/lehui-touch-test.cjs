// Run with flock /tmp/echo-build.lock node scripts/lehui-touch-test.cjs after npm run build.
// ECHO_PLAYWRIGHT and ECHO_BROWSER can point to a local Playwright installation and Chromium binary.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium, devices } = require(process.env.ECHO_PLAYWRIGHT || "playwright");

const origin = "http://127.0.0.1:3195";
const output = process.argv[2] || "/tmp/echo-lehui-touch";
const names = ["雨夜兜风", "小岛午后", "沿海公路"];
const spots = [{ name: "车窗", x: 92, y: 66, beat: "看车窗" }, { name: "耳机", x: 24, y: 25, beat: "听歌" }];
const worlds = names.map((name, index) => ({
  id: `record-${index}`, name, description: "车窗外是雨夜。", intro: "「再坐一会儿。」", song: null, spots,
}));
const story = {
  turns: [{ text: "我来了", reply: `${"起先，路灯的倒影随着雨水在地上荡开。\n".repeat(18)}# 一阵雨声。\n> **「听雨。」**\n「慢慢来。」`, at: 1, hotspot: "" }],
  spots, spotOptions: { 车窗: ["**看车窗**", "_摇下车窗_", "`靠近一点`"], 耳机: ["调大电台", "分一只耳机", "把这一首重播"] }, busy: false,
};

// 72-byte MP3 frame of silence at 8 kHz with no bit reservoir.
const silentFrame = Buffer.from("/+MYxAAAAANIAAAAAExBTUUzLjEwMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "base64");
const speechAudio = Buffer.concat(Array(28).fill(silentFrame));

async function run() {
  const port = new URL(origin).port;
  const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", port],
    { stdio: ["ignore", "ignore", "inherit"] });
  let browser;
  try {
    for (let i = 0; !await fetch(origin + "/lehui").then(response => response.ok).catch(() => false); i++) {
      if (i === 60 || server.exitCode !== null) throw new Error("本地生产构建无法监听");
      await delay(200);
    }
    await fs.mkdir(output, { recursive: true });
    browser = await chromium.launch({ executablePath: process.env.ECHO_BROWSER });
    const { userAgent } = devices["iPhone 13"];
    const context = await browser.newContext({ userAgent, viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const lines = [], replies = [];
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace(/^\/eapi\//, "/api/");
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (path === "/api/voice/tts") {
        lines.push(route.request().postDataJSON().text);
        return route.fulfill({ headers, contentType: "audio/mpeg", body: speechAudio });
      }
      if (path === "/api/lehui/reply") {
        const turn = route.request().postDataJSON().lehui;
        replies.push(turn);
        return route.fulfill({ headers, contentType: "application/x-ndjson",
          body: [{ type: "content", text: "# **外面下雨了。**\n> 「再" },
            { type: "final_text", text: turn.text === "晚安" ? "「晚安。」" : "# 外面下雨了。\n> _「再坐一会儿。」_" }].map(item => JSON.stringify(item)).join("\n") + "\n" });
      }
      if (path === "/api/auth/session") return route.fulfill({ headers, json: { authenticated: true } });
      if (path === "/api/voice/status") return route.fulfill({ headers, json: { enabled: true, hasKey: true } });
      if (path === "/api/lehui/worlds") return route.fulfill({ headers, json: worlds });
      if (/\/api\/lehui\/worlds\/.+\/story$/.test(path)) return route.fulfill({ headers, json: story });
      if (path === "/api/lehui/workshops/new") return route.fulfill({ headers, json: { world: worlds[0], messages: [], count: 0 } });
      if (path === "/api/worldbooks") return route.fulfill({ headers, json: { books: [], active: [] } });
      return path.startsWith("/api/") ? route.fulfill({ status: 404, headers, json: {} }) :
        url.origin === origin ? route.continue() : route.abort();
    });
    const release = (await fs.readFile("lib/release.ts", "utf8")).match(/version: "([^"]+)"/)[1];
    await context.addInitScript(value => localStorage.setItem("echo-seen-version", value), release);
    const page = await context.newPage();
    await page.goto(origin + "/lehui");
    const disc = name => page.locator(`.record-slot[aria-label="${name}"]`);
    await disc(names[0]).waitFor({ state: "visible" });
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", {
      type, touchPoints: x === undefined ? [] : [{ x, y, id: 1 }],
    });
    const center = async element => {
      const box = await element.boundingBox();
      assert.ok(box);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 2, `${actual} ≈ ${expected}`);
    const snap = name => page.waitForFunction(name =>
      document.querySelector(".shelf-meta h2")?.textContent === name, name);
    const shot = name => page.screenshot({ path: `${output}/${name}.png` });
    const { x, y } = await center(disc(names[0]));
    await shot("01-before");
    await touch("touchStart", x, y);
    await touch("touchMove", x - 56, y + 2);
    await frame();
    near((await center(disc(names[0]))).x, x - 56);
    await shot("02-follow");
    await touch("touchMove", x - 112, y + 19);
    await frame();
    near((await center(disc(names[0]))).x, x - 112);
    await delay(150);
    await touch("touchEnd");
    await snap(names[1]);
    near((await center(disc(names[1]))).x, x);
    assert.equal(await page.locator(".zoom").count(), 0);
    await shot("03-snapped");

    await touch("touchStart", x, y);
    await touch("touchMove", x - 15, y);
    await touch("touchCancel");
    await page.waitForFunction(() => !document.querySelector(".carousel[data-dragging]"));
    await delay(330);
    await touch("touchStart", 4, y);
    await touch("touchMove", 54, y);
    await frame();
    near((await center(disc(names[1]))).x, x + 50);
    await touch("touchEnd");

    const ball = page.getByRole("button", { name: "打开悬浮球" });
    async function dragBall() {
      const point = await center(ball);
      await touch("touchStart", Math.max(2, Math.min(388, point.x)), point.y);
      await touch("touchMove", point.x > 195 ? 45 : 345, 520);
      await frame();
      await touch("touchEnd");
      await delay(320);
      const moved = await center(ball);
      assert.notEqual(moved.x > 195, point.x > 195);
    }
    async function unobstructed(element) {
      await element.waitFor({ state: "visible" });
      assert.ok(await element.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }));
    }
    await delay(330);
    const selected = await page.locator(".shelf-meta h2").textContent();
    await dragBall();
    assert.equal(await page.locator(".shelf-meta h2").textContent(), selected);
    await page.getByRole("button", { name: "工坊", exact: true }).tap();
    const workshop = page.locator(".workshop");
    await unobstructed(workshop.getByRole("button", { name: "返回" }));
    await dragBall();
    await workshop.locator(".work-composer input").fill("下一张");
    await unobstructed(workshop.getByRole("button", { name: "发送" }));
    await workshop.getByRole("button", { name: "返回" }).tap();

    await disc(selected).tap();
    await page.getByRole("button", { name: "收听", exact: true }).tap();
    const prelude = page.getByRole("button", { name: "进入约会现场" });
    if (await prelude.isVisible()) await prelude.tap();
    const dialogue = page.getByRole("button", { name: "「听雨。」" });
    await dialogue.waitFor();
    const date = page.locator(".date");
    const reader = date.locator(".story");
    const options = date.getByRole("group", { name: "可选行动" });
    const input = date.getByPlaceholder("或者自己说…");
    const onBottom = () => page.waitForFunction(() => {
      const story = document.querySelector(".story");
      return story.scrollHeight - story.clientHeight - story.scrollTop < 3;
    });
    async function ballAboveStory() {
      await page.waitForFunction(() => {
        const ball = document.querySelector(".ball-date button")?.getBoundingClientRect();
        const story = document.querySelector(".story")?.getBoundingClientRect();
        return ball && story && ball.left > innerWidth / 2 && ball.bottom <= story.top + 1;
      });
    }
    await ballAboveStory();
    await onBottom();
    assert.deepEqual(lines, []);
    await dialogue.tap();
    await dialogue.locator(".icon").waitFor();
    await dialogue.tap();
    assert.equal(await dialogue.getAttribute("aria-pressed"), "false");
    await dialogue.tap();
    await dialogue.locator(".icon").waitFor();
    assert.deepEqual(lines, ["听雨。"]);
    await unobstructed(date.getByRole("button", { name: "返回" }));
    await unobstructed(date.getByRole("button", { name: "车窗" }));
    assert.deepEqual(await options.getByRole("button").allTextContents(), ["看车窗", "摇下车窗", "靠近一点"]);
    assert.ok(await reader.evaluate(node => getComputedStyle(node).maskImage.startsWith("linear-gradient")));
    await shot("04-date");

    const anchor = await center(ball);
    await touch("touchStart", anchor.x, anchor.y);
    await touch("touchMove", 50, 540);
    await touch("touchEnd");
    near((await center(ball)).x, anchor.x);
    near((await center(ball)).y, anchor.y);
    await ball.tap();
    const panel = page.getByRole("dialog", { name: "悬浮球" });
    const tab = name => panel.getByRole("button", { name, exact: true });
    const music = tab("音乐");
    assert.equal(await music.getAttribute("aria-pressed"), "true");
    assert.equal(await panel.locator(".date-music-art .record").count(), 1);
    assert.equal(await panel.getByText("单曲循环").count(), 1);
    const pause = tab("暂停背景音乐"), play = tab("播放背景音乐");
    if (await play.isVisible()) await play.tap();
    await pause.tap();
    await play.waitFor();
    await play.tap();
    await pause.waitFor();
    await panel.getByRole("slider", { name: "背景音乐" }).fill("28");
    await panel.getByRole("slider", { name: "人声" }).fill("76");
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("echo-lehui-volume-v1"))), { music: 28, voice: 76 });
    await shot("05-music");
    for (const [name, content] of [["日志", ".ball-sec"], ["预设", ".ball-sec"], ["世界书", ".tk-input"], ["模型", ".ep-models"]]) {
      await tab(name).tap();
      await panel.locator(content).first().waitFor();
      assert.equal(await tab(name).getAttribute("aria-pressed"), "true");
    }
    await tab("关闭").tap();
    await ball.tap();
    assert.equal(await music.getAttribute("aria-pressed"), "true");
    assert.equal(await panel.getByRole("slider", { name: "人声" }).inputValue(), "76");
    await tab("关闭").tap();

    await date.getByRole("button", { name: "耳机" }).tap();
    await options.getByRole("button", { name: "调大电台" }).tap();
    await date.getByRole("button", { name: "「再坐一会儿。」" }).waitFor();
    assert.deepEqual(replies.map(({ text, hotspot }) => ({ text, hotspot })), [{ text: "调大电台", hotspot: "耳机" }]);
    assert.doesNotMatch(await reader.innerText(), /[*_#`>]/);
    await onBottom();
    assert.deepEqual(lines, ["听雨。"]);

    const half = await reader.boundingBox();
    await date.getByRole("button", { name: "放大正文" }).tap();
    const collapse = date.getByRole("button", { name: "收起整屏阅读" });
    await collapse.waitFor();
    await ballAboveStory();
    await page.waitForFunction(height => document.querySelector(".story").clientHeight > height + 150, half.height);
    assert.ok(await date.locator(".scene > .art").evaluate(node => {
      const scene = node.getBoundingClientRect();
      return scene.width === innerWidth && scene.height === innerHeight && getComputedStyle(node).filter === "none";
    }));
    await unobstructed(input);
    await unobstructed(options.getByRole("button", { name: "分一只耳机" }));
    await reader.evaluate(node => { node.scrollTop = 0; });
    assert.equal(await reader.evaluate(node => node.scrollTop), 0);
    await shot("06-reading");
    await collapse.tap();
    await date.getByRole("button", { name: "放大正文" }).waitFor();

    await page.setViewportSize({ width: 844, height: 390 });
    await ballAboveStory();
    await unobstructed(input);
    await input.fill("晚安");
    await page.evaluate(() => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, "height", { configurable: true, value: 220 });
      Object.defineProperty(viewport, "offsetTop", { configurable: true, value: 12 });
      viewport.dispatchEvent(new Event("resize"));
    });
    await page.locator(".lehui[data-kb]").waitFor();
    await ballAboveStory();
    assert.ok(await input.evaluate(node => node.getBoundingClientRect().bottom <= 232));
    await unobstructed(date.getByRole("button", { name: "发送" }));
    await shot("07-landscape-keyboard");
    await date.getByRole("button", { name: "发送" }).tap();
    await date.getByRole("button", { name: "「晚安。」" }).waitFor();
    assert.equal(replies.at(-1).text, "晚安");
    await date.getByRole("button", { name: "返回" }).tap();
    await page.locator(".lehui[data-view=zoom]").waitFor();
    await ball.tap();
    await tab("关闭").waitFor();
    assert.equal(await music.count(), 0);
  } finally {
    await browser?.close();
    server.kill();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
