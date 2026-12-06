// 寄到邮箱的那封信：按信纸 / 信封 / 邮票渲染成邮件 HTML
// 邮件客户端限制：只用 table + 内联 style，不用 SVG / web 字体 / 动画；<style> 只做增强，删掉也好看。
// 质感全靠 public/mail-assets/<套名>/ 下的 PNG（scripts/mail-assets/build.mjs 生成），图挂了退回纯色纸。
import { calendar } from "./rules.js";
import { stationeryOf } from "./stationery.js";

/** 改了图片就 +1：Gmail 会长期缓存同一个图片地址 */
export const ASSET_VERSION = 1;
export const DEFAULT_ASSET_BASE = "https://echo-pwa-eight.vercel.app/mail-assets";

// 写进 style="" 里，字体名只能用单引号
const SERIF = "'Songti SC','STSong','Noto Serif SC',serif";
const SANS = "-apple-system,'PingFang SC','Helvetica Neue',Arial,sans-serif";

/** 每种信纸的颜色：文字对纸色对比度都 ≥ 4.5（见测试） */
export const emailPapers = {
  "wenyi-ivory": { bg: "#fbf6ea", ink: "#3d3529", muted: "#6b5f4c", edge: "#e2d6bd" },
  "wenyi-petal": { bg: "#f8f1e3", ink: "#3d3529", muted: "#6b5d4c", edge: "#e2d3bb" },
  "kraft-lined": { bg: "#cfa878", ink: "#2e1c0e", muted: "#4a2f18", edge: "#b08757" },
  "kraft-twine": { bg: "#dcc096", ink: "#33200f", muted: "#55381e", edge: "#bc9a6a" },
  "cool-airmail": { bg: "#edf2f7", ink: "#263a4e", muted: "#4a637c", edge: "#c9d6e3" },
  "cool-mint": { bg: "#e7f3ef", ink: "#1f3d3a", muted: "#41665d", edge: "#bfdad2" },
  "lace-cream": { bg: "#fff6f1", ink: "#5b3b42", muted: "#845864", edge: "#efd2d8" },
  "lace-pearl": { bg: "#fdeff1", ink: "#5b3b42", muted: "#80535f", edge: "#edcad1" },
};
/** 信封决定信纸外面那一圈的颜色 */
export const emailEnvelopes = {
  wenyi: { bg: "#efe7d6", link: "#5f5443" },
  kraft: { bg: "#c39a6b", link: "#3a2412" },
  cool: { bg: "#e3eaf1", link: "#445d75" },
  lace: { bg: "#f8e7ea", link: "#7b4f5b" },
};
const decor = {
  wenyi: { top: [560, 64, "干花"], label: "" },
  kraft: { top: [560, 44, "麻绳与挂签"], label: "" },
  cool: { top: [560, 8, ""], bottom: [560, 8, ""], label: "航空 · AIR MAIL" },
  lace: { top: [560, 46, "蕾丝与珍珠"], bottom: [560, 22, ""], label: "" },
};
const stampNames = {
  "wenyi-daisy": "小雏菊", "wenyi-moon": "山间月", "kraft-horn": "邮号", "kraft-lighthouse": "灯塔",
  "cool-plane": "纸飞机", "cool-whale": "蓝鲸", "lace-bow": "蝴蝶结", "lace-rose": "玫瑰",
};

export const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const lines = value => escape(value).replace(/\n/g, "<br>");

function chinese(n) {
  const digits = "〇一二三四五六七八九";
  return n < 10 ? digits[n] : (n >= 20 ? digits[Math.floor(n / 10)] : "") + "十" + (n % 10 ? digits[n % 10] : "");
}
/** 「十二月六日 · 星期日 · 夜里」，和 App 信纸顶部一致 */
export function paperHeader(letter) {
  const at = letter.created_at;
  const day = calendar(at);
  const [, month, date] = day.date.split("-").map(Number);
  const meta = letter.meta || {};
  return [`${chinese(month)}月${chinese(date)}日`, meta.weekday || day.weekday, meta.timeOfDay || day.timeOfDay, meta.weather]
    .filter(Boolean).join(" · ");
}

/** 图片地址前缀；MAIL_ASSET_BASE=none 时整封信不带图（纯色信纸） */
export function assetBase(env = process.env) {
  const raw = env.MAIL_ASSET_BASE ?? DEFAULT_ASSET_BASE;
  if (/^(none|off|false|0)$/i.test(raw.trim())) return null;
  return (raw.trim() || DEFAULT_ASSET_BASE).replace(/\/+$/, "");
}

/** 正文分段：去掉末尾落款，空行分段（和 App 的 letterParagraphs 一样） */
export function splitLetter(letter) {
  const signature = letter.signature || "";
  const body = String(letter.body || "");
  const prose = signature && body.endsWith(signature) ? body.slice(0, -signature.length).trimEnd() : body;
  return { prose, signature, paragraphs: prose.trim().split(/\n[ \t]*\n+/).filter(Boolean) };
}

