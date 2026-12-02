// 桌面网格：稠密排布、翻页（手指 1:1，rAF 写 transform，松手按速度/距离吸附）、长按编辑、拖动重排、贴边翻页
// 和 v3 原型同一套算法；DOM 由 React 渲染，位置由这里直接写 style.transform（不经过 React，拖动时零重渲染）
import { DEFAULT_GLASS_CLOCK, glassClockRows } from "@/lib/glassclock";
import { watchPageVisibility } from "@/lib/page-visibility";
import type { DesktopTile } from "@/lib/desktop";
import { engine, Entry, Rect } from "@/components/glass/engine";

type Cell = { el: HTMLElement; g: HTMLElement };
type Pos = { p: number; r: number; c: number; w: number; h: number; k: number };
type Press = { el: HTMLElement | null; id: string | null; empty: boolean; x0: number; y0: number; moved: boolean; long: boolean; reply: boolean; t?: ReturnType<typeof setTimeout> };
type Drag = { original: DesktopTile[]; hover?: { id: string; since: number }; el: HTMLElement; id: string; offX: number; offY: number; cx: number; cy: number; x: number; y: number; t: string; last: number; lastKey: string; edgeT: ReturnType<typeof setTimeout> | 0; edgeDir: number; onSettle: (() => void) | null };

export type GridCallbacks = {
  tap: (id: string) => void;
  longPress: (id: string) => void;
  beginEditing: () => void;
  group: (items: DesktopTile[], source: string, target: string) => void;
  emptyTap: () => void;
  commit: (items: DesktopTile[]) => void;
  pageChange?: (n: number) => void;
};

// 吸附曲线：和原来 CSS 的 cubic-bezier(.22,.8,.26,1) 一样，但改成每帧由 JS 算——DOM 和玻璃在同一帧写同一个值，
// 不再从 getComputedStyle 读 CSS 过渡的"当前值"（iOS 上合成线程跑得比主线程快，读到的是旧值 → 玻璃横向落后）
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const f = (a: number, b: number, t: number) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  return (x: number) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 24; i++) { const v = f(x1, x2, t); if (Math.abs(v - x) < 1e-5) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return f(y1, y2, t);
  };
}
const SNAP_EASE = bezier(0.22, 0.8, 0.26, 1), SNAP_MS = 280;

