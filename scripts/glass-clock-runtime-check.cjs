// npm run build && npm run start -- -p 3100
// ECHO_PLAYWRIGHT and ECHO_BROWSER can point to local Playwright and Chromium installations.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.ECHO_PLAYWRIGHT || "playwright");

const url = new URL("/?glassdebug", process.env.ECHO_URL || "http://localhost:3100");
const output = process.env.ECHO_CLOCK_SCREENSHOTS || "/tmp/echo-clock-check";
const fontPath = "/fonts/oswald-digits.woff2";
const legacy = {
  v: 1,
  theme: "glass",
  items: [{
    id: "w-old-clock", kind: "w", type: "glassclock", size: "m", bg: "glass", page: 0,
    glassClock: {
      size: 100, stretch: 1.9, width: .78, weight: "bold", spacing: 0, align: "center", hours: 24,
      date: true, decoration: "✿", refract: 55, tint: 35, shine: 70, dispersion: true,
    },
  }],
};

async function capture(browser, name, settings) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true,
    timezoneId: "UTC", serviceWorkers: "block",
  });
  try {
    await context.route("**/api/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/auth/session") return route.fulfill({ json: { authenticated: true } });
      if (pathname === "/api/beauty") return route.fulfill({ json: { beauty: null, savedAt: 0 } });
      return route.fulfill({ status: 503, json: {} });
    });
    if (settings) await context.addInitScript((data) => {
      localStorage.setItem("echo-beauty-v1", JSON.stringify(data));
    }, settings);

    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.clock.setFixedTime(new Date("2026-12-02T13:46:00Z"));
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let fontResponse;
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === fontPath) fontResponse = response;
    });
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /知道啦/ }).click();

    const clock = page.locator(".desk-home .it.desk-clock");
    if (!settings) {
      assert.equal(await clock.count(), 0, "全新桌面没有预置玻璃时钟");
      await page.locator('.it[data-id="w-cal"]').click({ delay: 650 });
      await page.getByRole("button", { name: "＋ 添加", exact: true }).click();
      await page.getByRole("button", { name: "添加玻璃时钟", exact: true }).click();
      await page.locator(".desk-edit-bar").getByRole("button", { name: "完成" }).click();
    }

    const digits = clock.locator(".glass-clock-digits");
    await digits.locator(".glass-clock-glyph").first().waitFor({ state: "attached" });
    assert.equal(fontResponse?.status(), 200);
    assert.equal((await fontResponse.body()).toString("ascii", 0, 4), "wOF2");
    assert.equal(await digits.getAttribute("aria-label"), settings ? "13:46" : "1:46");
    const appearance = await digits.evaluate((element) => ({
      font: getComputedStyle(element.querySelector(".glass-clock-glyph")).fontFamily,
      face: Array.from(document.fonts).find((font) => font.family.includes("Echo Clock Oswald"))?.status,
      frost: getComputedStyle(element).getPropertyValue("--clock-frost").trim(),
      tint: getComputedStyle(element).getPropertyValue("--clock-tint").trim(),
      dots: Array.from(element.querySelectorAll(".glass-clock-dot"), (dot) => dot.getBoundingClientRect().toJSON()),
    }));
    assert.match(appearance.font, /Echo Clock Oswald/);
    assert.equal(appearance.face, "loaded");
    assert.equal(appearance.frost, "0.6");
    assert.equal(appearance.tint, "28%");
    assert.equal(appearance.dots.length, 2);
    for (const dot of appearance.dots) assert.ok(dot.width > 0 && dot.width < 18 && dot.width === dot.height);
    if (settings) assert.match(await clock.locator(".glass-clock-date").innerText(), /✿/);

    await clock.locator("[data-clock-gl]").waitFor({ state: "visible" });
    assert.equal(await clock.locator(".glass-clock-fallback").evaluate((el) => getComputedStyle(el).visibility), "hidden");
    await clock.screenshot({ path: path.join(output, `${name}-webgl.png`) });

    await page.evaluate(() => window.__echoGlass.gl.getExtension("WEBGL_lose_context").loseContext());
    await page.locator("html.nog").waitFor({ state: "attached" });
    await clock.locator(".glass-clock-glyph").first().waitFor({ state: "visible" });
    await clock.screenshot({ path: path.join(output, `${name}-css.png`) });
    assert.deepEqual(errors, []);
    console.log(`${name} ${settings ? "13:46" : "1:46"} · Oswald 200 · WebGL/CSS · ${output}`);
  } finally {
    await context.close();
  }
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.ECHO_BROWSER,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  try {
    await capture(browser, "fresh");
    await capture(browser, "legacy", legacy);
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
