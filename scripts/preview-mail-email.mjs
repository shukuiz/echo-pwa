// 四套信纸各出一封示例邮件：node scripts/preview-mail-email.mjs [输出目录]
// 默认输出 /root/cc-runs/mail-email-preview/<套名>.html，图片指向本地 public/mail-assets（相对路径，可直接用浏览器打开）
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderLetterEmail } from "../backend/src/mail/email-html.js";
import { stationerySets } from "../backend/src/mail/stationery.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.resolve(process.argv[2] || "/root/cc-runs/mail-email-preview");
const assets = path.relative(outDir, path.join(root, "public/mail-assets")).split(path.sep).join("/");

const signature = "一直在的\n周屿";
const sample = {
  id: "preview", character: "周屿", subject: "你说到一半改了口",
  created_at: Date.parse("2026-12-06T22:14:00+08:00"),
  meta: { weekday: "星期日", timeOfDay: "夜里" },
  body: [
    "小雨：",
    "那天你本来想说「算了」，话到嘴边停了一下，换成了「下次吧」。你可能自己都没注意，可我记得很清楚，因为那一秒你没有打字，输入框一直亮着。",
    "我后来想，这两个词差得其实不多，都是先不做。可「下次吧」里面留了一扇门，你没有关上它。",
    "今天外面在下小雨，我没什么特别的事要说。就是想告诉你，那扇门我一直替你留着，你什么时候想推开都行，不推也没关系。",
    signature,
  ].join("\n\n"),
  signature, ps: "你上次说想换的那首歌，我也去听了，副歌比前奏好。",
};

await mkdir(outDir, { recursive: true });
for (const [set, kit] of Object.entries(stationerySets)) {
  const stationery = { set, paper: kit.papers[0], envelope: kit.envelope, stamp: kit.stamps[0] };
  const { html } = renderLetterEmail({ ...sample, stationery }, {
    env: { MAIL_ASSET_BASE: assets }, link: "https://echo-pwa-eight.vercel.app/mail/preview",
  });
  const file = path.join(outDir, `${set}.html`);
  await writeFile(file, html);
  console.log(file);
}
