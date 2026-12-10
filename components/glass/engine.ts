// 液态玻璃引擎：一张全屏 WebGL 画布画壁纸和所有玻璃块（折射、边缘光、波动、染色、逐块裁剪/透明度/字色）
// 所有画布操作都在客户端执行。
import { TextGlassPass, type TextLook } from "./text-pass";
import type { TextMask } from "./text-mask";
import { WALL_UV } from "./wall-shader";
import { watchPageVisibility } from "@/lib/page-visibility";
import type { Beauty } from "@/lib/beauty";
import {
  RGB, Sampler, WP_TSH_D, WP_TSH_L, contrast, desktopGlassColor, hex2rgb, inkOfBands, inkSet, inkSetCustom, isDarkInk, mix,
} from "@/lib/color";

export const MAX = 16;       // 着色器一次最多 16 块
export const GRID_CAP = 12;
const TEXTURE_CAP = 2048;        // 壁纸纹理最长边：缩好以后每张壁纸只上传一次
// 桌面网格/页面内容最多 12 块，其余给 Dock/标题栏（最多 4 块），超出的走 CSS 玻璃

/** 玻璃画质：高清 = 2 倍像素、60 帧水波；均衡 = iPhone 默认，1.5 倍、约 100 万像素、只在变化时重画、水波 30 帧；省电 = CSS 毛玻璃 */
export type GlassQuality = "hd" | "balanced" | "css";
const TIERS = {
  hd: { dpr: 2, budget: 1_800_000, motionMs: 16 },
  balanced: { dpr: 1.5, budget: 1_000_000, motionMs: 33 },
} as const;
export const isIOSDevice = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)); // iPad 可能自称 Mac
/** 「自动」= iPhone / iPad 用均衡，其它用高清 */
export const resolveQuality = (q: GlassQuality | "auto" | undefined): GlassQuality => (q && q !== "auto" ? q : isIOSDevice() ? "balanced" : "hd");

// 防闪退保险：开 WebGL 前记一个标记，在前台稳定 10 秒再擦掉。下次打开标记还在 = 上次很可能闪退了
// 切到后台就先擦掉（她从后台划掉 App 不算闪退），回到前台再重新记
// v2：旧版把「后台划掉」也算成闪退，换个名字让大家被误锁的记录清零
const GUARD_KEY = "echo-glass-guard-v2";
const GUARD_STABLE_MS = 10_000;
type Guard = { pending?: number; fails: number; locked?: boolean };
const readGuard = (): Guard => { try { const g = JSON.parse(localStorage.getItem(GUARD_KEY) || "{}"); return { fails: +g.fails || 0, pending: +g.pending || undefined, locked: g.locked === true }; } catch { return { fails: 0 }; } };
const writeGuard = (g: Guard) => { try { localStorage.setItem(GUARD_KEY, JSON.stringify(g)); } catch {} };
export const GLASS_NOTE_EVENT = "echo-glass-note";

export type Rect = { left: number; top: number; width: number; height: number };
export type Entry = { el: HTMLElement; x: number; y: number; w: number; h: number; clip?: [number, number] | null; clipX?: [number, number]; vis?: number; w0?: number };
export type HomeProvider = {
  entries: () => Entry[];             // 网格里的玻璃（同一批读布局，静止时复用）
  dragged?: () => Entry | null;        // 正在拖的那块（总是用 WebGL，画在最上面）
  restRect: (el: HTMLElement) => Rect | null; // 元素"在它那一页摆正时"的位置：字色只和这个有关
  sync?: () => void;                   // 引擎要重读位置时先让网格重量一次自己的原点（缓存的 px/py 可能过期）
};
type Reg = { chrome: boolean; rect: DOMRect | null; clip: [number, number] | null };
/** 画布的坐标基准：画布在屏幕上的位置和大小（CSS px）。所有玻璃坐标都先减掉 left/top 再送进着色器 */
export type Basis = { left: number; top: number; w: number; h: number };
type DebugRow = { id: string; gl: { x: number; y: number; w: number; h: number }; dom: { x: number; y: number; w: number; h: number } };
type ElX = HTMLElement & { _eff?: RGB };