const RM = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export class HomeGrid {
  items: DesktopTile[] = [];
  editing = false;
  setEditing(value: boolean) { this.editing = value; this.drawDots(); }
  G = { W: 390, pad: 16, cg: 16, cw: 77.5, rp: 93.5, top: 6, rpp: 7, pages: 1, pos: {} as Record<string, Pos>, occ: [] as (string | null)[][], cells: [] as Cell[], px: 0, py: 48, animUntil: 0 };
  // xNow = 这一帧 .pages 实际的 translateX（玻璃就用它）；anim = JS 吸附动画
  PG = { cur: 0, x: 0, xNow: 0, want: 0 as number | null, anim: null as null | { from: number; to: number; t0: number }, sw: null as null | { x0: number; base: number; pts: [number, number][] } };
  press: Press | null = null;
  drag: Drag | null = null;
  private replyTap: string | null = null;
  private off: (() => void)[] = [];

  constructor(public pager: HTMLElement, public pages: HTMLElement, public dots: HTMLElement, public cb: GridCallbacks) {}

  attach() {
    const { pager, pages } = this;
    const on = <K extends keyof WindowEventMap>(t: EventTarget, ev: K | string, f: (e: never) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(ev, f as EventListener, o); this.off.push(() => t.removeEventListener(ev, f as EventListener, o));
    };
    on(pager, "pointerdown", this.onDown);
    on(window, "pointermove", this.onMove, { passive: true });
    on(window, "pointerup", this.onUp);
    on(window, "pointercancel", this.onCancel);
    // 拖动/翻页时阻止 iOS 自己滚动或回弹（touch-action 在手势中途改不了，靠这里兜底）
    on(document, "touchmove", (e: TouchEvent) => { if (this.drag || this.PG.sw || (this.press && !this.press.empty && (this.press.long || this.editing))) e.preventDefault(); }, { passive: false });
    on(document, "contextmenu", (e: MouseEvent) => { if ((e.target as Element)?.closest?.(".pager")) e.preventDefault(); });
    on(window, "resize", () => this.layout(true));
    on(window, "orientationchange", () => this.layout(true));
    if (window.visualViewport) on(window.visualViewport, "resize", () => this.layout(true));
    on(window, "pageshow", () => this.layout(true));
    // 容器尺寸变了（iOS 主屏启动后视口高度会变、安全区到位）→ 重排；只在尺寸真的变时才排
    if (typeof ResizeObserver !== "undefined") {
      let w0 = -1, h0 = -1;
      const ro = new ResizeObserver(() => { const w = pager.clientWidth, h = pager.clientHeight; if (w !== w0 || h !== h0) { w0 = w; h0 = h; this.layout(true); } });
      ro.observe(pager); this.off.push(() => ro.disconnect());
    }
    // 字体到了字宽会变：等 fonts.ready / 每次字体加载完再排一次（代替原来的 300ms 定时器）
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts) {
      let alive = true; this.off.push(() => { alive = false; });
      fonts.ready.then(() => { if (alive) this.layout(true); }).catch(() => {});
      on(fonts, "loadingdone", () => this.layout(true));
    }
    this.off.push(engine.addTicker(this.tick));
    this.off.push(watchPageVisibility((visible) => { if (!visible) this.onCancel(); }));
    engine.setHome({ entries: this.entries, dragged: this.dragged, restRect: this.restRect, sync: this.sync });
    this.off.push(() => engine.setHome(null));
  }
  detach() {
    this.off.forEach((f) => f());
    this.off = [];
    this.PG.anim = null;
    if (this.press?.t) clearTimeout(this.press.t);
    if (this.drag?.edgeT) clearTimeout(this.drag.edgeT);
  }

  private el(id: string) { return this.pages.querySelector<HTMLElement>(`.it[data-id="${CSS.escape(id)}"]`); }

  takeReplyTap(id: string) {
    const matches = this.replyTap === id;
    this.replyTap = null;
    return matches;
  }

  // ---------- 排布 ----------
  dims(it: DesktopTile): [number, number] {
    if (it.kind !== "w") return [1, 1];
    if (it.type === "music") return [4, it.size === "s" ? 1 : 2];
    if (it.type === "glassclock") {
      const { W, pad, rp, cg, rpp } = this.G;
      return [4, glassClockRows(W - pad * 2, rp, cg, rpp, it.glassClock ?? DEFAULT_GLASS_CLOCK)];
    }
    return it.size === "s" ? [2, 2] : it.size === "m" ? [4, 2] : [4, Math.min(4, this.G.rpp)];
  }
  pack(items: DesktopTile[]) {
    const G = this.G, occ: (string | null)[][] = [], pos: Record<string, Pos> = {}, per = G.rpp * 4;
    for (const it of items) {
      const [w, h] = this.dims(it);
      const start = it.kind === "w" ? (it.page ?? 0) * per : 0;
      for (let k = start; k < start + 4000; k++) {
        const p = Math.floor(k / per), rem = k % per, r = Math.floor(rem / 4), c = rem % 4;
        if (c + w > 4 || r + h > G.rpp || (w === 2 && c % 2)) continue;
        const pg = occ[p] || (occ[p] = new Array(per).fill(null));
        let ok = true;
        for (let dy = 0; dy < h && ok; dy++) for (let dx = 0; dx < w; dx++) if (pg[(r + dy) * 4 + c + dx]) { ok = false; break; }
        if (!ok) continue;
        for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) pg[(r + dy) * 4 + c + dx] = it.id;
        pos[it.id] = { p, r, c, w, h, k }; break; // 稠密排布：后面的小件会补前面的空位
      }
    }
    return { pos, occ, pages: Math.max(1, occ.length) };
  }
  measure() {
    const G = this.G;
    G.W = this.pager.clientWidth || 390;
    const inner = G.W - G.pad * 2;
    G.cw = (inner - G.cg * 3) / 4; G.rp = Math.min(100, G.cw + G.cg + 6.5);
    const H = this.pager.clientHeight || 660;
    G.rpp = Math.max(2, Math.floor((H - G.top + 6) / G.rp));
    const pr = this.pager.getBoundingClientRect(); G.px = pr.left; G.py = pr.top;
  }
  /** 引擎重读位置前调用：重量网格原点（430 居中容器的左偏移、状态栏高度都在这里），尺寸变了就整页重排 */
  sync = () => {
    const G = this.G, pr = this.pager.getBoundingClientRect();
    if (Math.abs(pr.width - G.W) > 0.5 || this.pager.clientHeight !== this.lastH) { this.layout(true); return; }
    G.px = pr.left; G.py = pr.top;
  };
  private lastH = -1;
  itemBox(id: string) {
    const G = this.G, q = G.pos[id]; if (!q) return null;
    const x = q.p * G.W + G.pad + q.c * (G.cw + G.cg), y = G.top + q.r * G.rp;
    const it = this.items.find((i) => i.id === id);
    if (it && it.kind !== "w") return { x, y, w: G.cw, h: G.rp - 6 };
    return { x, y, w: q.w * G.cw + (q.w - 1) * G.cg, h: q.h * G.rp - G.cg };
  }
  layout(noAnim = false) {
    const G = this.G, PG = this.PG;
    this.measure(); this.lastH = this.pager.clientHeight;
    const res = this.pack(this.items); G.pos = res.pos; G.occ = res.occ; G.pages = res.pages;
    this.pages.style.width = G.pages * G.W + "px";
    const withoutTransition: HTMLElement[] = [];
    for (const el of this.pages.querySelectorAll<HTMLElement>(".it")) {
      if (this.drag && el === this.drag.el) continue;
      const b = this.itemBox(el.dataset.id!); if (!b) continue;
      const fresh = !el.style.transform;
      if (noAnim || fresh) {
        el.classList.add("noanim");
        withoutTransition.push(el);
      }
      el.style.width = b.w + "px"; el.style.height = b.h + "px"; el.style.transform = `translate(${b.x}px,${b.y}px)`;
    }
    if (withoutTransition.length) {
      void this.pages.offsetWidth;
      for (const el of withoutTransition) el.classList.remove("noanim");
    }
    if (PG.cur > G.pages - 1) this.goPage(G.pages - 1, true);
    else if (!PG.sw && !PG.anim) PG.want = -PG.cur * G.W;
    else if (PG.anim) PG.anim.to = -PG.cur * G.W; // 吸附途中宽度变了：终点跟着变
    if (!noAnim) G.animUntil = performance.now() + 380;
    this.cacheCells(); this.drawDots();
    engine.invalidate(); // 重排动画结束后 tick 会按新位置再算一次字色
  }
  // Cache element references after layout. Read the displayed bounds when drawing.
  cacheCells() {
    const G = this.G; G.cells = [];
    for (const el of Array.from(this.pages.querySelectorAll<HTMLElement>(".it"))) {
      const g = el.querySelector<HTMLElement>("[data-glass], [data-glass-text]");
      if (g && G.pos[el.dataset.id!]) G.cells.push({ el, g });
    }
  }
  drawDots() {
    const box = this.dots, G = this.G, n = this.editing ? G.pages : 0;
    if (box.children.length !== n) box.innerHTML = Array.from({ length: n }, () => "<i></i>").join("");
    box.hidden = !n;
    Array.from(box.children).forEach((d, i) => d.classList.toggle("on", i === this.PG.cur));
  }

  // ---------- 给玻璃引擎的数据 ----------
  private visibleEntries: Entry[] = [];
  private entryCache = new WeakMap<HTMLElement, Entry>();
  private clipY: [number, number] = [0, 0];
  private clipX: [number, number] = [0, 0];

  private renderEntry(el: HTMLElement, box: DOMRect) {
    let entry = this.entryCache.get(el);
    if (!entry) {
      entry = { el, x: 0, y: 0, w: 0, h: 0, clip: this.clipY, clipX: this.clipX };
      this.entryCache.set(el, entry);
    }
    entry.x = box.left; entry.y = box.top; entry.w = box.width; entry.h = box.height;
    return entry;
  }

  entries = (): Entry[] => {
    const out = this.visibleEntries;
    out.length = 0;
    const pager = this.pager.getBoundingClientRect();
    this.clipY[0] = pager.top; this.clipY[1] = pager.bottom;
    this.clipX[0] = pager.left; this.clipX[1] = pager.right;
    for (const c of this.G.cells) {
      if (this.drag && c.el === this.drag.el) continue;
      const box = c.g.getBoundingClientRect();
      const width = Math.min(box.right, pager.right) - Math.max(box.left, pager.left);
      const height = Math.min(box.bottom, pager.bottom) - Math.max(box.top, pager.top);
      if (width <= 0 || height <= 0) continue;
      const entry = this.renderEntry(c.g, box);
      entry.vis = width * height; entry.w0 = undefined;
      out.push(entry);
    }
    return out;
  };
  // 已经在 entries() 读过裁剪框，这里复用。
  dragged = (): Entry | null => {
    const d = this.drag; if (!d) return null;
    const c = this.G.cells.find((q) => q.el === d.el); if (!c) return null;
    const entry = this.renderEntry(c.g, c.g.getBoundingClientRect());
    entry.w0 = c.g.offsetWidth;
    return entry;
  };
  // 元素在"它那一页摆正时"的屏幕位置：和翻页无关，所以滑动时不用重算字色
  restRect = (el: HTMLElement): Rect | null => {
    if (!this.pages.contains(el)) return null;
    const G = this.G, r = el.getBoundingClientRect(), pr = this.pages.getBoundingClientRect();
    const rx = r.left - pr.left, p = Math.max(0, Math.floor((rx + r.width / 2) / G.W));
    return { left: rx - p * G.W + G.px, top: r.top, width: r.width, height: r.height };
  };

  // ---------- 一帧：推翻页位移、钉住拖动的小组件 ----------
  private dragFace: HTMLElement | null = null;
  private dragFaceUntil = 0;

  tick = () => {
    const PG = this.PG, now = performance.now();
    let moved = false;
    if (PG.anim) {
      const a = PG.anim, k = Math.min(1, (now - a.t0) / SNAP_MS);
      PG.want = k >= 1 ? a.to : a.from + (a.to - a.from) * SNAP_EASE(k);
      if (k >= 1) { this.setX(PG.want); PG.want = null; this.endSnap(); return true; }
      moved = true;
    }
    if (PG.want !== null) { moved = this.setX(PG.want) || moved; PG.want = null; }
    const drag = this.drag?.el ?? null;
    if (drag !== this.dragFace) {
      this.dragFace = drag;
      this.dragFaceUntil = drag ? now + 200 : 0; // .jig 的拾起过渡会改变实际玻璃边界
      moved = true;
    }
    if (drag) moved = this.dragTick() || moved;
    if (this.dragFaceUntil) {
      moved = true;
      if (now >= this.dragFaceUntil) this.dragFaceUntil = 0;
    }
    if (this.G.animUntil) {
      moved = true;
      if (now >= this.G.animUntil) { this.G.animUntil = 0; engine.invalidate(); }
    }
    return moved;
  };

  private setX(x: number) {
    if (this.PG.xNow === x && this.pages.style.transform) return false;
    this.pages.style.transform = `translate3d(${x}px,0,0)`;
    this.PG.x = this.PG.xNow = x;
    return true;
  }

  goPage(n: number, instant = false) {
    const G = this.G, PG = this.PG;
    n = Math.max(0, Math.min(G.pages - 1, n));
    const changed = n !== PG.cur; PG.cur = n; this.drawDots();
    if (changed) this.cb.pageChange?.(n);
    if (instant || RM()) { PG.anim = null; PG.want = -n * G.W; engine.invalidate(); return changed; }
    PG.anim = { from: PG.xNow, to: -n * G.W, t0: performance.now() }; PG.want = null;
    engine.invalidate(); // 叫醒引擎的 rAF，动画由 tick 推
    return changed;
  }
  endSnap() {
    this.PG.anim = null;
    engine.invalidate(); // 停下来的这一帧一定重画（关了水波动画时以前会停在过渡途中的旧位置）
    if (this.drag?.onSettle) this.drag.onSettle();
  }
  private rubber = (d: number) => (1 - 1 / ((d * 0.55) / this.G.W + 1)) * this.G.W; // 边缘阻尼，越拉越沉
  swStart(e: PointerEvent, x0?: number) {
    const PG = this.PG;
    if (PG.anim) { PG.anim = null; this.setX(PG.xNow); } // 吸附中又按住：从当前位置接着拖
    PG.sw = { x0: x0 ?? e.clientX, base: PG.x, pts: [[e.timeStamp, e.clientX]] };
    try { this.pager.setPointerCapture(e.pointerId); } catch {}
  }
  swMove(e: PointerEvent) {
    const PG = this.PG, sw = PG.sw!, min = -(this.G.pages - 1) * this.G.W;
    let x = sw.base + e.clientX - sw.x0;
    if (x > 0) x = this.rubber(x); else if (x < min) x = min - this.rubber(min - x);
    PG.want = x;
    engine.requestFrame();
    sw.pts.push([e.timeStamp, e.clientX]);
    while (sw.pts.length > 2 && e.timeStamp - sw.pts[0][0] > 100) sw.pts.shift();
  }
  swEnd(e: PointerEvent | null) {
    const PG = this.PG, sw = PG.sw; PG.sw = null; if (!sw) return;
    // 速度只看最后 100ms 的移动；手指停住超过 60ms 再抬起 = 不算轻扫
    const a = sw.pts[0], b = sw.pts[sw.pts.length - 1], dt = b[0] - a[0];
    const held = e && e.timeStamp - b[0] > 60, v = dt > 0 && !held ? (b[1] - a[1]) / dt : 0;
    const x = PG.want ?? PG.x, p = -x / this.G.W; let n: number;
    if (Math.abs(v) > 0.3) n = v < 0 ? Math.floor(p + 0.001) + 1 : Math.ceil(p - 0.001) - 1;   // 轻扫：按方向翻
    else { const d = p - PG.cur; n = d > 0.35 ? PG.cur + 1 : d < -0.35 ? PG.cur - 1 : PG.cur; } // 慢拖：过 35% 才翻
    n = Math.max(PG.cur - 1, Math.min(PG.cur + 1, n));
    this.goPage(n);
  }

  // ---------- 手势 ----------
  private onDown = (e: PointerEvent) => {
    if (e.button > 0 || !e.isPrimary) return;
    this.replyTap = null;
    const t = e.target as Element;
    if (t.closest(".del") || (!this.editing && t.closest("[data-home-control]"))) return;
    const el = t.closest<HTMLElement>(".it");
    this.press = { el, id: el?.dataset.id ?? null, empty: !el, x0: e.clientX, y0: e.clientY, moved: false, long: false,
      reply: !this.editing && !!t.closest("[data-chat-reply]") };
    if (this.PG.anim) { this.press.moved = true; this.swStart(e); return; } // 吸附中按住 = 接住页面
    if (el) this.press.t = setTimeout(() => {
      const p = this.press; if (!p || p.moved) return; p.long = true;
      if (!this.editing && p.id) { this.setEditing(true); this.cb.beginEditing(); try { navigator.vibrate?.(12); } catch {} }
    }, 500);
  };
  private onMove = (e: PointerEvent) => {
    if (this.drag) { this.moveDrag(e); return; }
    if (this.PG.sw) { this.swMove(e); return; }
    const p = this.press; if (!p) return;
    const dx = e.clientX - p.x0, dy = e.clientY - p.y0;
    if (Math.hypot(dx, dy) <= 7) return;
    p.moved = true; clearTimeout(p.t);
    if (!p.empty && (this.editing || p.long)) { this.startDrag(e); return; }   // 编辑中拖小组件
    if (Math.abs(dx) > Math.abs(dy)) { this.swStart(e, p.x0); this.swMove(e); } // 横向 = 翻页，从按下点 1:1 跟手
    else this.press = null;                                                     // 竖向：主页不滚动，放掉
  };
  private onUp = (e: PointerEvent) => {
    if (this.drag) { this.endDrag(); this.press = null; return; }
    if (this.PG.sw) { this.swEnd(e); this.press = null; return; }
    const p = this.press; if (!p) return;
    clearTimeout(p.t); this.press = null;
    if (p.empty) { if (this.editing && !p.moved && (e.target as Element)?.closest?.(".pager")) this.cb.emptyTap(); return; }
    if (p.long && !p.moved && p.id) { this.cb.longPress(p.id); return; }
    if (p.moved || !p.id) return;
    if (p.reply) this.replyTap = p.id;
    else this.cb.tap(p.id);
  };
  private onCancel = () => {
    this.replyTap = null;
    if (this.press?.t) clearTimeout(this.press.t);
    this.press = null;
    if (this.PG.sw) this.swEnd(null);
    if (this.drag) this.endDrag(false);
  };

  startDrag(e: PointerEvent) {
    const p = this.press!, el = p.el!, r = el.getBoundingClientRect(); // .it 本身不旋转（抖动在 .jig 上）
    this.drag = { el, id: p.id!, original: this.items, offX: e.clientX - r.left, offY: e.clientY - r.top, cx: e.clientX, cy: e.clientY, x: 0, y: 0, t: "", last: 0, lastKey: "", edgeT: 0, edgeDir: 0, onSettle: null };
    el.classList.add("dragging");
    this.pager.closest(".desk-home")?.classList.toggle("desk-grouping", this.items.some((tile) => tile.id === p.id && tile.kind === "app"));
    this.moveDrag(e); this.dragTick();
  }
  // 每帧把拖着的小组件钉在手指下：翻页动画中页面在动，它不跟着跑
  dragTick() {
    const d = this.drag!, G = this.G;
    d.x = d.cx - G.px - this.PG.xNow - d.offX; d.y = d.cy - G.py - d.offY;
    const t = `translate(${d.x}px,${d.y}px)`;
    if (t === d.t) return false;
    d.el.style.transform = t; d.t = t;
    return true;
  }
  moveDrag(e: PointerEvent) {
    const d = this.drag!, G = this.G;
    d.cx = e.clientX; d.cy = e.clientY;
    engine.requestFrame();
    // 贴边停 0.6 秒翻到隔壁页；一直停着就继续翻
    const dir = e.clientX < G.px + 26 ? -1 : e.clientX > G.px + G.W - 26 ? 1 : 0;
    if (dir !== d.edgeDir) { clearTimeout(d.edgeT as ReturnType<typeof setTimeout>); d.edgeDir = dir; d.edgeT = dir ? setTimeout(() => this.edgeFlip(), 600) : 0; }
    this.hitTest();
  }
  edgeFlip() {
    const d = this.drag; if (!d) return; d.edgeT = 0;
    const n = this.PG.cur + d.edgeDir;
    if (n < 0 || n >= this.G.pages) {
      // 最后一页往右贴边：多开一页，把它放过去
      if (n === this.G.pages && d.edgeDir > 0) { this.G.pages++; this.pages.style.width = this.G.pages * this.G.W + "px"; this.drawDots(); }
      else return;
    }
    d.lastKey = "";
    d.onSettle = () => {
      const dd = this.drag; if (!dd) return; dd.onSettle = null; dd.lastKey = ""; dd.last = 0; this.hitTest();
      if (dd.edgeDir) dd.edgeT = setTimeout(() => this.edgeFlip(), 600);
    };
    this.goPage(n); if (!this.PG.anim) d.onSettle?.();
  }
  hitTest(allowGroup = true) {
    const d = this.drag!, G = this.G, PG = this.PG;
    const lx = d.cx - G.px + PG.cur * G.W, ly = d.cy - G.py;   // 按目标页算格子，不等动画
    const p = Math.max(0, Math.min(G.pages - 1, Math.floor(lx / G.W)));
    const c = Math.max(0, Math.min(3, Math.floor((lx - p * G.W - G.pad) / (G.cw + G.cg))));
    const r = Math.max(0, Math.min(G.rpp - 1, Math.floor((ly - G.top) / G.rp)));
    const key = `${p}-${r}-${c}`, now = performance.now();
    const tgt = G.occ[p]?.[r * 4 + c];
    const from = this.items.findIndex((i) => i.id === d.id);
    const candidate = this.items.find((it) => it.id === tgt && it.id !== d.id && it.kind !== "w");
    const face = candidate && this.el(candidate.id)?.querySelector(".desk-icon");
    const rect = face?.getBoundingClientRect();
    const hovered = allowGroup && this.items[from]?.kind === "app" && candidate && rect
      && d.cx > rect.left + 5 && d.cx < rect.right - 5 && d.cy > rect.top + 5 && d.cy < rect.bottom - 5;
    if (hovered) {
      if (d.hover?.id !== candidate.id) {
        this.clearHover();
        d.hover = { id: candidate.id, since: now };
        this.el(candidate.id)?.classList.add("folder-target");
      }
      return;
    }
    this.clearHover();
    if (key === d.lastKey || now - d.last < 200) return;
    d.lastKey = key;
    let to: number;
    if (tgt && tgt !== d.id) to = this.items.findIndex((i) => i.id === tgt);
    else if (!tgt) { // 空格：放到这格之前最后一个之后
      const L = p * G.rpp * 4 + r * 4 + c; let best = -1;
      this.items.forEach((it, i) => { const q = G.pos[it.id]; if (it.id !== d.id && q && q.p * G.rpp * 4 + q.r * 4 + q.c < L) best = Math.max(best, i); });
      to = best + (best >= from ? 0 : 1);
    } else return;
    const moving = this.items[from];
    const movableAcrossPages = moving?.kind === "w" && (moving.type === "glassclock" || moving.type === "music" || moving.type === "chat");
    const oldPage = G.pos[d.id]?.p;
    if (to < 0 || (to === from && (!movableAcrossPages || oldPage === p))) return;
    const items = this.items.slice();
    const [m] = items.splice(from, 1);
    items.splice(to, 0, movableAcrossPages && oldPage !== p && p <= 100 ? { ...moving, page: p } : m);
    this.items = items;
    d.last = now; this.layout();
  }
  private clearHover() {
    if (!this.drag?.hover) return;
    this.el(this.drag.hover.id)?.classList.remove("folder-target");
    this.drag.hover = undefined;
  }
  endDrag(dropped = true) {
    const d = this.drag!;
    const target = dropped && d.hover && performance.now() - d.hover.since >= 550 ? d.hover.id : null;
    if (dropped && d.hover && !target) { d.lastKey = ""; d.last = 0; this.hitTest(false); }
    this.clearHover();
    this.drag = null; clearTimeout(d.edgeT as ReturnType<typeof setTimeout>);
    this.pager.closest(".desk-home")?.classList.remove("desk-grouping");
    d.el.classList.remove("dragging");
    if (!dropped) this.items = d.original;
    const b = this.itemBox(d.id); if (b) d.el.style.transform = `translate(${b.x}px,${b.y}px)`;
    this.layout();
    if (target) this.cb.group(this.items, d.id, target);
    else if (dropped) this.cb.commit(this.items);
  }
}
