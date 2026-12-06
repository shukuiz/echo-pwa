// 零依赖的小光栅器：SVG 路径 → 超采样遮罩 → 预乘 RGBA → PNG（zlib）
// 只为生成邮件装饰图用，够画邮票、花枝、蕾丝、麻绳这类小图。
import { deflateSync, crc32 } from "node:zlib";

const SS = 4; // 每个像素 4×4 个采样点

/* ---------------- 矩阵 ---------------- */
export const I = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const T = (x, y = 0) => [1, 0, 0, 1, x, y];
export const S = (x, y = x) => [x, 0, 0, y, 0, 0];
export function R(deg, cx = 0, cy = 0) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return mul(T(cx, cy), mul([c, s, -s, c, 0, 0], T(-cx, -cy)));
}
/** 依次套用：chain(A, B, C) 等同 SVG transform="A B C" */
export const chain = (...ms) => ms.reduce(mul, I);
const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/* ---------------- 路径解析 ---------------- */
function bezier(points, p0, p1, p2, p3, n = 20) {
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    points.push(p3
      ? [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]
      : [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
}

function arc(points, [x1, y1], rx, ry, phi, large, sweep, [x2, y2]) {
  if (!rx || !ry) return points.push([x2, y2]);
  rx = Math.abs(rx); ry = Math.abs(ry);
  const a = phi * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = c * dx + s * dy, yp = -s * dx + c * dy;
  const lambda = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  let k = Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  if (large === sweep) k = -k;
  const cxp = k * rx * yp / ry, cyp = -k * ry * xp / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = angle(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = angle((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(8, Math.ceil(Math.abs(dt) * 10));
  for (let i = 1; i <= n; i++) {
    const t = t1 + dt * i / n;
    points.push([cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c]);
  }
}

/** SVG path d → [{ pts, closed }] */
export function parse(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/g) || [];
  const subs = [];
  let i = 0, cmd = "", cur = [0, 0], start = [0, 0], sub = null, lastCtrl = null, lastCmd = "";
  const num = () => Number(tokens[i++]);
  const begin = p => { sub = { pts: [p], closed: false }; subs.push(sub); };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const pt = () => { const x = num(), y = num(); return rel ? [cur[0] + x, cur[1] + y] : [x, y]; };
    if (C === "Z") {
      if (sub) { sub.closed = true; cur = start; }
      sub = null; lastCmd = "Z"; continue;
    }
    if (!sub && C !== "M") begin(cur);
    if (C === "M") {
      cur = pt(); start = cur; begin(cur); cmd = rel ? "l" : "L";
    } else if (C === "L") { cur = pt(); sub.pts.push(cur); }
    else if (C === "H") { const x = num(); cur = [rel ? cur[0] + x : x, cur[1]]; sub.pts.push(cur); }
    else if (C === "V") { const y = num(); cur = [cur[0], rel ? cur[1] + y : y]; sub.pts.push(cur); }
    else if (C === "C" || C === "S") {
      const c1 = C === "S" ? (lastCtrl && /[CS]/.test(lastCmd) ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur) : pt();
      const c2 = pt(), end = pt();
      bezier(sub.pts, cur, c1, c2, end); lastCtrl = c2; cur = end;
    } else if (C === "Q" || C === "T") {
      const c1 = C === "T" ? (lastCtrl && /[QT]/.test(lastCmd) ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur) : pt();
      const end = pt();
      bezier(sub.pts, cur, c1, end, null); lastCtrl = c1; cur = end;
    } else if (C === "A") {
      const rx = num(), ry = num(), phi = num(), large = num(), sweep = num(), end = pt();
      arc(sub.pts, cur, rx, ry, phi, large, sweep, end); cur = end;
    } else throw new Error(`不支持的路径命令 ${cmd}`);
    lastCmd = C;
  }
  return subs;
}

/* 常用形状 */
export const circle = (cx, cy, r) => `M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
export const ellipse = (cx, cy, rx, ry) => `M${cx - rx} ${cy} a${rx} ${ry} 0 1 0 ${2 * rx} 0 a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
export const rect = (x, y, w, h) => `M${x} ${y} h${w} v${h} h${-w}Z`;

/* ---------------- 颜色 ---------------- */
export function rgba(hex, alpha = 1) {
  const h = hex.replace("#", "");
  const full = h.length <= 4 ? h.split("").map(c => c + c).join("") : h;
  const a = full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1;
  return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255, a * alpha];
}

/* ---------------- 噪声（可平铺） ---------------- */
export function hash2(x, y, seed = 0) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** 周期为 px × py 个格子的值噪声，u、v ∈ [0,1) 时无缝 */
export function tileNoise(u, v, px, py, seed) {
  const x = u * px, y = v * py, x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const at = (i, j) => hash2(((i % px) + px) % px, ((j % py) + py) % py, seed);
  const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/* ---------------- 画布 ---------------- */
export class Canvas {
  constructor(width, height, scale = 2) {
    this.width = width; this.height = height; this.scale = scale;
    this.W = Math.round(width * scale); this.H = Math.round(height * scale);
    this.px = new Float32Array(this.W * this.H * 4);
  }

  /** 设备坐标下的多边形 → 覆盖遮罩（bbox 内） */
  mask(polys, rule = "nonzero") {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const poly of polys) for (const [x, y] of poly) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    const bx = Math.max(0, Math.floor(x0)), by = Math.max(0, Math.floor(y0));
    const ex = Math.min(this.W, Math.ceil(x1) + 1), ey = Math.min(this.H, Math.ceil(y1) + 1);
    if (ex <= bx || ey <= by) return null;
    const mw = (ex - bx) * SS, mh = (ey - by) * SS;
    const bits = new Uint8Array(mw * mh);
    const fillOne = (group) => {
      const edges = [];
      for (const poly of group) for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a[0], a[1], b[0], b[1], 1] : [b[0], b[1], a[0], a[1], -1]);
      }
      const xs = [];
      for (let r = 0; r < mh; r++) {
        const y = by + (r + 0.5) / SS;
        xs.length = 0;
        for (const [ax, ay, bxx, byy, dir] of edges) if (y >= ay && y < byy) xs.push([ax + (y - ay) * (bxx - ax) / (byy - ay), dir]);
        if (xs.length < 2) continue;
        xs.sort((p, q) => p[0] - q[0]);
        let wind = 0;
        for (let k = 0; k < xs.length - 1; k++) {
          wind += rule === "evenodd" ? 1 : xs[k][1];
          const inside = rule === "evenodd" ? wind % 2 === 1 : wind !== 0;
          if (!inside) continue;
          const from = Math.max(0, Math.ceil((xs[k][0] - bx) * SS - 0.5));
          const to = Math.min(mw, Math.ceil((xs[k + 1][0] - bx) * SS - 0.5));
          bits.fill(1, r * mw + from, r * mw + Math.max(from, to));
        }
      }
    };
    // rule = "union"：每个多边形单独填，再取并集（描边用）
    if (rule === "union") for (const poly of polys) fillOne([poly]); else fillOne(polys);
    return { bx, by, ex, ey, mw, bits };
  }

  paint(m, color, { alpha = 1, grain = 0, erase = false } = {}) {
    if (!m) return;
    const { bx, by, ex, ey, mw, bits } = m;
    const fn = typeof color === "function" ? color : null;
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
      let cov = 0;
      const base = (y - by) * SS * mw + (x - bx) * SS;
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) cov += bits[base + j * mw + i];
      if (!cov) continue;
      cov /= SS * SS;
      if (grain) cov *= 1 - grain * hash2(x, y, 99);
      const o = (y * this.W + x) * 4, p = this.px;
      if (erase) { for (let k = 0; k < 4; k++) p[o + k] *= 1 - cov; continue; }
      const [r, g, b, a0] = fn ? fn((x + 0.5) / this.scale, (y + 0.5) / this.scale) : color;
      const a = a0 * alpha * cov;
      p[o] = r * a + p[o] * (1 - a); p[o + 1] = g * a + p[o + 1] * (1 - a);
      p[o + 2] = b * a + p[o + 2] * (1 - a); p[o + 3] = a + p[o + 3] * (1 - a);
    }
  }

  device(d, m) {
    const full = mul(S(this.scale), m);
    return (typeof d === "string" ? parse(d) : d).map(sub => ({ ...sub, pts: sub.pts.map(p => apply(full, p)) }));
  }

  fill(d, color, { m = I, rule = "nonzero", ...opts } = {}) {
    this.paint(this.mask(this.device(d, m).map(s => s.pts), rule), color, opts);
    return this;
  }

  erase(d, { m = I } = {}) { return this.fill(d, [0, 0, 0, 1], { m, erase: true }); }

  stroke(d, color, width, { m = I, dash, ...opts } = {}) {
    const hw = width * this.scale * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) / 2;
    const polys = [];
    const disc = ([x, y]) => {
      const n = Math.max(8, Math.ceil(hw * 3));
      polys.push(Array.from({ length: n }, (_, i) => [x + hw * Math.cos(i / n * 2 * Math.PI), y + hw * Math.sin(i / n * 2 * Math.PI)]));
    };
    for (const sub of this.device(d, m)) {
      const pts = sub.closed ? [...sub.pts, sub.pts[0]] : sub.pts;
      for (const line of dash ? dashed(pts, dash.map(v => v * this.scale)) : [pts]) {
        line.forEach(disc);
        for (let i = 0; i < line.length - 1; i++) {
          const [ax, ay] = line[i], [bx, by] = line[i + 1];
          const len = Math.hypot(bx - ax, by - ay);
          if (!len) continue;
          const nx = -(by - ay) / len * hw, ny = (bx - ax) / len * hw;
          polys.push([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]);
        }
      }
    }
    this.paint(this.mask(polys, "union"), color, opts);
    return this;
  }

  /** 逐像素着色：fn(x, y, u, v) → [r,g,b,a]（直通色），叠在上面 */
  shade(fn) {
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const c = fn((x + 0.5) / this.scale, (y + 0.5) / this.scale, (x + 0.5) / this.W, (y + 0.5) / this.H);
      if (!c || c[3] <= 0) continue;
      const o = (y * this.W + x) * 4, p = this.px, a = Math.min(1, c[3]);
      p[o] = c[0] * a + p[o] * (1 - a); p[o + 1] = c[1] * a + p[o + 1] * (1 - a);
      p[o + 2] = c[2] * a + p[o + 2] * (1 - a); p[o + 3] = a + p[o + 3] * (1 - a);
    }
    return this;
  }

  /** 把另一张同尺寸画布叠上来（可偏移，单位 1x 像素） */
  draw(other, { dx = 0, dy = 0, alpha = 1, tint } = {}) {
    const ox = Math.round(dx * this.scale), oy = Math.round(dy * this.scale);
    for (let y = 0; y < other.H; y++) for (let x = 0; x < other.W; x++) {
      const tx = x + ox, ty = y + oy;
      if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) continue;
      const s = (y * other.W + x) * 4, o = (ty * this.W + tx) * 4, q = other.px, p = this.px;
      const a = q[s + 3] * alpha;
      if (!a) continue;
      const [r, g, b] = tint ? tint.map(v => v * a) : [q[s] * alpha, q[s + 1] * alpha, q[s + 2] * alpha];
      p[o] = r + p[o] * (1 - a); p[o + 1] = g + p[o + 1] * (1 - a); p[o + 2] = b + p[o + 2] * (1 - a); p[o + 3] = a + p[o + 3] * (1 - a);
    }
    return this;
  }

  /** 三次盒式模糊近似高斯，radius 单位 1x 像素 */
  blur(radius) {
    const r = Math.max(1, Math.round(radius * this.scale)), { W, H } = this;
    const tmp = new Float32Array(this.px.length);
    const pass = (src, dst, horizontal) => {
      const n = horizontal ? W : H, m = horizontal ? H : W;
      for (let line = 0; line < m; line++) for (let k = 0; k < 4; k++) {
        let sum = 0;
        const idx = i => (horizontal ? line * W + i : i * W + line) * 4 + k;
        for (let i = -r; i <= r; i++) sum += src[idx(Math.min(n - 1, Math.max(0, i)))];
        for (let i = 0; i < n; i++) {
          dst[idx(i)] = sum / (2 * r + 1);
          sum += src[idx(Math.min(n - 1, i + r + 1))] - src[idx(Math.max(0, i - r))];
        }
      }
    };
    for (let i = 0; i < 3; i++) { pass(this.px, tmp, true); pass(tmp, this.px, false); }
    return this;
  }

  flipY() {
    const row = this.W * 4;
    for (let y = 0; y < this.H / 2 | 0; y++) {
      const a = this.px.slice(y * row, (y + 1) * row);
      this.px.copyWithin(y * row, (this.H - 1 - y) * row, (this.H - y) * row);
      this.px.set(a, (this.H - 1 - y) * row);
    }
    return this;
  }

  /** levels：把每个通道量化到 levels 级，换更小的 PNG */
  png({ levels = 256 } = {}) {
    const { W, H } = this;
    const out = new Uint8Array(W * H * 4);
    const q = v => {
      const c = Math.round(Math.min(1, Math.max(0, v)) * 255);
      if (levels >= 256) return c;
      const step = 255 / (levels - 1);
      return Math.round(Math.round(c / step) * step);
    };
    for (let i = 0; i < W * H; i++) {
      const a = this.px[i * 4 + 3];
      const A = q(a);
      if (!A) continue;
      for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(Math.min(1, Math.max(0, this.px[i * 4 + k] / a)) * 255);
      out[i * 4 + 3] = A;
    }
    return encodePNG(W, H, out);
  }
}

