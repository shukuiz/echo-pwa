// 桌面网格：稠密排布、翻页（手指 1:1，rAF 写 transform，松手按速度/距离吸附）、长按编辑、拖动重排、贴边翻页
// 和 v3 原型同一套算法；DOM 由 React 渲染，位置由这里直接写 style.transform（不经过 React，拖动时零重渲染）
import { DEFAULT_GLASS_CLOCK, glassClockRows } from "@/lib/glassclock";
import { watchPageVisibility } from "@/lib/page-visibility";
import { DOCK_CAPACITY, MAX_HOME_PAGES, placeTile, tilePage, type AppItem, type DesktopTile } from "@/lib/desktop";
import { engine, Entry, Rect } from "@/components/glass/engine";
import { haptic } from "@/lib/haptic";

type Cell = { el: HTMLElement; g: HTMLElement };
type Pos = { p: number; r: number; c: number; w: number; h: number; k: number };
type Press = { el: HTMLElement | null; id: string | null; empty: boolean; x0: number; y0: number; moved: boolean; long: boolean; reply: boolean; deferredHaptic?: boolean; t?: ReturnType<typeof setTimeout> };
type Drag = {
  original: DesktopTile[];
  originalPages: number;
  ghost?: HTMLElement;
  fromDock: boolean;
  intent?: { key: string; id: string; center: boolean; since: number };
  displaced?: string;
  recheckAt: number;
  el: HTMLElement; id: string; offX: number; offY: number; cx: number; cy: number;
  x: number; y: number; t: string; last: number; lastKey: string;
  edgeT: ReturnType<typeof setTimeout> | 0; edgeDir: number; onSettle: (() => void) | null;
};

const GROUP_MS = 400, GROUP_REORDER_MS = 700, REORDER_MS = 200;

