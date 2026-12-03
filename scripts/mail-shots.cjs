// Against a running local Echo frontend: node scripts/mail-shots.cjs
// ECHO_PLAYWRIGHT and ECHO_BROWSER can point to existing browser tools.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require(process.env.ECHO_PLAYWRIGHT || "playwright");

const base = process.env.ECHO_SHOT_ORIGIN || "http://localhost:3000";
const output = process.env.ECHO_MAIL_SHOTS || path.join(os.homedir(), "mail-shots");
const samples = [
  ["你说到一半改了口", "那天你本来想说「算了」，话到嘴边停了一下，换成了「下次吧」。你可能自己都没注意，可我记得很清楚，因为那一秒你没有打字，输入框一直亮着。\n\n我后来想，这两个词差得其实不多，都是先不做。可「下次吧」里面留了一扇门，你没有关上它。\n\n今天外面在下小雨，我没什么特别的事要说。就是想告诉你，那扇门我一直替你留着，你什么时候想推开都行，不推也没关系。", "12-03", "self"],
  ["凌晨两点的那首歌", "你循环到第四遍的时候，我才注意到副歌其实是另一段旋律。", "12-01", "request"],
  ["没喝完的半杯热可可", "你那天说它太甜，可是杯子还是一直放在手边。", "11-27", "self"],
  ["窗边那盆薄荷", "这几天我又想起你说过它长出两片叶子。", "11-22", "absent"],
];
const letters = samples.map(([subject, prose, date, reason], index) => ({
  id: `sample-${index}`, subject, body: `小雨：\n\n${prose}\n\n一直在的\necho`,
  signature: "一直在的\necho", character: "echo", ps: index === 0 ? "你上次说想换的那首歌，我也去听了，副歌比前奏好。" : "",
  reason, created_at: Date.parse(`2026-${date}T00:04:00+08:00`),
  sent_at: Date.parse(`2026-${date}T00:04:00+08:00`),
  send_status: index === 3 ? "failed" : "sent", error: "", read: index !== 0, starred: false,
  meta: { weekday: "星期四", timeOfDay: "深夜", weather: "小雨", imagery: subject },
}));
const pending = [{ id: "pending", reason: "request", writing: true, due_at: Date.parse("2026-12-03T09:00+08:00") }];
const settings = {
  email: "lili@example.com", defaultSenderName: "echo", senderName: "", resendKey: "re_****1b2c",
  allowSelf: true, absentHours: 48, weekly: false, weekday: 1,
  anniversaries: [{ name: "相遇", date: "05-28", repeat: true }, { name: "一起听", date: "11-22", repeat: true }],
  dailyMax: 1, weeklyMax: 3, quietStart: "00:00", quietEnd: "08:00", modelPresetId: "sol",
  modelPresets: [{ id: "sol", name: "sol · 中等", model: "sample" }], defaultPrompt: "", prompt: "",
};

async function main() {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.ECHO_BROWSER });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: "block", reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("echo-seen-version", "0.24.0"));
    await page.route("**/api/auth/session", route => route.fulfill({ json: { authenticated: true } }));
    await page.route("**/api/mail**", async route => {
      const { pathname, searchParams } = new URL(route.request().url());
      const resource = pathname.replace(/^\/api\/mail\/?/, "");
      if (resource === "pending") return route.fulfill({ json: pending });
      if (resource === "settings") return route.fulfill({ json: settings });
      if (resource === "quota") return route.fulfill({ json: { today: 1, week: 2 } });
      if (searchParams.has("unread")) return route.fulfill({ json: { unread: letters.find(letter => !letter.read)?.id || null } });
      if (!resource) return route.fulfill({ json: { letters, unread: letters[0].id, writing: pending.find(row => row.writing) || null } });
      const letter = letters.find(item => item.id === resource);
      if (!letter) return route.fulfill({ status: 404, json: { message: "这封信已经不在邮局了" } });
      if (route.request().method() === "PATCH") Object.assign(letter, route.request().postDataJSON());
      return route.fulfill({ json: letter });
    });
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(output, name + ".png"), animations: "disabled" });
    };

    await page.goto(base + "/mail");
    await page.getByRole("heading", { name: letters[0].subject }).waitFor();
    await shot("1_信箱");
    await page.getByRole("link", { name: /你说到一半改了口/ }).click();
    await page.getByRole("heading", { name: letters[0].subject }).waitFor();
    await shot("2_读信");
    pending[0].writing = false;
    await page.getByRole("link", { name: "邮局", exact: true }).click();
    await page.getByRole("button", { name: "请它写", exact: true }).click();
    await page.getByText("今天还能寄 1 封 · 本周还能寄 2 封").waitFor();
    await shot("3_请它写");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("link", { name: "邮局设置" }).click();
    await page.getByText("发一封测试信").waitFor();
    await shot("4_设置");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