const VS = `attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;
const FS = `
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes; uniform vec2 uImg; uniform vec2 uScale; uniform float uTime;
uniform vec4 uRect[${MAX}]; uniform vec4 uOpt[${MAX}]; uniform vec4 uClip[${MAX}]; uniform vec2 uPageClip; uniform int uN;
uniform float uRefract, uTint, uBlur, uEdge, uShine, uWobble;
uniform vec3 uTintCol, uMeCol;
${WALL_UV}
float roundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q,0.)) + min(max(q.x,q.y),0.) - r; }
vec3 tap(vec2 px, float bl){
  if (bl < .5) return texture2D(uTex, coverUV(px)).rgb;
  vec3 c = vec3(0.);
  for (int i=0;i<9;i++){ float a = float(i)*2.399; float rr = sqrt(float(i)/9.)*bl; c += texture2D(uTex, coverUV(px + vec2(cos(a),sin(a))*rr)).rgb; }
  return c/9.;
}
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale; // 画布 CSS 像素，原点 = 画布左上角
  vec3 col = vec3(0.); bool glassPixel = false;
  float shadow = 0.;
  for (int i=0;i<${MAX};i++){
    if (i >= uN) break;
    vec4 R = uRect[i]; vec4 O = uOpt[i];          // O: 圆角, 额外染色, 我方气泡, 边框/横向裁剪/清透标记
    vec4 C = uClip[i]; if (px.y < C.x || px.y > C.y) continue; // C: 竖向裁剪上/下, 底板不透明度, 深色字
    if (mod(floor(O.w / 2.), 2.) > .5 && (px.x < uPageClip.x || px.x > uPageClip.y)) continue;
    vec2 hb = R.zw*.5; vec2 c = R.xy + hb; vec2 lp = px - c;
    float r = min(O.x, min(hb.x,hb.y));
    float d = roundBox(lp, hb, r);
    if (d > 0.) { shadow = max(shadow, exp(-pow(d/7.,2.)) * .10 * smoothstep(-hb.y*.5, hb.y*.3, lp.y)); continue; }
    float inner = -d; float m = min(hb.x,hb.y);
    if (mod(O.w, 2.) > .5 && inner > 6.5) { shadow = 0.; continue; } // 照片/动图：内容不折射，只留边框和光
    float t = clamp(inner / min(m, 36.), 0., 1.);
    float e = 1.5;
    vec2 g = vec2(roundBox(lp+vec2(e,0.),hb,r)-roundBox(lp-vec2(e,0.),hb,r), roundBox(lp+vec2(0.,e),hb,r)-roundBox(lp-vec2(0.,e),hb,r));
    g = length(g) > 0. ? normalize(g) : vec2(0.);
    float bend = (uRefract * pow(1.-t, 2.2) + uRefract*.12*(1.-t)) * clamp(m/38., .45, 1.);
    vec2 off = -g * bend;
    float w = uWobble * .06 * (.35 + .65*(1.-t));
    off += vec2(sin(lp.y*.045 + uTime*.9 + R.x*.01), cos(lp.x*.05 - uTime*.7 + R.y*.01)) * w * 3.;
    vec3 gc = tap(px + off, O.w >= 4. ? 0. : uBlur * mix(1., .65, t));
    float op = C.z;                                  // 透明度只缩放染色/补偿，不动折射
    gc = mix(gc, uTintCol, clamp((uTint*.01 + O.y) * op, 0., .95));
    if (O.z > .5) gc = mix(gc, uMeCol, .62);
    float lum = dot(gc, vec3(.299,.587,.114));
    if (C.w < .5) gc = mix(gc, gc*vec3(.70,.78,.88), smoothstep(.55, .90, lum) * .85 * op); // 浅色字：压亮部
    else gc = mix(gc, gc*.55 + vec3(.45), smoothstep(.55, .20, lum) * .8 * op);             // 深色字：提暗部
    float ang = atan(lp.y, lp.x);
    float upperLeft = exp(-pow((ang + 2.38) / .60, 2.));
    float lowerRight = exp(-pow((ang - .76) / .62, 2.));
    gc += vec3(1.) * exp(-inner/14.) * upperLeft * uShine * .012;
    float hairline = exp(-pow((d + .55) / .62, 2.)) + exp(-pow((d + 1.6)/1.4, 2.))*.35;
    float edgeGlint = hairline * (upperLeft*.66 + lowerRight*.48) * uEdge * .04;
    gc = mix(gc, vec3(1.), clamp(edgeGlint, 0., .76));
    gc = mix(gc, vec3(1.), exp(-pow((d+.6)/.8,2.)) * .10);
    col = gc; glassPixel = true; shadow = 0.;
  }
  col *= 1. - shadow;
  gl_FragColor = glassPixel ? vec4(col, 1.) : vec4(0., 0., 0., shadow);
}`;

class GlassEngine {
  canvas: HTMLCanvasElement | null = null;
  private wall: HTMLDivElement | null = null;
  gl: WebGLRenderingContext | null = null;
  prog: WebGLProgram | null = null;
  tex: WebGLTexture | null = null;
  U: Record<string, WebGLUniformLocation | null> = {};
  noGL = true;
  rm = false;                 // prefers-reduced-motion：用 CSS 毛玻璃，不跑着色器
  img: HTMLImageElement | null = null;
  imgReady = false;
  wpUrl = "";
  sampler = new Sampler();
  look: Beauty | null = null;
  regs = new Map<HTMLElement, Reg>();
  home: HomeProvider | null = null;
  tickers = new Set<() => boolean | void>();
  walls = 0; glWalls = 0;
  rectsDirty = true; needDraw = true;
  raf = 0;
  private adaptPending = false;
  private visible = false;
  private listeners?: AbortController;
  private unwatch?: () => void;
  private buffer: WebGLBuffer | null = null;
  basis: Basis = { left: 0, top: 0, w: 0, h: 0 };
  scale: [number, number] = [1, 1]; // 缓冲区像素 / CSS 像素，横竖各算各的（不再假设 100vh == innerHeight）
  lastN = 0;
  private textPass?: TextGlassPass;
  private textMasks = new Map<HTMLElement, { mask?: TextMask; look: TextLook }>();
  private wallpaperLoad: HTMLImageElement | null = null;
  private loadedUrl = "";
  private wallpaperListeners = new Set<(image: HTMLImageElement) => void>();
  private sampled?: { image: HTMLImageElement; width: number; height: number };
  private uploaded?: HTMLImageElement;
  private tint: RGB = [0, 0, 0];
  private me: RGB = [0, 0, 0];
  private textColor: RGB = [0, 0, 0];
  private chromeEntries: Entry[] = [];
  private gridEntries: Entry[] = [];
  private textEntries: Entry[] = [];
  private drawEntries: Entry[] = [];
  private clearCss: HTMLElement[] = [];
  private regEntries = new Map<HTMLElement, Entry>();
  private textureSize = { width: 1, height: 1 };
  debug = false;                    // ?glassdebug 或开发模式：每帧记录"画的位置 vs DOM 位置"给自动化测试
  debugSnap: { frame: number; basis: Basis & { bufW: number; bufH: number; canvas: Rect }; rows: DebugRow[] } | null = null;
  rad = new WeakMap<HTMLElement, number>();
  t0 = performance.now();
  frames = 0;                 // 测试用：画了多少帧
  uploads = 0;                // 测试用：壁纸纹理上传了几次
  rectF = new Float32Array(MAX * 4); optF = new Float32Array(MAX * 4); clipF = new Float32Array(MAX * 4);
  // 登记可能早于 init（子组件的 layout effect 先跑），所以观察器一开始就建好
  private ro: ResizeObserver | null = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this.invalidate()) : null;

  quality: GlassQuality = "hd";
  private glTried = false;
  private guard: Guard = { fails: 0 };
  /** 这次打开为什么没用 WebGL（给美化页的提示用）："" | crashed | locked | lost */
  fallbackReason: "" | "crashed" | "locked" | "lost" = "";
  private keyboard = false;        // 均衡档：键盘弹出时暂停 WebGL，先用 CSS 玻璃
  private stableTimer = 0;
  private stableAt = 0;
  private stableRemaining = GUARD_STABLE_MS;
  private ownPending = false;
  private noteTimer = 0;
  private pendingNote?: "crashed" | "locked" | "lost";
  private lastPaint = -Infinity;
  private settleUntil = 0;         // 滚动、尺寸变化后的一小段时间里每帧都重读位置（惯性滚动、过渡动画）
  private adaptDelay = 0;

  init(canvas: HTMLCanvasElement, wall: HTMLDivElement) {
    if (this.canvas === canvas) return;
    this.canvas = canvas;
    this.wall = wall;
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.rm = !!mq?.matches;
    mq?.addEventListener?.("change", (e) => { this.rm = e.matches; this.applyClasses(); this.invalidate(); }, { signal });
    this.guard = readGuard();
    try { this.channel = new BroadcastChannel(GUARD_KEY); } catch {}
    if (this.channel) this.channel.onmessage = this.onGuardMessage;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.fallbackReason = "lost";
      this.note("lost");
      this.useCssFallback();
    }, { signal });
    this.ro?.observe(wall);
    this.regs.forEach((_, el) => this.ro?.observe(el));
    try { this.debug = process.env.NODE_ENV !== "production" || new URLSearchParams(location.search).has("glassdebug"); } catch {}
    window.addEventListener("resize", this.onResize, { signal });
    window.addEventListener("orientationchange", this.onResize, { signal });
    window.visualViewport?.addEventListener("resize", this.onViewport, { signal });
    window.visualViewport?.addEventListener("scroll", this.onResize, { signal });
    window.addEventListener("scroll", this.onScroll, { capture: true, passive: true, signal });
    document.addEventListener("load", this.onAsset, { capture: true, signal });
    const fonts = document.fonts;
    fonts?.ready.then(() => { if (!signal.aborted) this.invalidate(); }).catch(() => {});
    fonts?.addEventListener?.("loadingdone", this.onFonts, { signal });
    this.unwatch = watchPageVisibility(this.setVisible);
    window.addEventListener("pagehide", this.onPageHide, { signal });
    this.applyClasses();
    if (this.wpUrl && this.loadedUrl !== this.wpUrl) this.setWallpaper(this.wpUrl);
    (window as unknown as { __echoGlass?: GlassEngine }).__echoGlass = this;
  }

  dispose() {
    delete document.documentElement.dataset.wallpaperApplied;
    this.setVisible(false);
    this.clearPending();
    this.unwatch?.();
    this.listeners?.abort();
    this.channel?.close();
    this.channel = null;
    this.ro?.disconnect();
    if (this.wallpaperLoad) this.wallpaperLoad.onload = this.wallpaperLoad.onerror = null;
    this.wallpaperLoad = null;
    this.releaseGL();
    this.canvas = this.wall = null;
    this.img = null;
    this.imgReady = false;
    this.loadedUrl = "";
    this.sampled = undefined;
    this.sampler = new Sampler();
    this.drawEntries.length = this.gridEntries.length = this.chromeEntries.length = this.textEntries.length = this.clearCss.length = 0;
    this.glTried = false;
    this.guardChecked = false;
    this.fallbackReason = "";
    this.pendingNote = undefined;
    this.debugSnap = null;
  }

  private setVisible = (visible: boolean) => {
    this.visible = visible;
    document.documentElement.classList.toggle("glass-page-paused", !visible);
    if (!visible) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      clearTimeout(this.adaptDelay);
      this.adaptDelay = 0;
      clearTimeout(this.noteTimer);
      this.noteTimer = 0;
      this.stopGuardProbe();
      this.clearPending(); // 后台被系统回收或被她划掉都不是玻璃的锅
      this.settleUntil = 0;
      return;
    }
    this.updateKeyboard();
    this.rearmGuard();
    this.checkGuard();
    this.startStableTimer();
    if (this.pendingNote) this.note(this.pendingNote);
    if (this.look?.theme === "glass") this.ensureGL();
    this.invalidate();
  };

  private onPageHide = (event: PageTransitionEvent) => {
    this.clearPending();
    if (!event.persisted) {
      this.releaseGL();
      if (this.canvas) this.canvas.width = this.canvas.height = 1;
      this.glTried = false;
    }
  };

  /** 需要时才建 WebGL（选了省电 / 被保险拦下就不建） */
  private ensureGL() {
    if (!this.visible || !this.glWalls || !this.guardChecked || this.gl || this.glTried || !this.canvas || this.quality === "css" || this.guard.locked || this.fallbackReason) return;
    this.glTried = true;
    const canvas = this.canvas;
    // 先记标记再建：真闪退时这个标记会留到下次打开
    this.guard = { ...readGuard(), ...this.guard, pending: Date.now() };
    this.ownPending = true;
    writeGuard(this.guard);
    this.stableRemaining = GUARD_STABLE_MS;
    this.startStableTimer();
    try { this.gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false, alpha: true, powerPreference: "low-power" }); } catch {}
    const gl = this.gl;
    if (gl) {
      const vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER);
      try {
        const prog = this.prog = gl.createProgram();
        if (!vs || !fs || !prog) throw new Error("WebGL shader allocation");
        gl.shaderSource(vs, VS); gl.compileShader(vs);
        gl.shaderSource(fs, FS); gl.compileShader(fs);
        gl.attachShader(prog, vs); gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
        gl.useProgram(prog);
        this.buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        for (const n of ["uTex", "uRes", "uImg", "uScale", "uTime", "uRect", "uOpt", "uClip", "uPageClip", "uN", "uRefract", "uTint", "uBlur", "uEdge", "uShine", "uWobble", "uTintCol", "uMeCol"]) this.U[n] = gl.getUniformLocation(prog, n);
        this.tex = gl.createTexture();
        if (!this.buffer || !this.tex) throw new Error("WebGL buffer or texture allocation");
        this.textPass = new TextGlassPass(gl, VS, loc);
        this.textMasks.forEach(({ mask, look }, el) => this.textPass?.update(el, mask, look));
        this.noGL = false;
      } catch (e) {
        console.warn("WebGL 着色器失败，改用 CSS 玻璃", e);
        this.releaseGL();
      } finally {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
      }
    }
    if (!this.gl) this.clearPending();
    this.applyClasses();
    this.invalidate();
  }

  private guardChecked = false;
  private channel: BroadcastChannel | null = null;
  private guardProbe = 0;
  private onGuardMessage = (e: MessageEvent) => {
    if (e.data?.ping && this.ownPending && e.data.ping === this.guard.pending) this.channel?.postMessage({ pong: this.guard.pending });
    if (this.guardProbe && e.data?.pong === this.guard.pending) this.finishGuardCheck(true);
  };
  private stopGuardProbe() {
    clearTimeout(this.guardProbe);
    this.guardProbe = 0;
  }
  private checkGuard() {
    if (this.guardChecked || this.guardProbe) return;
    if (this.guard.pending && this.channel) {
      this.guardProbe = window.setTimeout(() => this.finishGuardCheck(false), 400);
      this.channel.postMessage({ ping: this.guard.pending });
    } else this.finishGuardCheck(false);
  }
  private finishGuardCheck(alive: boolean) {
    this.stopGuardProbe();
    if (this.guard.pending) {
      if (!alive) {
        const fails = this.guard.fails + 1;
        this.guard = { fails, locked: this.guard.locked || fails >= 2 };
        writeGuard(this.guard);
        this.fallbackReason = this.guard.locked ? "locked" : "crashed";
        this.note(this.fallbackReason); // 只在这次刚发现闪退时提示一次
      } else this.guard = { ...this.guard, pending: undefined };
    } else if (this.guard.locked) this.fallbackReason = "locked"; // 已经锁着：安静用省电玻璃，不再每次弹
    this.guardChecked = true;
    if (this.look?.theme === "glass") this.ensureGL();
  }
  private startStableTimer() {
    if (!this.ownPending || this.stableTimer || !this.visible) return;
    this.stableAt = performance.now() + this.stableRemaining;
    this.stableTimer = window.setTimeout(() => {
      this.stableTimer = 0;
      if (readGuard().pending === this.guard.pending) writeGuard({ fails: 0 });
      this.guard = { fails: 0 };
      this.ownPending = false;
    }, this.stableRemaining);
  }
  /** 回到前台时 WebGL 还开着：重新记标记，再稳定 10 秒才算安全 */
  private rearmGuard() {
    if (!this.gl || this.ownPending || !this.guardChecked) return;
    this.guard = { ...readGuard(), ...this.guard, pending: Date.now() };
    this.ownPending = true;
    writeGuard(this.guard);
    this.stableRemaining = GUARD_STABLE_MS;
  }
  private clearPending() {
    clearTimeout(this.stableTimer);
    this.stableTimer = 0;
    if (!this.ownPending) return;
    const pending = this.guard.pending;
    this.ownPending = false;
    this.guard = { ...this.guard, pending: undefined };
    if (readGuard().pending === pending) writeGuard(this.guard);
  }
  private note(reason: "crashed" | "locked" | "lost") {
    this.pendingNote = reason;
    if (!this.visible || this.noteTimer) return;
    this.noteTimer = window.setTimeout(() => {
      this.noteTimer = 0;
      const current = this.pendingNote;
      this.pendingNote = undefined;
      const detail = current === "locked" ? "液态玻璃连着两次让 App 退出了，先一直用省电玻璃；想再试试，去 美化 → 玻璃参数 → 玻璃画质 选一下"
        : current === "crashed" ? "上次液态玻璃好像让 App 退出了，这次先用省电玻璃 ( ˘ᵕ˘ )"
          : "液态玻璃刚刚停了一下，先换成省电玻璃，下次打开再试";
      window.dispatchEvent(new CustomEvent(GLASS_NOTE_EVENT, { detail }));
    }, 600);
  }
  /** 她在美化页手动选了画质：清掉保险记录，重新试 WebGL */
  resetGuard() {
    this.clearPending();
    this.guard = { fails: 0 }; writeGuard(this.guard);
    if (this.fallbackReason === "crashed" || this.fallbackReason === "locked") this.fallbackReason = "";
    this.glTried = false; this.ensureGL(); this.applyClasses(); this.invalidate();
  }
  /** 键盘弹出：均衡档先暂停 WebGL（输入时气泡大挪动，CSS 玻璃更稳） */
  private updateKeyboard() {
    const vv = window.visualViewport;
    const kb = !!vv && this.quality === "balanced" && innerHeight - vv.height > 150;
    if (kb !== this.keyboard) { this.keyboard = kb; this.applyClasses(); }
  }
  private onViewport = () => { this.updateKeyboard(); this.onScroll(); };

  /** CSS 模式：没有 WebGL、减弱动态效果、选了省电、或均衡档键盘弹出时都不跑着色器 */
  get cssMode() { return this.noGL || this.rm || this.quality === "css" || this.keyboard; }
  get tier() { return TIERS[this.quality === "hd" ? "hd" : "balanced"]; }

  private releaseGL() {
    const { gl } = this;
    this.textPass?.dispose();
    gl?.useProgram(null);
    if (this.prog) gl?.deleteProgram(this.prog);
    if (this.buffer) gl?.deleteBuffer(this.buffer);
    if (this.tex) gl?.deleteTexture(this.tex);
    this.gl = this.prog = this.buffer = this.tex = null;
    this.textPass = undefined;
    this.uploaded = undefined;
    this.U = {};
    this.noGL = true;
  }

  private useCssFallback() {
    this.clearPending();
    this.releaseGL();
    this.applyClasses();
    if (this.visible) this.resize();
    this.schedAdapt();
  }

  private settle() { this.settleUntil = performance.now() + 180; }
  private onResize = () => this.onScroll();
  private onFonts = () => this.invalidate();
  private onScroll = () => { this.rectsDirty = true; this.needDraw = true; this.settle(); this.schedAdapt(120); this.requestFrame(); };
  private onAsset = (e: Event) => { const t = e.target as Element | null; if (t && t.tagName === "IMG" && t.closest?.(".bty")) this.invalidate(); };
  /** 用实际画布的屏幕坐标对齐玻璃，限制缓冲区像素数。 */
  private resize() {
    const cv = this.canvas, wall = this.wall;
    if (!cv || !wall) return false;
    const r = wall.getBoundingClientRect();
    const w = r.width || document.documentElement.clientWidth || innerWidth, h = r.height || document.documentElement.clientHeight || innerHeight;
    const b = this.basis, changed = b.w !== w || b.h !== h || b.left !== r.left || b.top !== r.top;
    // 清晰度：最高 2 倍、缓冲区约 180 万像素封顶（iPhone 393×852 正好跑满 2 倍 ≈ 134 万像素；大屏按预算往下缩）
    const t = this.tier;
    const d = this.drawable() ? Math.min(window.devicePixelRatio || 1, t.dpr, Math.sqrt(t.budget / (w * h))) : 0;
    const bw = Math.max(1, Math.floor(w * d)), bh = Math.max(1, Math.floor(h * d));
    if (changed || cv.width !== bw || cv.height !== bh) {
      this.basis = { left: r.left, top: r.top, w, h };
      if (cv.width !== bw) cv.width = bw;
      if (cv.height !== bh) cv.height = bh;
      this.scale = [bw / w, bh / h];
      this.rectsDirty = true; this.needDraw = true;
      return true;
    }
    return false;
  }
  /** 屏幕坐标（getBoundingClientRect）→ 画布坐标 */
  local(r: Rect): Rect { return { left: r.left - this.basis.left, top: r.top - this.basis.top, width: r.width, height: r.height }; }

  // ---------- 外观 ----------
  setLook(b: Beauty) {
    const prev = this.look; this.look = b;
    const q = resolveQuality(b.quality);
    if (q !== this.quality) { this.quality = q; this.updateKeyboard(); }
    if (b.theme === "glass") this.ensureGL();
    this.applyClasses();
    const R = document.documentElement.style, tint = hex2rgb(b.tint), me = hex2rgb(b.me);
    this.tint = tint.map((v) => v / 255) as RGB;
    this.me = me.map((v) => v / 255) as RGB;
    this.textColor = desktopGlassColor(b.desktop.tint.color, b.desktop.tint.strength);
    R.setProperty("--g-tint", tint.join(",")); R.setProperty("--g-amt", (b.P.tint * 0.01).toFixed(3)); R.setProperty("--g-me", me.join(","));
    R.setProperty("--g-fallback-blur", `${Math.min(4, 1 + b.P.blur * 0.75)}px`); // 回退的毛玻璃轻一点，字更清楚
    R.setProperty("--g-icon", hex2rgb(b.icon).join(",")); R.setProperty("--g-ica", (b.iconA / 100).toFixed(2));
    R.setProperty("--g-meink", contrast([38, 48, 61], me) >= contrast([255, 255, 255], me) ? "#26303d" : "#fff");
    this.applyRootInk();
    if (!prev || prev.theme !== b.theme || prev.mat !== b.mat) this.rad = new WeakMap();
    this.invalidate();
    this.schedAdapt(60);
  }
  private applyRootInk() {
    const b = this.look;
    if (!b) return;
    const R = document.documentElement.style, tint = hex2rgb(b.tint);
    // 根上的值只是兜底（面板、没算到的元素）；每个元素自己的字色在 adapt() 里按它身后的实际颜色算
    const eff = mix(this.sampler.avg, tint, 0.5), glassy = b.theme === "glass";
    const set = b.inkMode === "custom" ? inkSetCustom(b.inkColor, [eff], glassy) : inkSet(inkOfBands([eff], glassy), 1, glassy);
    for (const k in set) R.setProperty(k, set[k]);
  }
  applyClasses() {
    const h = document.documentElement.classList, b = this.look;
    if (b) {
      h.toggle("th-glass", b.theme === "glass"); h.toggle("th-real", b.theme === "real");
      h.toggle("mat-solid", b.mat === "solid"); h.toggle("tintme", b.bubMode === "tint");
      h.toggle("f-song", b.font === "song" && !b.songOrig); h.toggle("f-ipa", b.font === "song" && b.songOrig);
      h.toggle("ink-custom", b.inkMode === "custom");
    }
    h.toggle("nog", this.cssMode);
    h.toggle("wall-on", this.walls > 0);
    h.toggle("wall-gl", this.glWalls > 0 && !!this.uploaded && !this.cssMode && b?.theme === "glass");
  }

  setWallpaper(url: string, decoded?: HTMLImageElement) {
    if (url !== this.wpUrl) {
      document.documentElement.toggleAttribute("data-wallpaper-applied", this.loadedUrl === url);
      this.wpUrl = url;
      if (this.wallpaperLoad) this.wallpaperLoad.onload = this.wallpaperLoad.onerror = null;
      this.wallpaperLoad = null;
      document.documentElement.style.setProperty("--g-wpimg", `url("${url}")`);
    }
    if (decoded) {
      if (this.wallpaperLoad) this.wallpaperLoad.onload = this.wallpaperLoad.onerror = null;
      this.useWallpaperImage(url, decoded);
      return;
    }
    if (!this.canvas || this.wallpaperLoad || this.loadedUrl === url) return;
    const img = this.wallpaperLoad = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (this.wallpaperLoad !== img) return;
      this.useWallpaperImage(url, img);
    };
    img.onerror = () => {
      if (this.wallpaperLoad !== img) return;
      this.wallpaperLoad = null;
      console.warn("壁纸加载失败", url);
    };
    img.src = url;
  }

  private useWallpaperImage(url: string, image: HTMLImageElement) {
    this.wallpaperLoad = null;
    this.img = image;
    this.loadedUrl = url;
    document.documentElement.dataset.wallpaperApplied = "";
    this.imgReady = true;
    this.invalidate();
  }

  /** 聊天只走 CSS 玻璃。先按这张壁纸定好字色，再显示整个聊天页。 */
  prepareChatAppearance() {
    this.resize();
    this.prepareWallpaper();
    this.adapt();
  }

  watchWallpaper(listener: (image: HTMLImageElement) => void) {
    this.wallpaperListeners.add(listener);
    if (this.visible && this.img && this.wpUrl === this.loadedUrl) listener(this.img);
    return () => { this.wallpaperListeners.delete(listener); };
  }

  private prepareWallpaper() {
    const img = this.img;
    if (!img) return;
    const { w, h } = this.basis;
    const sampled = this.sampled;
    if (sampled?.image !== img || sampled.width !== w || sampled.height !== h) {
      this.sampler.build(img, w, h);
      this.sampled = { image: img, width: w, height: h };
      if (sampled?.image !== img) {
        this.applyRootInk();
        if (this.wpUrl === this.loadedUrl) this.wallpaperListeners.forEach((listener) => listener(img));
      }
    }
    if (!this.drawable()) return;
    if (this.uploaded !== img) {
      this.uploadTexture(img);
      this.applyClasses();
    }
    if (this.textMasks.size) this.textPass?.setWallpaper(img, w, h);
  }

  /** 壁纸缩到 ≤2048 后上传一次；换壁纸或重建 WebGL 时才再传 */
  private uploadTexture(img: HTMLImageElement) {
    const gl = this.gl;
    if (!gl || !this.tex) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const limit = Math.min(TEXTURE_CAP, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    let source: HTMLImageElement | HTMLCanvasElement = img;
    if (longest > limit) {
      const thumbnail = document.createElement("canvas");
      const ratio = limit / longest;
      thumbnail.width = Math.max(1, Math.round(img.naturalWidth * ratio));
      thumbnail.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      const context = thumbnail.getContext("2d");
      if (!context) { this.useCssFallback(); return; }
      context.imageSmoothingQuality = "high";
      context.drawImage(img, 0, 0, thumbnail.width, thumbnail.height);
      source = thumbnail;
    }
    this.textureSize = { width: source instanceof HTMLImageElement ? source.naturalWidth : source.width, height: source instanceof HTMLImageElement ? source.naturalHeight : source.height };
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (gl.getError() !== gl.NO_ERROR) this.useCssFallback();
    else this.uploaded = img;
    this.uploads++;
  }

  // ---------- 登记 ----------
  register(el: HTMLElement, chrome: boolean) {
    this.regs.set(el, { chrome, rect: null, clip: null });
    this.ro?.observe(el);
    this.invalidate();
  }
  unregister(el: HTMLElement) {
    this.regs.delete(el); this.regEntries.delete(el); this.ro?.unobserve(el);
    el.removeAttribute("data-cssg");
    this.invalidate();
  }
  setTextMask(el: HTMLElement, mask: TextMask | undefined, look: TextLook) {
    this.textMasks.set(el, { mask, look });
    this.textPass?.update(el, mask, look);
    this.needDraw = true;
    this.kick();
  }
  removeTextMask(el: HTMLElement) {
    this.textMasks.delete(el);
    this.textPass?.remove(el);
    this.invalidate();
  }
  setHome(p: HomeProvider | null) { this.home = p; this.invalidate(); }
  addTicker(f: () => boolean | void) { this.tickers.add(f); this.kick(); return () => { this.tickers.delete(f); }; }
  enterWall(gl: boolean) {
    this.walls++;
    if (gl) {
      this.glWalls++;
      if (this.look?.theme === "glass") this.ensureGL();
    }
    this.applyClasses();
    this.invalidate();
  }
  leaveWall(gl: boolean) { this.walls = Math.max(0, this.walls - 1); if (gl) this.glWalls = Math.max(0, this.glWalls - 1); this.applyClasses(); this.invalidate(); }
  invalidate() { this.rectsDirty = true; this.needDraw = true; this.schedAdapt(); }

  // ---------- 一帧只有一个 rAF：先跑翻页/拖动，再画玻璃 ----------
  requestFrame() { this.kick(); }
  private kick() { if (!this.raf && this.visible && !document.hidden) this.raf = requestAnimationFrame(this.frame); }
  private frame = () => {
    this.raf = 0;
    if (!this.visible || document.hidden) return;
    if (!this.glWalls && this.gl) {
      this.clearPending();
      this.releaseGL();
      this.glTried = false;
      this.applyClasses();
    }
    const now = performance.now();
    const settling = now < this.settleUntil;
    // Size/viewport events can change the grid origin. Update it before writing any gesture transforms.
    const invalid = this.rectsDirty || settling;
    if (invalid) {
      this.resize();
      this.home?.sync?.();
    }
    let moving = false;
    this.tickers.forEach((f) => { if (f()) moving = true; });
    if (this.needDraw || invalid) this.prepareWallpaper();
    const drawing = this.drawable();
    const paint = this.needDraw || invalid || moving || (this.waterMotion() && now - this.lastPaint >= this.tier.motionMs);
    if (drawing) {
      if (invalid) this.readRegs();
      if (invalid || moving) this.collectEntries();
    }
    this.rectsDirty = false;
    this.needDraw = false;
    let inkChanged = false;
    if (this.adaptPending) {
      this.adaptPending = false;
      inkChanged = this.adapt();
    }
    if (drawing && (paint || inkChanged)) {
      this.lastPaint = now;
      this.draw();
    }
    if (moving || (drawing && (settling || this.waterMotion()))) this.kick();
  };
  private waterMotion() {
    return !!(this.lastN && this.look?.motion && this.look.P.wobble);
  }
  private drawable() {
    return !!(this.gl && this.imgReady && this.glWalls > 0 && this.look?.theme === "glass" && !this.cssMode);
  }

  private readRegs() {
    const clips = new Map<HTMLElement, [number, number]>();
    this.regs.forEach((r, el) => {
      r.rect = el.getBoundingClientRect();
      const ce = el.closest<HTMLElement>("[data-gclip]");
      r.clip = null;
      if (ce) {
        let clip = clips.get(ce);
        if (!clip) {
          const cr = ce.getBoundingClientRect();
          clip = [cr.top, cr.bottom];
          clips.set(ce, clip);
        }
        r.clip = clip;
      }
    });
  }
  private setCss(el: HTMLElement, on: boolean) {
    if (el.hasAttribute("data-cssg") !== on) { el.toggleAttribute("data-cssg", on); this.adaptPending = true; }
  }
  private radOf(el: HTMLElement) {
    let r = this.rad.get(el);
    if (r == null) { r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0; this.rad.set(el, r); }
    return r;
  }

  private collectEntries() {
    const { chromeEntries: chrome, gridEntries: grid, textEntries: text, drawEntries: list, clearCss } = this;
    chrome.length = grid.length = text.length = list.length = clearCss.length = 0;
    const { left, top, w, h } = this.basis;
    this.regs.forEach((r, el) => {
      const q = r.rect;
      if (!q?.width) return;
      const start = Math.max(q.top, r.clip?.[0] ?? -1e9), end = Math.min(q.bottom, r.clip?.[1] ?? 1e9);
      if (!(end > top && start < top + h && q.right > left && q.left < left + w && end > start)) {
        if (!r.chrome) clearCss.push(el);
        return;
      }
      let entry = this.regEntries.get(el);
      if (!entry) {
        entry = { el, x: 0, y: 0, w: 0, h: 0 };
        this.regEntries.set(el, entry);
      }
      entry.x = q.left; entry.y = q.top; entry.w = q.width; entry.h = q.height; entry.clip = r.clip;
      entry.vis = (end - start) * (Math.min(q.right, left + w) - Math.max(q.left, left));
      (r.chrome ? chrome : grid).push(entry);
    });
    const home = this.home;
    if (home) {
      for (const entry of home.entries()) {
        (entry.el.hasAttribute("data-glass-text") ? text : grid).push(entry);
      }
    }
    const dragEntry = home?.dragged?.();
    const dragged = dragEntry?.el.hasAttribute("data-glass-text") ? null : dragEntry;
    if (dragEntry && !dragged) text.push(dragEntry);
    chrome.sort((a, z) => z.w * z.h - a.w * a.h); // 外框（Dock）先画，里面的图标后画
    const chromeN = Math.min(chrome.length, MAX - GRID_CAP);
    const room = Math.max(0, Math.min(GRID_CAP, MAX - chromeN - (dragged ? 1 : 0)));
    if (grid.length > room) grid.sort((a, z) => (z.vis || 0) - (a.vis || 0));
    for (let i = 0; i < chromeN; i++) list.push(chrome[i]);
    for (let i = 0; i < Math.min(grid.length, room); i++) list.push(grid[i]);
    if (dragged) list.push(dragged);
    // Finish style reads before changing fallback attributes.
    for (const entry of list) this.radOf(entry.el);
    for (const el of clearCss) this.setCss(el, false);
    grid.forEach((c, i) => this.setCss(c.el, i >= room));
    chrome.forEach((c, i) => this.setCss(c.el, i >= chromeN));
    if (dragEntry) this.setCss(dragEntry.el, false);
  }

  private draw() {
    const gl = this.gl!, cv = this.canvas!, b = this.look!;
    const { left: ox, top: oy } = this.basis;
    const { rectF, optF, clipF, drawEntries: list, textEntries: text } = this;
    const n = list.length;
    for (let i = 0; i < n; i++) {
      const c = list[i], el = c.el, isMe = el.dataset.hue === "me", j = i * 4;
      clipF[j] = c.clip ? c.clip[0] - oy : -1e4;
      clipF[j + 1] = c.clip ? c.clip[1] - oy : 1e4;
      clipF[j + 2] = +(el.dataset.wa ?? 1);
      clipF[j + 3] = el.dataset.ink === "d" ? 1 : 0;
      rectF[j] = c.x - ox; rectF[j + 1] = c.y - oy; rectF[j + 2] = c.w; rectF[j + 3] = c.h;
      optF[j] = this.radOf(el) * (c.w / (c.w0 || c.w));
      optF[j + 1] = (+(el.dataset.tint || 0)) * (isMe && b.bubMode === "glass" ? 0.3 : 1);
      optF[j + 2] = isMe && b.bubMode === "tint" ? 1 : 0;
      optF[j + 3] = Number(el.hasAttribute("data-rim")) + (c.clipX ? 2 : 0) + (el.hasAttribute("data-glass-clear") ? 4 : 0);
    }
    gl.useProgram(this.prog);
    gl.viewport(0, 0, cv.width, cv.height);
    const U = this.U;
    const pageClip = list.find((entry) => entry.clipX)?.clipX;
    if (pageClip) gl.uniform2f(U.uPageClip, pageClip[0] - ox, pageClip[1] - ox);
    gl.uniform1i(U.uTex, 0); gl.uniform2f(U.uRes, cv.width, cv.height); gl.uniform2f(U.uImg, this.textureSize.width, this.textureSize.height);
    gl.uniform2f(U.uScale, this.scale[0], this.scale[1]); gl.uniform1f(U.uTime, b.motion ? (performance.now() - this.t0) / 1000 : 0);
    gl.uniform4fv(U.uRect, rectF); gl.uniform4fv(U.uOpt, optF); gl.uniform4fv(U.uClip, clipF); gl.uniform1i(U.uN, n);
    gl.uniform1f(U.uRefract, b.P.refract); gl.uniform1f(U.uTint, b.P.tint); gl.uniform1f(U.uBlur, b.P.blur);
    gl.uniform1f(U.uEdge, b.P.edge); gl.uniform1f(U.uShine, b.P.shine); gl.uniform1f(U.uWobble, b.P.wobble);
    gl.uniform3fv(U.uTintCol, this.tint); gl.uniform3fv(U.uMeCol, this.me);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (text.length && !b.desktop.tint.reduceTransparency) {
      this.textPass?.draw(text, ox, oy, this.scale, cv, this.textColor);
    }
    this.frames++; this.lastN = n;
    if (this.debug) this.snapshot(list);
  }
  /** 调试：按"画布在屏幕上的真实位置 × 缓冲区换算"反推每块玻璃画在了屏幕哪里，和同一时刻的 DOM 位置放一起 */
  private snapshot(list: Entry[]) {
    const cv = this.canvas!, cr = cv.getBoundingClientRect(), kx = cr.width / cv.width, ky = cr.height / cv.height;
    const [sx, sy] = this.scale, rows: DebugRow[] = [];
    list.forEach((c, i) => {
      const f = this.rectF.subarray(i * 4, i * 4 + 4), d = c.el.getBoundingClientRect();
      const dom = { x: d.left, y: d.top, w: d.width, h: d.height }; // 拖动时 .jig 的 scale(1.06) 已经算在 DOM 框里
      rows.push({
        id: c.el.closest<HTMLElement>(".it")?.dataset.id || c.el.getAttribute("aria-label") || c.el.className,
        gl: { x: cr.left + f[0] * sx * kx, y: cr.top + f[1] * sy * ky, w: f[2] * sx * kx, h: f[3] * sy * ky },
        dom,
      });
    });
    this.debugSnap = { frame: this.frames, basis: { ...this.basis, bufW: cv.width, bufH: cv.height, canvas: { left: cr.left, top: cr.top, width: cr.width, height: cr.height } }, rows };
  }

  // ---------- 自动字色：每个元素按"底色×不透明度 叠在它身后那块壁纸上"的亮度挑深浅 ----------
  schedAdapt(delay?: number) {
    if (delay && this.visible) {
      clearTimeout(this.adaptDelay);
      this.adaptDelay = window.setTimeout(() => { this.adaptDelay = 0; this.schedAdapt(); }, delay);
      return;
    }
    this.adaptPending = true;
    this.kick();
  }
  private shellOf(el: HTMLElement) {
    const b = this.look!, real = b.theme === "real", amt = b.P.tint * 0.01, op = +(el.dataset.wa ?? 1);
    const tint = hex2rgb(b.tint), me = hex2rgb(b.me), meOn = el.dataset.hue === "me" && b.bubMode === "tint";
    if (el.hasAttribute("data-solid")) return { col: hex2rgb(el.dataset.sbg || "#ffe3ea"), a: op, glassy: false, me: false };
    if (real && el.hasAttribute("data-icn")) return { col: hex2rgb(b.icon), a: b.iconA / 100, glassy: false, me: false };
    if (real) return meOn ? { col: me, a: 1, glassy: false, me: false } : { col: tint, a: (b.mat === "solid" ? 1 : 0.5 + amt * 0.45) * op, glassy: false, me: false };
    if (this.cssMode || el.hasAttribute("data-cssg") || !this.gl) return meOn ? { col: me, a: 0.72, glassy: false, me: false } : { col: tint, a: (0.16 + amt * 0.9) * op, glassy: true, me: false };
    const extra = (+(el.dataset.tint || 0)) * (el.dataset.hue === "me" && !meOn ? 0.3 : 1);
    return { col: tint, a: Math.min(0.95, amt + extra) * op, glassy: true, me: meOn };
  }
  private restRect(el: HTMLElement): Rect {
    return this.home?.restRect(el) || el.getBoundingClientRect();
  }
  private adapt() {
    const b = this.look;
    if (!b || !this.walls || !this.sampler.sat) return false;
    let inkChanged = false;
    const real = b.theme === "real", meRGB = hex2rgb(b.me), vh = this.basis.h || innerHeight;
    const shells = Array.from(document.querySelectorAll<ElX>(".bty .g"))
      .filter((el) => !el.hasAttribute("data-rim"))
      .map((el) => ({ el, r: this.local(this.restRect(el)) }));
    const labels = Array.from(document.querySelectorAll<HTMLElement>(".bty [data-onwp]"),
      (el) => ({ el, r: this.local(this.restRect(el)) }));
    for (const { el, r } of shells) {
      if (!r.width || r.top > vh + 200 || r.top + r.height < -200) continue;
      const parent = el.parentElement?.closest(".g") as ElX | null;
      const unders = real && parent && parent._eff ? [parent._eff] : this.sampler.bands(r);
      const sh = this.shellOf(el);
      const effs = unders.map((u) => { const e = mix(u, sh.col, sh.a); return sh.me ? mix(e, meRGB, 0.62) : e; });
      el._eff = effs.reduce<RGB>((a, e) => [a[0] + e[0] / effs.length, a[1] + e[1] / effs.length, a[2] + e[2] / effs.length], [0, 0, 0]);
      const custom = el.dataset.hue === "me" && b.meInkMode === "custom" ? b.meInkColor : b.inkMode === "custom" ? b.inkColor : null;
      let ink: "d" | "l", vars: Record<string, string>;
      if (custom) { ink = isDarkInk(custom) ? "d" : "l"; vars = inkSetCustom(custom, effs, sh.glassy); }
      else { ink = inkOfBands(effs, sh.glassy); vars = inkSet(ink, sh.a, sh.glassy); }
      for (const k in vars) el.style.setProperty(k, vars[k]);
      if (el.dataset.ink !== ink) { el.dataset.ink = ink; inkChanged = true; }
    }
    // 直接压在壁纸上的字：状态栏、图标名、时间、翻页点
    for (const { el, r } of labels) {
      if (!r.width) continue;
      const pg = el.parentElement?.closest(".g") as ElX | null;
      const unders = pg && pg._eff ? [pg._eff] : this.sampler.bands(r);
      let ink: string, tsh: string;
      if (b.inkMode === "custom") {
        const c = hex2rgb(b.inkColor), d = isDarkInk(b.inkColor), lo = Math.min(...unders.map((u) => contrast(c, u)));
        ink = b.inkColor; tsh = d ? (lo < 4.5 ? WP_TSH_D : "0 0 3px rgba(255,255,255,.4)") : lo < 4.5 ? WP_TSH_L : "0 1px 2px rgba(15,30,55,.45)";
      } else {
        const d = inkOfBands(unders) === "d";
        ink = d ? "#26303d" : "#fff"; tsh = d ? WP_TSH_D : WP_TSH_L;
      }
      el.style.setProperty("--g-wpink", ink); el.style.setProperty("--g-wptsh", tsh);
    }
    return inkChanged;
  }
}

export const engine = new GlassEngine();
