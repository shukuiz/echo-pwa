// 使用本地运行的前端和浏览器工具，所有 /api 与 /eapi 请求都在浏览器内拦截。
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.ECHO_PLAYWRIGHT || "playwright");

const origin = new URL(process.env.ECHO_SHOT_ORIGIN || "http://127.0.0.1:3000");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));
const output = path.resolve("docs/screens/erbian");
const title = "海边小镇的最后一班渡轮";
const paragraphs = ["风吹过码头，一封信从邮袋里滑了出来。", "摆渡的人拾起信，看见信封背面画着一只小船。", "船头的灯亮着。他把信放回去，等着下一阵风。"];

// MPEG-1 Layer III, 128 kbps, 44.1 kHz, mono. Zero spectral coefficients encode silence.
const frame = Buffer.alloc(417);
Buffer.from([0xff, 0xfb, 0x90, 0xc0]).copy(frame);
const clip = Buffer.concat(Array(640).fill(frame));

async function main() {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.ECHO_BROWSER });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
      isMobile: true, hasTouch: true, serviceWorkers: "block", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("echo-seen-version", "0.34.0");
      localStorage.setItem("echo-auth-verified", String(Date.now()));
    });
    const tts = [], text = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      const resource = url.pathname.replace(/^\/(?:eapi|api)\//, "");
      if (resource === url.pathname) return url.origin === origin.origin ? route.continue() : route.abort();
      if (resource === "erbian/context") return route.fulfill({ json: {
        character: "祂", self: "她", card: "说话轻声，常讲小事。", connection: "验收模型",
        voice: { configured: true, voiceId: "test", cacheKey: "mock", presets: [] },
      } });
      if (resource === "erbian/text") {
        text.push(route.request().postDataJSON());
        return route.fulfill({ json: { text: "雪山脚下的旅店\n\n(laughs)木门开着。\n\n门前停着一只纸船。" } });
      }
      if (resource === "erbian/tts") {
        const paragraph = route.request().postDataJSON().text;
        const failOnce = paragraph === paragraphs[1] && !tts.includes(paragraph);
        tts.push(paragraph);
        if (failOnce) return route.fulfill({ status: 502, json: { message: "模拟一次分段失败" } });
        return route.fulfill({ body: clip, contentType: "audio/mpeg" });
      }
      if (resource === "auth/session") return route.fulfill({ json: { authenticated: true } });
      return route.fulfill({ status: 404, json: {} });
    });
    const button = name => page.getByRole("button", { name, exact: true });
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(output, name + ".png"), animations: "disabled" });
    };
    await page.goto(new URL("/erbian", origin).href);
    await page.getByRole("button", { name: /读我的/ }).click();
    await page.getByLabel("标题").fill(title);
    await page.getByLabel("正文").fill(paragraphs.join("\n\n"));
    await button("看看再读").click();
    await page.getByRole("switch", { name: "祂的开场和收尾" }).uncheck();
    assert.equal(text.length + tts.length, 0);
    await shot("3_看看再读");
    await button("开始朗读").click();
    await button("暂停").waitFor();
    await button("下一段").click();
    await button("重试本段").click();
    await button("暂停").waitFor();
    await button("暂停").click();
    assert.deepEqual(tts.slice(0, 3), [paragraphs[0], paragraphs[1], paragraphs[1]]);
    assert.equal(await page.locator(".erbian-player__transcript [aria-current]").innerText(), paragraphs[1]);
    await shot("4_播放页");
    await button("关闭播放页").click();
    await button("返回").click();
    await page.getByRole("button", { name: /随机拼一个/ }).click();
    await button("锁定主题").click();
    const row = page.locator(".eb-mix-row").first().locator(".eb-value");
    const locked = await row.textContent();
    await button("全部换").click();
    assert.equal(await row.textContent(), locked);
    await shot("2_随机拼");
    await button("扩写成完整故事").click();
    assert.equal(text.length, 0);
    await button("确认调用").click();
    await page.getByRole("heading", { name: "雪山脚下的旅店" }).waitFor();
    assert.equal(text.length, 1);
    assert.ok(!/\(laughs\)/.test(await page.locator(".eb-preview").innerText()));
    await button("返回").click();
    await shot("1_听");
    await button("书架").click();
    await shot("5_书架");
    await button("设置").click();
    await shot("6_设置");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
