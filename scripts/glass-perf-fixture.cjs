// Deterministic DOM/clock fixture. Executes the repo's actual grid, glass engine, blur and mask code.
// From repo root:
//   mkdir -p /tmp/echo-perf-base
//   git archive 9b432bf components/glass components/home/grid.ts lib | tar -x -C /tmp/echo-perf-base
//   node scripts/glass-perf-fixture.cjs /tmp/echo-perf-base > /tmp/echo-perf-before.json
//   node scripts/glass-perf-fixture.cjs > /tmp/echo-perf-after.json
//   MESA_SHADER_CACHE_DISABLE=true python3 scripts/glass-perf-pixels.py /tmp/echo-perf-before.json /tmp/echo-perf-after.json
// Pass --without-scenes to omit GL recordings. Timings are Node CPU with mocked DOM/WebGL
// calls. They exclude browser style/layout work, GPU work and compositor time.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function fixture(sourceRoot, duplicateWallpaper = false) {
  const root = sourceRoot || path.join(__dirname, "..");
  const modules = new Map();
  let time = 0, id = 0, reads = 0, uploads = 0, canvases = 0, issued = 0;
  const queue = new Map(), timers = new Map(), programs = [], textures = [], draws = [];
  const imageRequests = [];
  const constants = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, TEXTURE0: 0, TEXTURE1: 1,
    TEXTURE2: 2, TEXTURE3: 3, NO_ERROR: 0, MAX_TEXTURE_SIZE: 0x0d33,
    SCISSOR_TEST: 0x0c11, BLEND: 0x0be2,
  };
  let active = 0, program, tracing = false, scissor = null, blend = false;
  const deleted = { textures: 0, programs: 0, buffers: 0, shaders: 0 };
  const bound = [];
  const gl = new Proxy({
    ...constants,
    getParameter: () => 4096, getError: () => 0,
    getShaderParameter: () => true, getProgramParameter: () => true, getAttribLocation: () => 0,
    createShader: (type) => ({ type }), shaderSource: (shader, src) => { shader.src = src; },
    createProgram: () => ({ shaders: {}, uniforms: {} }),
    attachShader: (p, s) => { p.shaders[s.type] = s.src; },
    linkProgram: (p) => { p.id = programs.push(p.shaders) - 1; },
    useProgram: (p) => { program = p; },
    getUniformLocation: (p, name) => ({ p, name }),
    createTexture: () => textures.push(null), createBuffer: () => ({}),
    deleteTexture: () => { deleted.textures++; }, deleteProgram: () => { deleted.programs++; },
    deleteBuffer: () => { deleted.buffers++; }, deleteShader: () => { deleted.shaders++; },
    activeTexture: (unit) => { active = unit; },
    bindTexture: (_, tex) => { bound[active] = tex; },
    texImage2D: (...args) => {
      uploads++;
      const source = args[5];
      const [w, h, bytes] = args.length === 9 ? [args[3], args[4], args[8]] :
        [source.naturalWidth ?? source.width, source.naturalHeight ?? source.height, source.pixels()];
      textures[bound[active] - 1] = [w, h, Buffer.from(bytes).toString("base64")];
    },
    enable: (key) => { if (key === constants.BLEND) blend = true; },
    disable: (key) => { if (key === constants.BLEND) blend = false; if (key === constants.SCISSOR_TEST) scissor = null; },
    scissor: (...box) => { scissor = box; },
    drawArrays: () => { if (tracing) draws.push({ program: program.id, textures: [...bound], uniforms: { ...program.uniforms }, scissor, blend }); },
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key.startsWith("uniform")) return (loc, ...args) => {
        if (tracing) loc.p.uniforms[loc.name] = [key.slice(7), ...args.map((x) => typeof x === "number" ? x : Array.from(x))];
      };
      return () => {};
    },
  });

  const W = 390, H = 844;
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  class Element extends EventTarget {
    constructor(box = rect(0, 0, W, H)) {
      super();
      this.box = box;
      this.dataset = {};
      this.style = { setProperty() {} };
      this.attributes = new Set();
      this.classList = { toggle() {}, add() {}, remove() {} };
    }
    get clientWidth() { return this.box.width; }
    get clientHeight() { return this.box.height; }
    get offsetWidth() { reads++; return this.box.width; }
    getBoundingClientRect() { reads++; return this.box; }
    setAttribute(key) { this.attributes.add(key); }
    hasAttribute(key) { return this.attributes.has(key); }
    removeAttribute(key) { this.attributes.delete(key); }
    toggleAttribute(key, on) { if (on) this.setAttribute(key); else this.removeAttribute(key); }
    closest() { return null; }
    contains() { return false; }
  }
  const wallpaper = (x, y) => [(x * 13 + y * 3) % 211 + 24, (x * 5 + y * 7) % 231 + 12, (x * 2 + y * 3) % 193 + 40, 255];
  function raster(w, h, sample) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(sample(x, y), (y * w + x) * 4);
    return data;
  }
  class Canvas extends Element {
    getContext(kind) {
      if (kind === "webgl") return gl;
      return { drawImage() {}, getImageData: (_, __, w, h) => ({ data: raster(w, h, wallpaper) }) };
    }
    pixels() { return raster(this.width, this.height, wallpaper); }
  }
  class Image {
    naturalWidth = 390;
    naturalHeight = 844;
    set src(url) {
      imageRequests.push(url);
      if (duplicateWallpaper) timers.set(++id, { fn: () => this.onload?.(), at: time + 20 });
      else this.onload?.();
    }
    pixels() { return raster(this.naturalWidth, this.naturalHeight, wallpaper); }
  }
  const browser = new EventTarget(), document = new EventTarget();
  const rootElement = new Element(), canvas = new Canvas(), wall = new Element();
  const registered = [];
  Object.assign(document, {
    hidden: false, documentElement: rootElement,
    createElement() { canvases++; return new Canvas(); },
    querySelectorAll: (query) => query === ".bty .g" ? registered : [],
  });
  Object.assign(browser, {
    devicePixelRatio: 2,
    setTimeout(fn, ms) { timers.set(++id, { fn, at: time + ms }); return id; },
    clearTimeout: (key) => timers.delete(key),
  });
  const storage = new Map();
  const globals = {
    window: browser, document, innerWidth: W, innerHeight: H, Image, HTMLImageElement: Image,
    location: { search: "" }, performance: { now: () => time },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    process: { env: { NODE_ENV: "production" } }, BroadcastChannel: undefined,
    getComputedStyle() { reads++; return { borderTopLeftRadius: "22px" }; },
    requestAnimationFrame(fn) { issued++; queue.set(++id, fn); return id; },
    cancelAnimationFrame: (key) => queue.delete(key),
    setTimeout: browser.setTimeout, clearTimeout: browser.clearTimeout,
  };
  const load = (name) => {
    if (modules.has(name)) return modules.get(name);
    const file = path.join(root, name + ".ts");
    const source = fs.readFileSync(file, "utf8");
    const { outputText } = ts.transpileModule(source, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext } });
    const exports = {};
    modules.set(name, exports);
    const resolve = (specifier) => load(specifier.startsWith("@/") ? specifier.slice(2) : path.posix.join(path.posix.dirname(name), specifier));
    new Function("exports", "require", ...Object.keys(globals), outputText)(exports, resolve, ...Object.values(globals));
    return exports;
  };
  const { engine } = load("components/glass/engine");
  const { HomeGrid } = load("components/home/grid");
  const pager = new Element(rect(0, 44, W, 700)), pages = new Element(rect(0, 44, W * 2, 700));
  const grid = new HomeGrid(pager, pages, new Element(), {});
  grid.G.W = W; grid.G.pages = 2; grid.lastH = pager.clientHeight;
  function cell(x, y, w, h, isText) {
    const el = new Element(rect(x, y, w, h)), g = new Element(el.box);
    g.getBoundingClientRect = () => {
      reads++;
      const d = grid.drag?.el === el ? grid.drag : null;
      return rect(d ? d.x + grid.PG.xNow : x + grid.PG.xNow, d ? d.y + 44 : y, w, h);
    };
    if (isText) g.setAttribute("data-glass-text");
    grid.G.cells.push({ el, g });
    return { el, g };
  }
  const clock = cell(18, 70, 354, 92, true);
  const chat = cell(18, 180, 354, 158);
  chat.g.setAttribute("data-glass-clear");
  cell(18, 356, 354, 158);
  cell(18, 540, 170, 160);
  cell(202, 540, 170, 160);
  cell(408, 180, 354, 158);
  const dock = new Element(rect(18, 752, 354, 65));
  registered.push(dock);
  const mask = load("components/glass/text-mask").textHeightField({ width: 354, height: 92 }, {
    getImageData: (_, __, width, height) => ({ data: raster(width, height, (x, y) => {
      const col = (x - 24) % 76, digit = Math.floor((x - 24) / 76);
      const ink = digit >= 0 && digit < 4 && y >= 13 && y < 79 && col >= 0 && col < 48 &&
        (col < 8 || col >= 40 || y < 21 || y >= 71 || digit % 2 && y >= 42 && y < 49);
      return [0, 0, 0, ink ? 255 : 0];
    }) }),
  }, 1);
  mask.ink = [24 / 354, 13 / 92, 276 / 354, 66 / 92];
  engine.init(canvas, wall);
  engine.setLook({
    theme: "glass", quality: "hd", tint: "#e0bdd7", me: "#ffdbe2", icon: "#f8f8fb", iconA: 88,
    motion: 0, P: { refract: 26, tint: 6, blur: 2, edge: 25, shine: 13, wobble: 15 },
    desktop: { tint: { color: "#ecb8cf", reduceTransparency: false } },
  });
  engine.setHome({ entries: grid.entries, dragged: grid.dragged, restRect: grid.restRect, sync: grid.sync });
  engine.addTicker(grid.tick);
  engine.enterWall(true);
  engine.register(dock, true);
  engine.setTextMask(clock.g, mask, { tint: 28, dispersion: true, frost: 60 });
  engine.setWallpaper("/fixture");
  if (duplicateWallpaper) engine.setWallpaper("/fixture");
  function step(ms = 1000 / 60) {
    time += ms;
    for (const [key, timer] of [...timers]) if (timer.at <= time && timers.delete(key)) timer.fn();
    const next = [...queue.values()];
    queue.clear();
    for (const frame of next) frame(time);
  }
  function measure(n, beforeFrame = () => {}) {
    const start = [engine.frames, issued, reads, uploads, canvases], durations = [];
    for (let i = 0; i < n; i++) {
      const start = process.hrtime.bigint();
      beforeFrame(i);
      step();
      durations.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    durations.sort((a, b) => a - b);
    const [frames, raf, layoutReads, textureUploads, tempCanvases] = [engine.frames, issued, reads, uploads, canvases].map((x, i) => x - start[i]);
    return { frames, raf, layoutReads, textureUploads, tempCanvases, medianMs: durations[Math.floor(n / 2)], p95Ms: durations[Math.floor(n * .95)] };
  }
  return { engine, grid, chat, step, measure, browser, document, queue, timers, load,
    deleted, totals: () => ({ uploads, canvases, imageRequests: imageRequests.length }),
    capture() {
      draws.length = 0;
      tracing = true;
      engine.invalidate();
      step();
      tracing = false;
      return { width: canvas.width, height: canvas.height, programs: [...programs], textures: [...textures], draws: [...draws] };
    } };
}