export function renderLetterEmail(letter, { env = process.env, link = "" } = {}) {
  const kit = stationeryOf(letter);
  const set = kit.paper.split("-")[0];
  const paper = emailPapers[kit.paper];
  const envelope = emailEnvelopes[kit.envelope] || emailEnvelopes[set];
  const art = decor[set];
  const base = assetBase(env);
  const src = file => {
    const url = `${base}/${file}`;
    return /^https?:/i.test(base) ? `${url}?v=${ASSET_VERSION}` : url;
  };
  const img = (file, [w, h, alt], style = "") => base
    ? `<img src="${escape(src(file))}" width="${w}" height="${h}" alt="${escape(alt)}" style="display:block;border:0;outline:none;text-decoration:none;${style}">`
    : "";
  const strip = (file, size) => base && size
    ? `<tr><td style="font-size:0;line-height:0;padding:0">${img(file, size, "width:100%;max-width:560px;height:auto;")}</td></tr>` : "";
  const background = file => base ? ` background="${escape(src(file))}"` : "";
  const backgroundStyle = (file, size) => base
    ? `background-image:url('${escape(src(file))}');background-repeat:repeat;${size ? `background-size:${size};` : ""}` : "";

  const { prose, signature, paragraphs } = splitLetter(letter);
  const salute = paragraphs.length > 1 && /^[^\n]{1,24}[:：，,]$/.test(paragraphs[0]);
  const text = `font-family:${SERIF};font-size:16px;line-height:32px;color:${paper.ink};`;
  const body = paragraphs.map((part, index) =>
    `<p style="margin:0;${text}text-indent:${index === 0 && salute ? "0" : "2em"}">${lines(part)}</p>`).join("\n");
  const sign = signature ? `<p style="margin:0;${text}text-align:right">${lines(signature)}</p>` : "";
  const ps = letter.ps ? `<tr><td style="padding:14px 0 0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-top:1px dashed ${paper.edge};padding-top:10px;font-family:${SERIF};font-size:15px;line-height:27px;color:${paper.muted}"><span style="font-family:${SANS};font-size:11px;letter-spacing:1px;font-weight:600;padding-right:4px">P.S.</span>${lines(letter.ps)}</td></tr></table>
</td></tr>` : "";
  const stampAlt = `邮票：${stampNames[kit.stamp] || "邮票"}`;
  const stamp = base
    ? img(`${kit.stamp.split("-")[0]}/stamp-${kit.stamp.split("-").slice(1).join("-")}.png`, [104, 84, stampAlt], `width:104px;height:84px;font-family:${SANS};font-size:11px;color:${paper.muted};`)
    : "";
  const label = art.label
    ? `<span style="font-family:${SANS};font-size:10px;line-height:14px;font-weight:700;letter-spacing:2px;color:${paper.muted}">${escape(art.label)}</span>` : "";
  const headRow = stamp || label ? `<tr><td style="padding:0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td valign="top" align="left" style="padding-top:10px">${label}</td>
<td width="104" valign="top" align="right" style="width:104px">${stamp}</td>
</tr></table></td></tr>` : "";
  const preheader = escape(Array.from(paragraphs[salute ? 1 : 0] || prose).slice(0, 60).join("").replace(/\s+/g, " "));
  const light = "color-scheme:light only;supported-color-schemes:light only;";

  const html = `<!doctype html>
<html lang="zh-CN" style="${light}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<title>${escape(letter.subject)}</title>
<style>
:root{color-scheme:light only;supported-color-schemes:light only}
body{margin:0;padding:0;-webkit-text-size-adjust:100%}
@media (max-width:480px){.ep-outer{padding:14px 8px 24px!important}.ep-pad{padding-left:20px!important;padding-right:20px!important}}
</style>
</head>
<body class="body" bgcolor="${envelope.bg}" style="margin:0;padding:0;background-color:${envelope.bg};${light}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${preheader}&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${envelope.bg}" style="background-color:${envelope.bg};${light}">
<tr><td align="center" class="ep-outer" style="padding:24px 12px 32px">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px">
<tr><td bgcolor="${paper.bg}"${background(`${set}/paper.png`)} style="background-color:${paper.bg};${backgroundStyle(`${set}/paper.png`, "150px 150px")}border:1px solid ${paper.edge};border-radius:4px;color:${paper.ink};${light}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
${strip(`${set}/top.png`, art.top)}
<tr><td class="ep-pad" style="padding:${art.top && base ? 8 : 22}px 28px 30px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
${headRow}
<tr><td align="center" style="padding:${headRow ? 4 : 8}px 0 0;font-family:${SERIF};font-size:12px;line-height:20px;letter-spacing:1px;color:${paper.muted}">${escape(paperHeader(letter))}</td></tr>
<tr><td align="center" style="padding:8px 0 18px;font-family:${SERIF};font-size:21px;line-height:30px;font-weight:400;letter-spacing:1px;color:${paper.ink}">${escape(letter.subject)}</td></tr>
<tr><td${background(`${set}/rule.png`)} style="${backgroundStyle(`${set}/rule.png`)}padding:0">
${body}
${sign}
</td></tr>
${ps}
</table>
</td></tr>
${strip(`${set}/bottom.png`, art.bottom)}
</table>
</td></tr>
${link ? `<tr><td align="center" style="padding:16px 0 0;font-family:${SANS};font-size:12px;line-height:18px"><a href="${escape(link)}" style="color:${envelope.link};text-decoration:underline">在 echo 里打开</a></td></tr>` : ""}
</table>
</td></tr>
</table>
</body>
</html>`;
  return { html, kit };
}
