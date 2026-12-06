// 生成邮件用的信纸装饰图：node scripts/mail-assets/build.mjs
// 输出 public/mail-assets/<套名>/*.png，图形和 App 里 components/mail/Stationery.tsx 的 SVG 同源。
// 零依赖：光栅化见 ./raster.mjs。改了图记得把 backend/src/mail/email-html.js 的 ASSET_VERSION +1（邮箱会缓存图片）。
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Canvas, R, S, T, chain, circle, ellipse, rect, rgba, hash2, tileNoise } from "./raster.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "public/mail-assets");

/* ---------------- 邮票（60×72 坐标，和 App 一致） ---------------- */
function stampArt(c, id, m) {
  const f = (d, color, o = {}) => c.fill(d, rgba(color, o.alpha ?? 1), { m, ...o });
  const s = (d, color, w, o = {}) => c.stroke(d, rgba(color, o.alpha ?? 1), w, { m, ...o });
  switch (id) {
    case "wenyi-daisy":
      f(rect(7, 7, 46, 50), "#e7ecdc");
      s("M30 56 C29 46 31 40 30 33", "#7d9468", 1.6);
      f("M30 46 C24 43 22 39 21 36 C26 37 29 40 30 44", "#8ea676");
      for (let i = 0; i < 10; i++) {
        const pm = chain(m, R(i * 36, 30, 30), T(0, -1));
        c.fill(ellipse(30, 22, 3, 8.5), rgba("#fffdf6"), { m: pm });
        c.stroke(ellipse(30, 22, 3, 8.5), rgba("#d9d3c2"), 0.5, { m: pm });
      }
      f(circle(30, 30, 5), "#e9b94a"); f(circle(29, 29, 1.6), "#f5d785");
      break;
    case "wenyi-moon": {
      const top = rgba("#c9bfd9"), bottom = rgba("#f3d6c4");
      c.fill(rect(7, 7, 46, 50), (x, y) => {
        const t = Math.min(1, Math.max(0, (y - c.oy - 7 * c.ks) / (50 * c.ks)));
        return top.map((v, k) => v + (bottom[k] - v) * t);
      }, { m });
      f(circle(39, 20, 6), "#fff8e8");
      f("M7 44 L18 32 L25 38 L34 27 L53 43 L53 57 L7 57Z", "#8f86a8");
      f("M7 50 L16 43 L27 49 L38 41 L53 50 L53 57 L7 57Z", "#665e80");
      break;
    }
    case "kraft-horn":
      f(rect(7, 7, 46, 50), "#d8b98c");
      s(circle(26, 30, 9), "#5b3a22", 3);
      f("M33 25 L45 18 L47 34 L35 31Z", "#5b3a22");
      s("M14 34 L18 30", "#5b3a22", 3);
      s("M10 50 H50", "#5b3a22", 0.8, { dash: [2, 2] });
      break;
    case "kraft-lighthouse":
      f(rect(7, 7, 46, 50), "#e6d2ab");
      f("M30 18 L18 12 L18 24Z M30 18 L44 11 L44 25Z", "#f4e6b8", { alpha: 0.9 });
      f("M26 20 H34 L36 48 H24Z", "#f6efe2");
      f("M25.6 26 H34.4 L34.9 33 H25.1Z M24.7 39 H35.3 L35.8 46 H24.2Z", "#a8492f");
      f(rect(27, 15, 6, 5), "#5b3a22"); f("M26 15 L30 11 L34 15Z", "#a8492f");
      f("M7 48 Q14 45 20 48 T33 48 T46 48 T53 47 V57 H7Z", "#7d8f8c");
      break;
    case "cool-plane":
      f(rect(7, 7, 46, 50), "#dce8f1");
      s("M11 49 Q22 44 24 37", "#7c9bbb", 1, { dash: [2, 2.5] });
      f("M22 36 L49 16 L34 44 L30 35Z", "#ffffff"); s("M22 36 L49 16 L34 44 L30 35Z", "#5e7fa3", 1);
      f("M30 35 L49 16 L27 40Z", "#c4d6e6"); s("M30 35 L49 16 L27 40Z", "#5e7fa3", 1);
      f(circle(16, 17, 3), "#ffffff", { alpha: 0.8 }); f(circle(20, 16, 4), "#ffffff", { alpha: 0.8 });
      break;
    case "cool-whale":
      f(rect(7, 7, 46, 50), "#cfe5e3");
      f("M7 44 Q17 40 27 44 T53 43 V57 H7Z", "#9cc8c4");
      f("M14 36 C14 27 24 23 33 25 C40 26 44 30 46 27 L50 22 L49 31 C47 36 42 40 32 40 C22 41 14 40 14 36Z", "#4f7c9a");
      s("M16 37 C24 39 34 39 42 35", "#dcecf2", 1.4);
      f(circle(21, 31, 1.2), "#ffffff");
      s("M22 22 C21 18 18 16 16 16 M22 22 C23 18 26 16 28 16", "#6fa3c0", 1.4);
      break;
    case "lace-bow":
      f(rect(7, 7, 46, 50), "#fbe2e6");
      for (let i = 0; i < 5; i++) { f(circle(12 + i * 9, 13, 1.5), "#ffffff"); s(circle(12 + i * 9, 13, 1.5), "#e8bcc4", 0.5); }
      for (const d of ["M30 31 C22 22 13 24 14 31 C15 38 23 37 30 31Z M30 31 C38 22 47 24 46 31 C45 38 37 37 30 31Z"]) { f(d, "#e7a3b1"); s(d, "#c9798b", 1); }
      for (const d of ["M28 33 L22 49 L26 47 L28 51Z M32 33 L38 49 L34 47 L32 51Z"]) { f(d, "#e7a3b1"); s(d, "#c9798b", 0.8); }
      f(circle(30, 31, 3.4), "#d88b9c");
      break;
    default: // lace-rose
      f(rect(7, 7, 46, 50), "#fdeef0");
      s("M30 40 C26 46 22 50 18 53 M30 40 C32 47 34 51 36 54", "#7f9e78", 1.3);
      f("M24 47 C18 46 16 43 15 40 C20 40 23 43 24 47Z M34 47 C40 45 42 42 43 39 C38 39 35 42 34 47Z", "#94b48b");
      f(circle(30, 28, 11), "#e88d9f");
      s("M30 28 m-7 0 a7 7 0 1 1 7 7 a5 5 0 1 1 -5 -6 a3 3 0 1 1 3 3", "#b9566e", 1.3);
  }
  s(rect(7, 7, 46, 50), "#000000", 0.6, { alpha: 0.13 });
}