if (require.main === module) {
  const sourceRoot = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
  const withScenes = !process.argv.includes("--without-scenes");
  const f = fixture(sourceRoot);
  f.measure(40);
  const warmup = f.totals();
  assert.equal(warmup.uploads, 4, "wallpaper, two blur maps and mask must reach GL");
  const scene = withScenes ? f.capture() : undefined;
  for (let i = 0; i < 20; i++) f.step();
  const idle = f.measure(600);
  f.engine.setLook({ ...f.engine.look, motion: 1, P: { ...f.engine.look.P, wobble: 0 } });
  for (let i = 0; i < 20; i++) f.step();
  const zeroWobble = f.measure(600);
  f.engine.setLook({ ...f.engine.look, P: { ...f.engine.look.P, wobble: 15 } });
  const animated = f.measure(600);
  const animatedScene = withScenes ? f.capture() : undefined;
  f.engine.setLook({ ...f.engine.look, motion: 0 });
  const d = { el: f.chat.el, offX: 12, offY: 12, cx: 100, cy: 200, x: 0, y: 0, t: "" };
  f.grid.drag = d;
  const drag = f.measure(240, (i) => {
    d.cx = 160 + 68 * Math.sin(i * .09); d.cy = 320 + 68 * Math.cos(i * .09);
    f.engine.requestFrame();
  });
  const held = f.measure(120);
  f.grid.drag = null;
  f.engine.invalidate();
  const swipe = f.measure(120, (i) => { f.grid.PG.want = -390 * ((i % 60) / 60); f.engine.requestFrame(); });
  f.engine.invalidate();
  f.browser.dispatchEvent(new Event("scroll"));
  f.document.hidden = true;
  f.document.dispatchEvent(new Event("visibilitychange"));
  const pendingOnHide = { raf: f.queue.size, timers: f.timers.size };
  const hidden = f.measure(600);
  f.document.hidden = false;
  f.document.dispatchEvent(new Event("visibilitychange"));
  const resume = f.measure(1);
  const beforeExit = { ...f.deleted };
  f.browser.dispatchEvent(new Event("pagehide"));
  const freedOnExit = Object.fromEntries(Object.entries(f.deleted).map(([name, count]) => [name, count - beforeExit[name]]));
  const duplicate = fixture(sourceRoot, true);
  duplicate.measure(40);
  const duplicateWallpaper = duplicate.totals();
  console.log(JSON.stringify({ warmup, duplicateWallpaper, idle, zeroWobble, animated, drag, held, swipe,
    pendingOnHide, hidden, resume, freedOnExit, scene, animatedScene }));
}
module.exports = { fixture };
