// 先启动本地前端，再用 Playwright 的请求拦截提供可复现的测试数据。
const { mkdir } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = require(process.env.ECHO_PLAYWRIGHT || "playwright");
const origin = process.env.ECHO_SHOT_ORIGIN || "http://127.0.0.1:3000";

async function main() {
  const { presetCatalog } = await import("../backend/src/preset-catalog.js");
  const { defaultEntries } = await import("../backend/src/prompt-preset-default.js");
  const builtins = presetCatalog.map(({ id, section }) => ({ id, section, enabled: true }));
  const entries = [
    builtins[0], ...defaultEntries.filter(entry => entry.section === "opening"), ...builtins.filter(entry => entry.section === "opening").slice(1),
    ...defaultEntries.filter(entry => entry.section === "tail"), ...builtins.filter(entry => entry.section === "tail"),
  ];
  const presets = [
    { id: "living-v2", name: "活人感 v2", connections: [], entries },
    { id: "quiet", name: "祂的日常", connections: [], entries: builtins },
  ];
  const state = { revision: 0, selectedId: null, presets, catalog: presetCatalog };
  const fixtureText = { manual: "祂用自己的话和她说说现在的日子。", aboutUs: "你们约好雨天一起听歌。", today: "今天下雨。", now: "【现在】\n2026-12-05 星期六 21:05" };
  const browser = await chromium.launch({ executablePath: process.env.ECHO_BROWSER });
  const output = join(__dirname, "../docs/arch/shots");

  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      deviceScaleFactor: 1, serviceWorkers: "block", colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("echo-seen-version", "0.28.1"));
    await page.route("**/api/**", async route => {
      const request = route.request();
      const resource = new URL(request.url()).pathname;
      const headers = {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
      };
      const json = (data, status = 200) => route.fulfill({ json: data, status, headers });
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (resource === "/api/auth/session") return json({ authenticated: true });
      if (resource === "/api/prompt-presets") {
        if (route.request().method() === "PUT") {
          const { selectedId, presets } = route.request().postDataJSON();
          Object.assign(state, { selectedId, presets, revision: state.revision + 1 });
        }
        return json(state);
      }
      if (resource === "/api/prompt-presets/preview") {
        const selected = state.presets.find(preset => preset.id === state.selectedId);
        const source = selected?.entries ?? builtins;
        const parts = source.map(entry => ({ ...entry, role: entry.role ?? "system", content: entry.content ?? fixtureText[entry.id] ?? "" }))
          .filter(entry => entry.content);
        return json({
          channel: "api", openingCount: 1, builtins: fixtureText, sources: [["manual", "v2-1"], ["$latest"]],
          sections: { opening: parts.filter(part => part.section === "opening"), tail: parts.filter(part => part.section === "tail") },
          messages: [{ role: "system", content: fixtureText.manual }, { role: "user", content: "你现在在做什么？" }],
        });
      }
      if (resource === "/api/chat/history") return json({ messages: [], windowId: "w-test" });
      return json({ message: "测试中没有这个资源" }, 404);
    });
    await mkdir(output, { recursive: true });
    async function shot(name, fullPage = false) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(output, `preset-${name}.png`), animations: "disabled", fullPage });
    }
    await page.goto(origin + "/preset");
    await page.getByText("未启用预设").waitFor();
    await page.getByRole("button", { name: "切换" }).click();
    await page.getByRole("dialog", { name: "我的预设" }).getByRole("button", { name: /^活人感 v2.*7 条/ }).click();
    await page.getByRole("button", { name: "② 说话的质地", exact: true }).waitFor();
    await shot("list", true);

    await page.getByRole("button", { name: "切换" }).click();
    await page.getByRole("button", { name: "活人感 v2的菜单" }).click();
    await shot("manage");
    await page.getByRole("dialog", { name: "我的预设" }).getByRole("button", { name: "关闭", exact: true }).click();

    await page.getByRole("button", { name: "② 说话的质地", exact: true }).click();
    await page.getByRole("dialog", { name: "编辑条目" }).waitFor();
    await shot("edit");
    await page.getByRole("button", { name: "取消", exact: true }).click();

    await page.getByRole("button", { name: "预览发送", exact: true }).click();
    await page.getByRole("dialog", { name: "预览发送" }).getByText(/祂的说明书 · ① 底色/).waitFor();
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