/** 一枚贴好的邮票：齿孔白边 + 投影 + 图案，右下压一枚邮戳 */
function stampImage(id, set) {
  const W = 104, H = 84;
  const ink = { wenyi: "#7a5a4a", kraft: "#3f2a18", cool: "#3d566e", lace: "#a0596b" }[set];
  const k = 52 / 60, ox = W - 52 - 4, oy = 4, m = chain(T(ox, oy), S(k));
  const paper = new Canvas(W, H);
  paper.ks = k; paper.oy = oy;
  paper.fill(rect(0, 0, 60, 72), rgba("#fffdf8"), { m });
  for (let x = 3; x <= 57; x += 6) { paper.erase(circle(x, 0, 2.2), { m }); paper.erase(circle(x, 72, 2.2), { m }); }
  for (let y = 3; y <= 69; y += 6) { paper.erase(circle(0, y, 2.2), { m }); paper.erase(circle(60, y, 2.2), { m }); }
  const shadow = new Canvas(W, H).draw(paper, { tint: [0.24, 0.17, 0.1] }).blur(1.1);
  stampArt(paper, id, m);
  // 面值那一行：两道细线代替文字（图片里不放字）
  paper.stroke("M22 64.5 H38", rgba("#6b5f52", 0.55), 1.1, { m });
  const c = new Canvas(W, H).draw(shadow, { dy: 1, alpha: 0.35 }).draw(paper);
  postmark(c, ox + 2, oy + 50, ink);
  return c;
}

/** 邮戳：双圈 + 中间日期栏 + 右侧波浪线，带点油墨颗粒 */
function postmark(c, x, y, color) {
  const m = chain(T(x, y), R(-12));
  const ink = rgba(color, 0.72), o = { m, grain: 0.55 };
  c.stroke(circle(0, 0, 21), ink, 1.4, o);
  c.stroke(circle(0, 0, 16), ink, 0.8, o);
  c.stroke("M-15 -4.5 H15 M-15 4.5 H15", ink, 0.9, o);
  for (const dx of [-8, -3, 2, 7]) c.stroke(`M${dx} -1.6 h2.4 M${dx} 1.6 h2.4`, ink, 0.9, o);
  c.stroke("M-9 -10 h18 M-6 10.5 h12", ink, 1.2, o);
  c.stroke("M24 -8 q8 -4 16 0 t16 0 t16 0 M24 0 q8 -4 16 0 t16 0 t16 0 M24 8 q8 -4 16 0 t16 0 t16 0", ink, 1.2, o);
}