function dashed(pts, [on, off]) {
  const lines = [];
  let draw = true, left = on, line = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    let [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    let len = Math.hypot(bx - ax, by - ay);
    while (len > 0) {
      const step = Math.min(left, len), t = step / len;
      ax += (bx - ax) * t; ay += (by - ay) * t; len -= step; left -= step;
      if (draw) line.push([ax, ay]);
      if (left <= 1e-9) {
        if (draw) lines.push(line);
        draw = !draw; left = draw ? on : off; line = [[ax, ay]];
      }
    }
  }
  if (draw && line.length > 1) lines.push(line);
  return lines;
}

/* ---------------- PNG ---------------- */
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

function filterRows(W, H, bpp, src) {
  const stride = W * bpp, out = Buffer.alloc((stride + 1) * H);
  const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  const row = Buffer.alloc(stride);
  for (let y = 0; y < H; y++) {
    let best = null, bestScore = Infinity, bestType = 0;
    for (let type = 0; type < 5; type++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const x = src[y * stride + i], a = i >= bpp ? src[y * stride + i - bpp] : 0;
        const b = y ? src[(y - 1) * stride + i] : 0, c = y && i >= bpp ? src[(y - 1) * stride + i - bpp] : 0;
        const v = (x - [0, a, b, (a + b) >> 1, paeth(a, b, c)][type]) & 255;
        row[i] = v; score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) { bestScore = score; bestType = type; best = Buffer.from(row); }
    }
    out[y * (stride + 1)] = bestType;
    best.copy(out, y * (stride + 1) + 1);
  }
  return out;
}

export function encodePNG(W, H, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const colors = new Map();
  for (let i = 0; i < W * H && colors.size <= 256; i++) {
    const key = ((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3]) >>> 0;
    if (!colors.has(key)) colors.set(key, colors.size);
  }
  let idat, extra = [];
  if (colors.size <= 256) {
    ihdr[9] = 3;
    const plte = Buffer.alloc(colors.size * 3), trns = Buffer.alloc(colors.size);
    for (const [key, i] of colors) { plte[i * 3] = key >>> 24; plte[i * 3 + 1] = (key >>> 16) & 255; plte[i * 3 + 2] = (key >>> 8) & 255; trns[i] = key & 255; }
    const idx = Buffer.alloc(W * H);
    for (let i = 0; i < W * H; i++) idx[i] = colors.get(((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3]) >>> 0);
    const raw = Buffer.alloc((W + 1) * H);
    for (let y = 0; y < H; y++) idx.copy(raw, y * (W + 1) + 1, y * W, (y + 1) * W);
    idat = raw;
    extra = [chunk("PLTE", plte), chunk("tRNS", trns)];
  } else {
    ihdr[9] = 6;
    idat = filterRows(W, H, 4, Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength));
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), ...extra,
    chunk("IDAT", deflateSync(idat, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}
