import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatEmail } from "../src/mail/delivery.js";
import { DEFAULT_ASSET_BASE, emailEnvelopes, emailPapers, renderLetterEmail } from "../src/mail/email-html.js";
import { stationeryOf, stationerySets } from "../src/mail/stationery.js";

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");
const letter = {
  id: "letter-1", subject: "窗边的灯", character: "周屿", signature: "一直在的\n周屿", ps: "",
  body: "小雨：\n\n我记得窗边的灯。\n\n第二段，<b>不执行</b>。\n\n一直在的\n周屿",
  created_at: Date.parse("2026-12-06T22:14:00+08:00"), meta: { weekday: "星期日", timeOfDay: "夜里" },
};
const images = html => [...html.matchAll(/<img [^>]*>/g)].map(match => match[0]);
const assetUrls = html => [...html.matchAll(/(?:src="|background="|url\(')([^"']+)/g)].map(match => match[1]);

test("邮件按这封信存下的信纸 / 信封 / 邮票出图，图片都在 public/mail-assets 里", () => {
  const stationery = { set: "lace", paper: "lace-pearl", envelope: "kraft", stamp: "cool-whale" };
  const { html } = formatEmail({ ...letter, stationery }, {});
  const urls = assetUrls(html);
  assert.ok(urls.every(url => url.startsWith(`${DEFAULT_ASSET_BASE}/`)));
  assert.ok(urls.some(url => url.includes("/lace/top.png")));
  assert.ok(urls.some(url => url.includes("/lace/paper.png")));
  assert.ok(urls.some(url => url.includes("/lace/rule.png")));
  assert.ok(urls.some(url => url.includes("/cool/stamp-whale.png")));
  assert.match(html, new RegExp(`bgcolor="${emailPapers["lace-pearl"].bg}"`));
  assert.match(html, new RegExp(`bgcolor="${emailEnvelopes.kraft.bg}"`));
  for (const tag of images(html)) assert.match(tag, /width="\d+" height="\d+" alt="[^"]*"/);
  assert.match(html, /十二月六日 · 星期日 · 夜里/);
  assert.match(html, /text-indent:0">小雨：/);
  assert.match(html, /text-indent:2em">第二段，&lt;b&gt;不执行&lt;\/b&gt;。/);
  assert.match(html, /text-align:right">一直在的<br>周屿/);
  assert.match(html, /<meta name="color-scheme" content="light only">/);
  assert.doesNotMatch(html, /<svg|@font-face|@keyframes|animation:/);
  // 属性值里不能混进双引号：每个属性结束后只能跟空格、> 或 />
  assert.doesNotMatch(html, /\s[a-z-]+="[^"]*"[^\s>/]/);
  assert.match(html, /font-family:'Songti SC','STSong','Noto Serif SC',serif/);

  // 每一套、每一种信纸和邮票引用到的图都已生成
  for (const [set, kit] of Object.entries(stationerySets)) for (const paper of kit.papers) for (const stamp of kit.stamps) {
    const { html: one } = renderLetterEmail({ ...letter, stationery: { set, paper, envelope: kit.envelope, stamp } }, { env: { MAIL_ASSET_BASE: "/x" } });
    for (const url of assetUrls(one)) assert.ok(existsSync(path.join(publicDir, "mail-assets", url.slice(3))), url);
  }
});

test("老信没存信纸：按 id 固定分配，和 App 的 stationeryOf 同一规则", () => {
  const old = { ...letter, id: "2f6c1c56-old" };
  const kit = stationeryOf(old);
  assert.deepEqual(stationeryOf(old), kit);
  // 与 lib/stationery.ts 相同的 FNV-1a 哈希：固定样例锁死结果，防止两边规则跑偏
  assert.deepEqual(stationeryOf({ id: "abc" }), { set: "lace", paper: "lace-pearl", envelope: "lace", stamp: "lace-bow" });
  assert.deepEqual(stationeryOf({ id: "abc", stationery: { paper: "kraft-twine" } }),
    { set: "kraft", paper: "kraft-twine", envelope: "kraft", stamp: "kraft-horn" });
  const { html } = formatEmail(old, {});
  assert.ok(assetUrls(html).some(url => url.includes(`/${kit.set}/top.png`)));
  assert.match(html, new RegExp(`bgcolor="${emailPapers[kit.paper].bg}"`));
});

test("去掉图片（MAIL_ASSET_BASE=none 或客户端屏蔽）后 HTML 仍完整、纯色信纸可读", () => {
  const { html } = formatEmail({ ...letter, ps: "附言", stationery: { set: "cool", paper: "cool-airmail", envelope: "cool", stamp: "cool-plane" } },
    { MAIL_ASSET_BASE: "none", ECHO_AUTH_ORIGIN: "https://echo.example.com" });
  assert.equal(images(html).length, 0);
  assert.doesNotMatch(html, /background=|url\(/);
  for (const tag of ["table", "tr", "td", "p", "html", "body"]) {
    assert.equal((html.match(new RegExp(`<${tag}[ >]`, "g")) || []).length, (html.match(new RegExp(`</${tag}>`, "g")) || []).length, tag);
  }
  assert.match(html, /bgcolor="#edf2f7"/);
  assert.match(html, /我记得窗边的灯。/);
  assert.match(html, /航空 · AIR MAIL/);
  assert.match(html, /P\.S\.<\/span>附言/);
  assert.match(html, /https:\/\/echo.example.com\/mail\/letter-1/);
  // 带图的版本剥掉所有 <img> 和背景后，结构也一样完整
  const stripped = formatEmail(letter, {}).html.replace(/<img [^>]*>/g, "");
  for (const tag of ["table", "tr", "td"]) {
    assert.equal((stripped.match(new RegExp(`<${tag}[ >]`, "g")) || []).length, (stripped.match(new RegExp(`</${tag}>`, "g")) || []).length, tag);
  }
});

test("每种信纸的文字、日期颜色和信封外圈的链接对比度都 ≥ 4.5", () => {
  const luminance = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [id, { bg, ink, muted }] of Object.entries(emailPapers)) {
    assert.ok(ratio(ink, bg) >= 4.5, `${id} 正文 ${ratio(ink, bg).toFixed(2)}`);
    assert.ok(ratio(muted, bg) >= 4.5, `${id} 日期 ${ratio(muted, bg).toFixed(2)}`);
  }
  for (const [id, { bg, link }] of Object.entries(emailEnvelopes)) assert.ok(ratio(link, bg) >= 4.5, `${id} 链接 ${ratio(link, bg).toFixed(2)}`);
});