/* ---------------- 信纸纹理（可平铺、透明，叠在纯色底上） ---------------- */
function paperTile(set) {
  const N = 150, c = new Canvas(N, N);
  const ink = { wenyi: "#5a4a32", kraft: "#3a2210", cool: "#3f5870", lace: "#8a5562" }[set];
  const light = rgba("#ffffff"), dark = rgba(ink);
  c.shade((x, y, u, v) => {
    if (set === "kraft") {
      // 长纤维：横向拉长的噪声 + 浅色碎屑
      const fiber = tileNoise(u, v, 18, 120, 3) * 0.55 + tileNoise(u, v, 40, 260, 5) * 0.45;
      const cloud = tileNoise(u, v, 4, 4, 8) * 0.6 + tileNoise(u, v, 12, 12, 9) * 0.4;
      const speck = hash2(Math.floor(u * 300), Math.floor(v * 300), 11);
      if (speck > 0.993) return [...light.slice(0, 3), 0.3];
      if (speck < 0.003) return [...dark.slice(0, 3), 0.3];
      const a = Math.max(0, fiber - 0.6) * 0.45 + Math.max(0, cloud - 0.5) * 0.22;
      return [...dark.slice(0, 3), Math.round(a * 40) / 40];
    }
    const cloud = tileNoise(u, v, 5, 5, 2) * 0.55 + tileNoise(u, v, 15, 15, 4) * 0.3 + tileNoise(u, v, 50, 50, 6) * 0.15;
    const speck = hash2(Math.floor(u * 300), Math.floor(v * 300), 7);
    if (speck > 0.996) return [...dark.slice(0, 3), 0.16];
    if (speck < 0.004) return [...light.slice(0, 3), 0.5];
    const a = Math.max(0, cloud - 0.52) * 0.22;
    return [...dark.slice(0, 3), Math.round(a * 48) / 48];
  });
  return c;
}

/** 横格：1x 原尺寸（不依赖 background-size），32px 一行，底部一条线 */
function ruleTile(color, alpha) {
  const c = new Canvas(8, 32, 1);
  c.fill(rect(0, 31, 8, 1), rgba(color, alpha));
  return c;
}

/* ---------------- 顶部装饰（560 宽） ---------------- */
function sprig(c, m, color, strength = 1) {
  const col = rgba(color, 0.85 * strength);
  c.stroke("M60 158 C58 120 64 80 56 30", col, 1.4, { m });
  for (const [x, y, d] of [[58, 120, -1], [60, 100, 1], [58, 80, -1], [58, 60, 1], [57, 44, -1]]) {
    const leaf = `M${x} ${y} c${d * 14} -4 ${d * 22} -14 ${d * 24} -24 c${-d * 12} 2 ${-d * 20} 10 ${-d * 24} 24`;
    c.fill(leaf, rgba(color, 0.3 * strength), { m });
    c.stroke(leaf, col, 1, { m });
  }
  for (let i = 0; i < 6; i++) c.fill(ellipse(56, 20, 4, 9), rgba(color, 0.42 * strength), { m: chain(m, R(i * 60, 56, 28)) });
}

function wenyiTop() {
  const c = new Canvas(560, 64);
  const blob = (cx, cy, r, inner, outer) => (x, y) => {
    const d = Math.hypot(x - cx, (y - cy) * 1.3) / r;
    if (d >= 1) return null;
    const f = (1 - d) * (1 - d);
    return [...inner.slice(0, 3).map((v, k) => v + (outer[k] - v) * d), (inner[3] + (outer[3] - inner[3]) * d) * f];
  };
  c.shade(blob(505, 4, 120, rgba("#ccaac4", 0.55), rgba("#bed0b4", 0.4)));
  c.shade(blob(30, 8, 80, rgba("#e2b2aa", 0.4), rgba("#d6c496", 0.3)));
  sprig(c, chain(T(2, 44), R(64), S(0.5), T(-60, -158)), "#a8956b");
  sprig(c, chain(T(-4, 26), R(96), S(0.4), T(-60, -158)), "#b07f86", 0.95);
  sprig(c, chain(T(560, 40), R(-70), S(0.42), T(-60, -158)), "#a8956b", 0.8);
  for (const [x, y, r] of [[150, 18, 20], [196, 40, -30], [262, 12, 60], [330, 34, 10], [402, 16, -50], [448, 46, 35], [104, 50, 80]]) {
    c.fill(ellipse(x, y, 5, 2.6), rgba("#d9a3a8", 0.5), { m: R(r, x, y) });
  }
  return c;
}

