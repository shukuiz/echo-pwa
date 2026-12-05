// Run against a local frontend. All API responses and images here are synthetic.
const assert = require("node:assert/strict");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const playwright = require(process.env.ECHO_PLAYWRIGHT || "playwright");
const origin = process.env.ECHO_SHOT_ORIGIN || "http://127.0.0.1:3000";
const output = join(__dirname, "../.codex-runs/album-0.29.0/browser");

const at = new Date(2026, 11, 5, 20, 5).valueOf();
const image = (bg, fg) => "data:image/svg+xml;base64," + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" fill="${bg}"/><circle fill="${fg}" cx="32" cy="30" r="18"/><path stroke="${bg}" stroke-width="3" fill="none" d="M26 34q6 7 12 0"/></svg>`
).toString("base64");
const mine = image("#b28d7d", "#fae1cd");
const theirs = image("#35575d", "#a7c7be");
const photo = image("#76596c", "#ede3e6");
const messages = [
  { id: "u1", role: "user", text: "窗外开始下雨了。", at, status: "done" },
  { id: "u2", role: "user", text: "", at: at + 1000, status: "done", sticker: true, stickerLabel: { id: "pink", name: "雨滴", tags: [] } },
  { id: "e1", role: "echo", text: "Stay for a little while. [[tr:再坐一会儿吧。]]", at: at + 360_000, status: "done", innerVoice: "想把窗边的位置留给你。" },
  { id: "e2", role: "echo", text: "", at: at + 361_000, status: "done" },
  { id: "e3", role: "echo", text: "把窗边的灯也一起留下。", at: at + 362_000, status: "done", album: { picture: { id: "sample", caption: "窗边" } } },
];
const long = [...messages.slice(0, 3), ...Array.from({ length: 25 }, (_, i) => ({
  id: "long" + i, role: i % 2 ? "user" : "echo", status: "done", at: at + 360_000 + (i + 1) * 330_000,
  text: `第 ${i + 1} 条。 ` + "雨声敲打窗台。路灯把街道照得淡淡的。我们一起等末班车进站。".repeat(5),
})), { ...messages[4], id: "last", at: at + 9_000_000 }];

async function seed(page, rows) {
  await page.addInitScript(({ mine, theirs, rows }) => {
    localStorage.setItem("echo-seen-version", "0.29.0");
    localStorage.setItem("echo-pwa-state-v3", JSON.stringify({
      theme: "light", settings: { avatarMe: mine, avatarEcho: theirs, charName: "阿宁" }, messages: rows,
    }));
    localStorage.setItem("echo-beauty-v1", JSON.stringify({ chatWallpaper: { mode: "color", color: "#d9e8e5", dim: 0, blur: 0 } }));
    localStorage.setItem("echo-chat-css-v1", JSON.stringify({ draft: ".ec-page .ec-bubble[data-who=me] { background:#33574f!important;color:white!important; }" }));
    const open = indexedDB.open("echo-stickers", 2);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("library");
      open.result.createObjectStore("images");
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["library", "images"], "readwrite");
      const stickers = ["pink", "green"].map((id, i) => {
        const bytes = Uint8Array.from(atob([mine, theirs][i].split(",")[1]), char => char.charCodeAt(0)).buffer;
        const type = "image/svg+xml";
        tx.objectStore("images").put({ bytes, type }, [id, "original"]);
        return { id, name: i ? "青色雨滴" : "粉色雨滴", groupId: "rain", image: { size: bytes.byteLength, type } };
      });
      tx.objectStore("library").put({ byteStorage: true, catalogConfigured: true, stickers, messages: { e2: "green" },
        groups: [{ id: "rain", name: "雨景", echo: true }], preferences: { recommendations: false, stickerRate: "off", kaomojiRate: "off" } }, "state");
      tx.oncomplete = () => db.close();
    };
  }, { mine, theirs, rows });
}

async function main() {
  await mkdir(output, { recursive: true });
  const browser = await playwright[process.env.ECHO_SHOT_ENGINE || "chromium"].launch({
    executablePath: process.env.ECHO_BROWSER,
  });
  try {
    for (const [name, rows] of [["white", messages], ["room", messages], ["long", long]]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block" });
      await seed(page, rows);
      let uploaded;
      await page.route("**/api/**", route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
        const json = (data, status = 200) => route.fulfill({ json: data, status, headers });
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        if (path === "/api/auth/session") return json({ authenticated: true });
        if (path === "/api/chat/history") return json({ messages: rows, windowId: "test-window" });
        if (path === "/api/chat/active") return json({ generations: [] });
        if (path === "/api/skills") return json({ skills: [] });
        if (path === "/api/album/file/sample") return route.fulfill({ contentType: "image/svg+xml", body: Buffer.from(photo.split(",")[1], "base64"), headers });
        if (path === "/api/album/save" || path === "/api/album/batch") {
          const data = request.postDataJSON();
          uploaded = data.items ?? [data];
          return json(data.items ? { items: uploaded } : data);
        }
        return json({ message: "仅供截图测试" }, 404);
      });
      await page.goto(origin + "/chat");
      await page.locator(`#msg-${rows.at(-1).id} .ec-bubble`).click({ button: "right" });
      await page.getByRole("menuitem", { name: "截成图片" }).click();
      const panel = page.getByRole("dialog", { name: "截成图片" });
      if (name === "long") await panel.getByRole("button", { name: "最近 30 条" }).click();
      if (name === "room") await panel.getByRole("button", { name: "跟聊天室一样" }).click();
      if (name !== "long") {
        await panel.locator("[data-shot-row=u2] .ep-sticker-art img[src^='data:image/png']").waitFor();
        await panel.locator("[data-shot-row=e2] .ep-sticker-art img[src^='data:image/png']").waitFor();
        assert.equal(await panel.locator("[data-shot-row=u2] .ec-avatar.invisible").count(), 1);
        assert.equal(await panel.locator("[data-shot-row=u1] .ec-avatar[src^='data:image/png']").count(), 1);
        await panel.getByRole("switch", { name: "心声纸条" }).click();
      }
      await panel.getByRole("button", { name: "存到我的相册" }).click();
      await panel.waitFor({ state: "hidden" });
      assert.ok(uploaded?.length);
      if (name === "long") {
        assert.ok(uploaded.length > 1);
        assert.equal(uploaded.at(-1).chat.lastId, "last");
      }
      for (const [index, file] of uploaded.entries()) {
        const [type, base64] = file.dataUrl.split(",");
        assert.match(type, /^data:image\/png;base64$/);
        const png = Buffer.from(base64, "base64");
        assert.ok(png.readUInt32BE(20) <= 3200);
        assert.ok(png.length > 2000);
        await writeFile(join(output, `${name}-${index + 1}.png`), png);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