export type GridCallbacks = {
  tap: (id: string) => void;
  longPress: (id: string) => void;
  beginEditing: () => void;
  group: (items: DesktopTile[], source: string, target: string) => void;
  emptyTap: () => void;
  commit: (items: DesktopTile[], dock: AppItem[], pages: number) => void;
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
  dockItems: AppItem[] = [];
  pageCount = 1;
  editing = false;
  setEditing(value: boolean) { this.editing = value; this.drawDots(); }
  G = { W: 390, pad: 16, cg: 16, cw: 77.5, rp: 93.5, top: 6, rpp: 7, pages: 1, pos: {} as Record<string, Pos>, occ: [] as (string | null)[][], cells: [] as Cell[], px: 0, py: 48, animUntil: 0 };
  // xNow = 这一帧 .pages 实际的 translateX（玻璃就用它）；anim = JS 吸附动画
  PG = { cur: 0, x: 0, xNow: 0, want: 0 as number | null, anim: null as null | { from: number; to: number; t0: number }, sw: null as null | { x0: number; base: number; pts: [number, number][] } };
  press: Press | null = null;
  drag: Drag | null = null;
  private replyTap: string | null = null;
  private off: (() => void)[] = [];

  constructor(public pager: HTMLElement, public pages: HTMLElement, public dots: HTMLElement, public dock: HTMLElement, public cb: GridCallbacks) {}

  attach() {
    const { pager, pages } = this;
    const on = <K extends keyof WindowEventMap>(t: EventTarget, ev: K | string, f: (e: never) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(ev, f as EventListener, o); this.off.push(() => t.removeEventListener(ev, f as EventListener, o));
    };
    on(pager, "pointerdown", this.onDown);
    on(this.dock, "pointerdown", this.onDown);
    on(this.dots, "click", this.pageControl);
    on(this.dock, "contextmenu", (e: MouseEvent) => e.preventDefault());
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
    this.clearIntent();
    if (this.drag) this.clearDragVisuals(this.drag);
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
      const start = tilePage(it) * per;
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
    return { pos, occ, pages: Math.max(this.pageCount, occ.length) };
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
    const box = this.dots, n = this.editing ? this.G.pages : 0;
    const empty = n > 1 && !this.G.occ[this.PG.cur]?.some(Boolean);
    const signature = `${n}:${this.PG.cur}:${empty}`;
    if (box.dataset.pages === signature) return;
    box.dataset.pages = signature;
    box.hidden = !n;
    if (!n) { box.replaceChildren(); return; }
    box.innerHTML = [
      ...Array.from({ length: n }, (_, i) => `<button type="button" data-page="${i}" aria-label="第 ${i + 1} 页"${i === this.PG.cur ? ' aria-current="page"' : ""}><i${i === this.PG.cur ? ' class="on"' : ""}></i></button>`),
      n < MAX_HOME_PAGES ? '<button type="button" data-page="add">＋ 新页面</button>' : "",
      empty ? '<button type="button" data-page="remove" aria-label="删除当前空白页">−</button>' : "",
    ].join("");
  }
  private pageControl = (event: MouseEvent) => {
    const value = (event.target as Element).closest<HTMLElement>("[data-page]")?.dataset.page;
    if (!this.editing || this.drag || value === undefined) return;
    if (value === "add") {
      this.addPage();
      this.cb.commit(this.items, this.dockItems, this.pageCount);
    } else if (value === "remove" && this.G.pages > 1 && !this.G.occ[this.PG.cur]?.some(Boolean)) {
      const page = this.PG.cur;
      this.items = this.items.map(item => {
        const position = this.G.pos[item.id]?.p ?? tilePage(item);
        return placeTile(item, position > page ? position - 1 : position);
      });
      this.pageCount = this.G.pages - 1;
      this.layout();
      this.cb.commit(this.items, this.dockItems, this.pageCount);
    } else if (/^\d+$/.test(value)) this.goPage(Number(value));
  };
  private addPage() {
    if (this.G.pages >= MAX_HOME_PAGES) return false;
    this.pageCount = this.G.pages + 1;
    this.layout();
    this.goPage(this.pageCount - 1);
    return true;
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
    const el = t.closest<HTMLElement>(".it, .dock-item");
    if ((e.currentTarget === this.dock) && !el) return;
    this.press = { el, id: el?.dataset.id ?? null, empty: !el, x0: e.clientX, y0: e.clientY, moved: false, long: false,
      reply: !this.editing && !!t.closest("[data-chat-reply]") };
    if (this.PG.anim) { this.press.moved = true; this.swStart(e); return; } // 吸附中按住 = 接住页面
    if (el) this.press.t = setTimeout(() => {
      const p = this.press; if (!p || p.moved) return; p.long = true;
      if (!this.editing && p.id) {
        this.setEditing(true);
        this.cb.beginEditing();
        p.deferredHaptic = !haptic();
      }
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
    if (this.press?.deferredHaptic) haptic();
    if (this.drag) {
      this.drag.cx = e.clientX; this.drag.cy = e.clientY;
      this.endDrag(); this.press = null; return;
    }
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
    const fromDock = this.dock.contains(el);
    const movingApp = fromDock || this.items.some(tile => tile.id === p.id && tile.kind === "app");
    const ghost = movingApp ? el.cloneNode(true) as HTMLElement : undefined;
    if (ghost) {
      ghost.className = "desk-drag-ghost " + (fromDock ? "dock-ghost" : "it ic");
      ghost.style.width = r.width + "px";
      ghost.style.height = r.height + "px";
      ghost.style.transform = "";
      ghost.inert = true;
      ghost.setAttribute("aria-hidden", "true");
      this.pager.closest(".desk-home")?.append(ghost);
      el.classList.add("drag-source");
    }
    this.drag = { el, id: p.id!, original: this.items, originalPages: this.pageCount, fromDock, ghost, offX: p.x0 - r.left, offY: p.y0 - r.top, cx: e.clientX, cy: e.clientY, x: 0, y: 0, t: "", last: -Infinity, lastKey: "", recheckAt: 0, edgeT: 0, edgeDir: 0, onSettle: null };
    el.classList.add("dragging");
    this.pager.closest(".desk-home")?.classList.toggle("desk-grouping", this.items.some((tile) => tile.id === p.id && tile.kind === "app"));
    this.moveDrag(e); this.dragTick();
  }
  // 每帧把拖着的小组件钉在手指下：翻页动画中页面在动，它不跟着跑
  dragTick() {
    const d = this.drag!, G = this.G;
    d.x = d.cx - d.offX - (d.ghost ? 0 : G.px + this.PG.xNow);
    d.y = d.cy - d.offY - (d.ghost ? 0 : G.py);
    const t = `translate(${d.x}px,${d.y}px)`;
    if (d.recheckAt && performance.now() >= d.recheckAt) this.hitTest();
    if (t === d.t) return d.recheckAt > 0; // 还等着重判落点：继续要帧
    (d.ghost ?? d.el).style.transform = t; d.t = t;
    return true;
  }
  moveDrag(e: PointerEvent) {
    const d = this.drag!, G = this.G;
    d.cx = e.clientX; d.cy = e.clientY;
    engine.requestFrame();
    // 贴边停 0.6 秒翻到隔壁页；一直停着就继续翻
    const dir = this.dockPosition() >= 0 ? 0 : e.clientX < G.px + 26 ? -1 : e.clientX > G.px + G.W - 26 ? 1 : 0;
    if (dir !== d.edgeDir) { clearTimeout(d.edgeT as ReturnType<typeof setTimeout>); d.edgeDir = dir; d.edgeT = dir ? setTimeout(() => this.edgeFlip(), 600) : 0; }
    this.hitTest();
  }
  edgeFlip() {
    const d = this.drag; if (!d) return; d.edgeT = 0;
    const n = this.PG.cur + d.edgeDir;
    const creating = n === this.G.pages && d.edgeDir > 0;
    if (n < 0 || (n >= this.G.pages && !creating) || (creating && !this.addPage())) return;
    this.clearIntent();
    d.recheckAt = 0;
    d.lastKey = "";
    d.onSettle = () => {
      const dd = this.drag; if (!dd) return; dd.onSettle = null; dd.lastKey = ""; dd.last = -Infinity; this.hitTest();
      if (!creating && dd.edgeDir) dd.edgeT = setTimeout(() => this.edgeFlip(), 600);
    };
    if (!creating) this.goPage(n);
    if (!this.PG.anim) d.onSettle?.();
  }
  hitTest(dropping = false): string | null {
    const d = this.drag!, G = this.G, PG = this.PG;
    d.recheckAt = 0;
    if (d.onSettle && !dropping) return null;
    const dockIndex = this.dockPosition();
    if (d.fromDock || dockIndex >= 0) {
      this.clearIntent();
      const target = this.dock.children[dockIndex];
      this.dock.querySelector(".dock-drop")?.classList.remove("dock-drop");
      if (dockIndex >= 0 && d.ghost) target?.classList.add("dock-drop");
      return null;
    }
    this.dock.querySelector(".dock-drop")?.classList.remove("dock-drop");
    const from = this.items.findIndex((it) => it.id === d.id);
    const moving = this.items[from];
    if (!moving) return null;
    const [w, h] = this.dims(moving);
    const p = PG.cur, pitch = G.cw + G.cg;
    const x = d.cx - G.px - G.pad, y = d.cy - G.py - G.top;
    // 组件按左上角吸附，双列组件只落在第 0 或第 2 列。图标沿用手指所在格。
    const col = moving.kind === "w" ? Math.round((x - d.offX) / (pitch * w)) * w : Math.floor(x / pitch);
    const row = moving.kind === "w" ? Math.round((y - d.offY) / G.rp) : Math.floor(y / G.rp);
    const c = Math.max(0, Math.min(4 - w, col)), r = Math.max(0, Math.min(G.rpp - h, row));
    const key = `${p}-${r}-${c}`, now = performance.now();
    const page = G.occ[p], tgt = page?.[r * 4 + c];
    const candidate = moving.kind === "app" && tgt !== d.id ? this.items.find((it) => it.id === tgt) : undefined;
    const cooldown = d.last + REORDER_MS;
    if (candidate && candidate.kind !== "w") {
      if (candidate.id === d.displaced && now < cooldown) {
        this.clearIntent();
        if (!dropping) d.recheckAt = cooldown;
        return null;
      }
      const center = Math.abs(x - c * pitch - G.cw / 2) <= pitch * .3
        && Math.abs(y - r * G.rp - G.rp / 2) <= G.rp * .3;
      let intent = d.intent;
      if (!intent || intent.key !== key || intent.id !== candidate.id || intent.center !== center) {
        this.clearIntent();
        intent = d.intent = { key, id: candidate.id, center, since: now };
        if (center) this.el(candidate.id)?.classList.add("folder-target");
      }
      const reorderAt = intent.since + (center ? GROUP_REORDER_MS : REORDER_MS);
      if (now < reorderAt && (center || !dropping)) {
        if (dropping) return now - intent.since >= GROUP_MS ? candidate.id : null;
        if (center || key !== d.lastKey) d.recheckAt = Math.max(reorderAt, cooldown);
        return null;
      }
    }
    this.clearIntent();
    if (key === d.lastKey || (!dropping && now < cooldown)) return null;
    d.lastKey = key;
    let to = -1;
    if (moving.kind === "w") {
      // 插到整个落位范围内最靠前的占位项处，避免稠密排布把组件挤到下一排。
      const occupied = new Set<string>();
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
        const id = page?.[(r + dy) * 4 + c + dx];
        if (id && id !== d.id) occupied.add(id);
      }
      to = this.items.findIndex((it) => occupied.has(it.id));
    } else if (tgt && tgt !== d.id) {
      to = this.items.findIndex((it) => it.id === tgt);
    }
    if (to < 0 && !tgt) { // 空格：放到这格之前最后一个之后
      const L = p * G.rpp * 4 + r * 4 + c; let best = -1;
      this.items.forEach((it, i) => { const q = G.pos[it.id]; if (it.id !== d.id && q && q.k < L) best = i; });
      to = best + (best >= from ? 0 : 1);
    }
    const pinPage = tilePage(moving) !== p;
    if (to < 0 || (to === from && !pinPage)) return null;
    const items = this.items.slice();
    const [m] = items.splice(from, 1);
    items.splice(to, 0, pinPage ? placeTile(moving, p) : m);
    this.items = items;
    d.last = now; d.displaced = candidate?.id; this.layout();
    return null;
  }
  private clearIntent() {
    const intent = this.drag?.intent;
    if (!this.drag || !intent) return;
    if (intent.center) this.el(intent.id)?.classList.remove("folder-target");
    this.drag.intent = undefined;
  }
  private dockPosition() {
    const { cx, cy } = this.drag!;
    const bounds = this.dock.getBoundingClientRect();
    if (cx < bounds.left || cx > bounds.right || cy < bounds.top || cy > bounds.bottom) return -1;
    const children = Array.from(this.dock.children);
    if (!children.length) return 0;
    const index = children.findIndex(el => {
      const rect = el.getBoundingClientRect();
      return cx < rect.left + rect.width / 2;
    });
    if (this.dockItems.length >= DOCK_CAPACITY) {
      return children.reduce((closest, el, i) => {
        const box = el.getBoundingClientRect();
        const prior = children[closest].getBoundingClientRect();
        return Math.abs(cx - box.left - box.width / 2) < Math.abs(cx - prior.left - prior.width / 2) ? i : closest;
      }, 0);
    }
    return index < 0 ? this.dockItems.length : index;
  }
  private dropAcrossDock(d: Drag, dockIndex: number) {
    const dock = this.dockItems.slice();
    const from = d.fromDock ? dock.findIndex(item => item.id === d.id) : d.original.findIndex(item => item.id === d.id);
    const moving = d.fromDock ? dock[from] : d.original[from];
    if (moving?.kind !== "app") return;
    if (d.fromDock) dock.splice(from, 1);
    if (dockIndex >= 0) {
      if (d.fromDock) dock.splice(dockIndex, 0, moving);
      else {
        const items = d.original.slice();
        const previous = dock.length >= DOCK_CAPACITY ? dock.splice(dockIndex, 1, moving)[0] : undefined;
        if (!previous) dock.splice(dockIndex, 0, moving);
        if (previous) items.splice(from, 1, placeTile(previous, this.pack(d.original).pos[moving.id]?.p ?? tilePage(moving)));
        else items.splice(from, 1);
        this.items = items;
      }
    } else {
      const { G } = this;
      const row = Math.max(0, Math.min(G.rpp - 1, Math.floor((d.cy - G.py - G.top) / G.rp)));
      const col = Math.max(0, Math.min(3, Math.floor((d.cx - G.px - G.pad) / (G.cw + G.cg))));
      const k = this.PG.cur * G.rpp * 4 + row * 4 + col;
      const items = this.items.slice();
      const at = items.findIndex(item => (G.pos[item.id]?.k ?? Infinity) >= k);
      items.splice(at < 0 ? items.length : at, 0, placeTile(moving, this.PG.cur));
      this.items = items;
    }
    this.dockItems = dock;
  }
  private clearDragVisuals(d: Drag) {
    d.ghost?.remove();
    d.el.classList.remove("dragging", "drag-source");
    this.dock.querySelector(".dock-drop")?.classList.remove("dock-drop");
    this.pager.closest(".desk-home")?.classList.remove("desk-grouping");
  }
  endDrag(dropped = true) {
    const d = this.drag!;
    const dockIndex = this.dockPosition();
    const onDesktop = d.cy >= this.G.py && d.cy <= this.pager.getBoundingClientRect().bottom;
    const target = dropped ? this.hitTest(true) : null;
    if (dropped && (dockIndex >= 0 || (d.fromDock && onDesktop))) this.dropAcrossDock(d, dockIndex);
    this.clearIntent();
    this.drag = null; clearTimeout(d.edgeT as ReturnType<typeof setTimeout>);
    this.clearDragVisuals(d);
    if (!dropped || (dockIndex >= 0 && !d.ghost)) {
      this.items = d.original;
      this.pageCount = d.originalPages;
    }
    const b = this.itemBox(d.id); if (!d.fromDock && b) d.el.style.transform = `translate(${b.x}px,${b.y}px)`;
    this.layout();
    if (target) this.cb.group(this.items, d.id, target);
    else if (dropped) this.cb.commit(this.items, this.dockItems, this.pageCount);
  }
}