function kraftTop() {
  const c = new Canvas(560, 44);
  const rope = "M-4 13 Q280 24 564 13";
  const shadow = new Canvas(560, 44).stroke(rope, rgba("#3c2410", 0.5), 5.5).blur(1.2);
  c.draw(shadow, { dy: 1.6, alpha: 0.6 });
  c.stroke(rope, rgba("#efe0bb"), 5);
  // 麻绳的拧纹：沿绳子每 4px 一道斜线
  for (let x = -2; x < 564; x += 4) {
    const t = (x + 4) / 568, y = 13 + 2 * t * (1 - t) * 11;
    c.stroke(`M${x - 1.6} ${y + 2.2} L${x + 1.6} ${y - 2.2}`, rgba("#b89a68", 0.75), 0.8);
  }
  // 蝴蝶结 + 一张挂签
  const knot = chain(T(120, 17));
  const loops = "M0 0 c-16 -14 -26 -2 -12 6 Z M0 0 c16 -14 26 -2 12 6 Z";
  c.draw(new Canvas(560, 44).stroke(loops, rgba("#3c2410", 0.45), 3, { m: knot }).blur(1), { dy: 1.4, alpha: 0.6 });
  c.stroke(loops, rgba("#ecdcb6"), 2.6, { m: knot });
  c.stroke(loops, rgba("#b89a68", 0.6), 0.6, { m: knot, dash: [1.5, 2] });
  c.stroke("M0 0 l-7 19 M0 0 l9 17", rgba("#ecdcb6"), 2.4, { m: knot });
  c.fill(circle(0, 0, 3), rgba("#d9c49a"), { m: knot });
  const tag = chain(T(150, 18), R(10));
  c.stroke("M-30 -1 Q-14 6 0 4", rgba("#d8c49a"), 1, { m: tag });
  const tagShape = "M-11 4 L0 -3 L11 4 L11 24 Q11 26 9 26 L-9 26 Q-11 26 -11 24Z";
  c.draw(new Canvas(560, 44).fill(tagShape, rgba("#3c2410", 0.45), { m: tag }).blur(1.2), { dy: 1.5, alpha: 0.6 });
  c.fill(tagShape, rgba("#f1e2c2"), { m: tag });
  c.stroke("M-8 7 L0 1.5 L8 7 V22.5 H-8Z", rgba("#a8492f", 0.55), 0.6, { m: tag, dash: [1.6, 1.4] });
  c.fill(circle(0, 3, 1.6), rgba("#b08458"), { m: tag });
  c.fill(circle(0, 15, 4.2), rgba("#a8492f", 0.75), { m: tag, grain: 0.4 });
  return c;
}

function airmailEdge() {
  const c = new Canvas(560, 8);
  for (let x = -16; x < 576; x += 30) {
    c.fill(`M${x} 8 L${x + 8} 0 H${x + 17} L${x + 9} 8Z`, rgba("#6f8fb3"));
    c.fill(`M${x + 15} 8 L${x + 23} 0 H${x + 32} L${x + 24} 8Z`, rgba("#8cc7b5"));
  }
  return c;
}

function laceBand(c, y0) {
  // 24×22 一片，和 App 的蕾丝 pattern 同形：上沿是直边，下面一个半圆，挖五个孔
  const n = Math.ceil(560 / 24) + 1, start = (560 - n * 24) / 2;
  for (let i = 0; i < n; i++) {
    const m = T(start + i * 24, y0);
    const d = "M0 0 H24 V10 A12 12 0 0 1 0 10Z M12 10 m-3.2 0 a3.2 3.2 0 1 0 6.4 0 a3.2 3.2 0 1 0 -6.4 0Z M4.5 4 m-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0Z M19.5 4 m-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0Z M12 17 m-1.3 0 a1.3 1.3 0 1 0 2.6 0 a1.3 1.3 0 1 0 -2.6 0Z";
    c.fill(d, rgba("#fffaf8"), { m, rule: "evenodd" });
    c.stroke(d, rgba("#e2bfc6"), 0.6, { m });
  }
}

function laceTop() {
  const c = new Canvas(560, 46);
  laceBand(c, 0);
  const pearl = (x, y, r) => {
    c.draw(new Canvas(560, 46).fill(circle(x, y, r), rgba("#8a5562", 0.4)).blur(0.8), { dy: 0.8, alpha: 0.5 });
    c.fill(circle(x, y, r), (px, py) => {
      const d = Math.min(1, Math.hypot(px - (x - r * 0.35), py - (y - r * 0.35)) / (r * 1.5));
      const a = rgba("#ffffff"), b = rgba("#ecd6da");
      return a.map((v, k) => v + (b[k] - v) * d);
    });
    c.stroke(circle(x, y, r), rgba("#dcbcc3"), 0.5);
  };
  for (let i = 0; i <= 26; i++) {
    const t = i / 26, x = 18 + t * 524, y = 26 + 14 * 4 * t * (1 - t);
    if (Math.abs(x - 280) < 30) continue;
    pearl(x, y, 3.4);
  }
  const bow = chain(T(250, 18));
  const wings = "M30 18 C20 4 6 8 8 18 C10 28 22 26 30 18Z M30 18 C40 4 54 8 52 18 C50 28 38 26 30 18Z";
  c.fill(wings, rgba("#efb8c3"), { m: bow }); c.stroke(wings, rgba("#d08796"), 1, { m: bow });
  c.stroke("M28 20 L20 27 M32 20 L40 27", rgba("#d08796"), 3, { m: bow });
  c.fill(circle(30, 18, 4), rgba("#fff4f6"), { m: bow }); c.stroke(circle(30, 18, 4), rgba("#d08796"), 1, { m: bow });
  return c;
}

function laceBottom() {
  const c = new Canvas(560, 22);
  laceBand(c, 0);
  return c.flipY();
}

/* ---------------- 输出 ---------------- */
const rules = { wenyi: ["#b0966e", 0.4], kraft: ["#5c3a1e", 0.36], cool: ["#5f7fa3", 0.32], lace: ["#d6a0ac", 0.5] };
const stamps = { wenyi: ["daisy", "moon"], kraft: ["horn", "lighthouse"], cool: ["plane", "whale"], lace: ["bow", "rose"] };
const tops = { wenyi: wenyiTop, kraft: kraftTop, cool: airmailEdge, lace: laceTop };

// MAIL_ASSETS_SHEET=/tmp/sheet：另外把每套图铺在纸色上拼一张总览，方便肉眼检查
const sheet = process.env.MAIL_ASSETS_SHEET;
const paperColor = { wenyi: "#fbf6ea", kraft: "#cfa878", cool: "#edf2f7", lace: "#fff6f1" };
const files = [];
for (const set of Object.keys(stamps)) {
  const dir = path.join(out, set);
  await mkdir(dir, { recursive: true });
  const parts = [];
  const emit = async (name, canvas, opts) => {
    parts.push(canvas);
    const png = canvas.png(opts);
    await writeFile(path.join(dir, name), png);
    files.push([`${set}/${name}`, `${canvas.W}×${canvas.H}`, `${(png.length / 1024).toFixed(1)}KB`]);
  };
  await emit("paper.png", paperTile(set));
  await emit("rule.png", ruleTile(...rules[set]));
  await emit("top.png", tops[set](), { levels: 64 });
  if (set === "cool") await emit("bottom.png", airmailEdge(), { levels: 64 });
  if (set === "lace") await emit("bottom.png", laceBottom(), { levels: 64 });
  for (const name of stamps[set]) await emit(`stamp-${name}.png`, stampImage(`${set}-${name}`, set), { levels: 64 });
  if (sheet) {
    const board = new Canvas(600, parts.reduce((h, p) => h + p.height + 12, 12));
    board.fill(rect(0, 0, 600, board.height), rgba(paperColor[set]));
    let y = 12;
    for (const part of parts) {
      const layer = new Canvas(600, board.height);
      layer.draw(part, { dx: 20, dy: y });
      board.draw(layer);
      y += part.height + 12;
    }
    await mkdir(sheet, { recursive: true });
    await writeFile(path.join(sheet, `${set}.png`), board.png());
  }
}
console.table(files);
