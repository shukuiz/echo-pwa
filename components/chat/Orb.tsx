"use client";
/*
 * 自研柔光液体球。最早参考过 ElevenLabs UI Orb（MIT），现已不含其着色器代码。
 * 噪声贴图来源见 docs/THIRD_PARTY_NOTICES.md。
 */
import { useEffect, useRef } from "react";

export type OrbState = "idle" | "listening" | "thinking" | "talking";

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform float uPhase;
uniform float uRotation;
uniform float uWarp;
uniform float uGlow;
uniform vec3 uMain;
uniform vec3 uLight;
uniform vec3 uAccent;
uniform float uOpacity;
uniform float uTextureMix;
uniform sampler2D uFallbackTexture;
uniform sampler2D uPerlinTexture;
in vec2 vUv;
out vec4 fragColor;

float noiseAt(vec2 uv) {
  if (uTextureMix <= 0.0) return texture(uFallbackTexture, uv).r;
  if (uTextureMix >= 1.0) return texture(uPerlinTexture, uv).r;
  return mix(texture(uFallbackTexture, uv).r, texture(uPerlinTexture, uv).r, uTextureMix);
}

void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0) discard;

  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 uv = mat2(c, s, -s, c) * p * 0.5;
  vec2 drift = vec2(cos(uPhase), sin(uPhase));
  vec2 q = (vec2(
    noiseAt(uv * 0.16 + vec2(0.23, 0.61) + drift * vec2(0.075, 0.055)),
    noiseAt(uv * 0.19 + vec2(0.69, 0.24) + drift.yx * vec2(-0.055, 0.08))
  ) - 0.5) * 0.5;
  float f = noiseAt(uv * 0.15 + q * uWarp + vec2(0.43, 0.36) - drift * 0.07);
  vec3 color = mix(uLight, uMain, smoothstep(0.30, 0.70, f));

  float accent = noiseAt(uv * 0.17 + q * 0.12 + vec2(0.67, 0.71) + drift.yx * 0.06);
  color = mix(color, uAccent, 0.35 * smoothstep(0.57, 0.76, accent));

  vec2 fromHighlight = p - vec2(-0.35, -0.45);
  float highlight = 0.35 * exp(-dot(fromHighlight, fromHighlight) / 0.30);
  float rim = clamp((r - 0.75) / 0.25, 0.0, 1.0);
  color = mix(color, vec3(1.0), highlight);
  color = mix(color, vec3(1.0), 0.35 * rim * rim);
  color = mix(color, vec3(1.0), uGlow);

  float alpha = (1.0 - smoothstep(0.985, 1.0, r)) * uOpacity;
  fragColor = vec4(color * alpha, alpha);
}`;

/** 图片加载前用一张可平铺的 canvas 噪声图。 */
function noiseCanvas(size = 256): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const grid = 8;
  const rnd: number[] = [];
  let seed = 1337;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < grid * grid; i++) rnd.push(rand());
  const at = (x: number, y: number) => rnd[(((y % grid) + grid) % grid) * grid + (((x % grid) + grid) % grid)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0, amp = 0.6, freq = 1, total = 0;
      for (let o = 0; o < 3; o++) {
        const gx = (x / size) * grid * freq, gy = (y / size) * grid * freq;
        const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = smooth(gx - x0), fy = smooth(gy - y0);
        const s = (a: number, b: number) => at(a + o * 3, b + o * 5);
        const top = s(x0, y0) * (1 - fx) + s(x0 + 1, y0) * fx;
        const bot = s(x0, y0 + 1) * (1 - fx) + s(x0 + 1, y0 + 1) * fx;
        v += (top * (1 - fy) + bot * fy) * amp; total += amp; amp *= 0.5; freq *= 2;
      }
      const g = Math.round((v / total) * 255);
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = g; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((x) => x + x).join("") : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const DEFAULT_COLORS: [string, string] = ["#7E9FDA", "#E3ECFB"];
const IDLE_SPEED = (2 * Math.PI) / 18;

/**
 * state 决定自动动画；inputLevel / outputLevel（0–1）传进来时用真实音量（她说话 / TA 说话）
 * 不支持 WebGL2 的机器退回一个同色的渐变圆
 */
export default function Orb({ state = "idle", inputLevel, outputLevel, colors = DEFAULT_COLORS, accent = "#B9A8F0", className = "" }: {
  state?: OrbState;
  inputLevel?: number;
  outputLevel?: number;
  colors?: [string, string];
  accent?: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ state, inputLevel, outputLevel, colors, accent });
  live.current = { state, inputLevel, outputLevel, colors, accent };

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const showFallback = () => {
      canvas.style.display = "none";
      canvas.parentElement?.classList.add("orb-fallback");
    };
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) return showFallback();
    const program = gl.createProgram();
    if (!program) return showFallback();

    const attachShader = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(log || "shader");
      }
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    };
    try {
      attachShader(gl.VERTEX_SHADER, VERT);
      attachShader(gl.FRAGMENT_SHADER, FRAG);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("link");
    } catch {
      gl.deleteProgram(program);
      return showFallback();
    }

    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const uploadTexture = (unit: number, texture: WebGLTexture | null, source: TexImageSource) => {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    };
    const fallbackTexture = gl.createTexture();
    const perlinTexture = gl.createTexture();
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    uploadTexture(gl.TEXTURE0, fallbackTexture, noiseCanvas());
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fallbackTexture);

    let textureReady = false;
    let textureMix = 0;
    const perlin = new Image();
    perlin.onload = () => {
      if (gl.isContextLost()) return;
      uploadTexture(gl.TEXTURE1, perlinTexture, perlin);
      textureReady = true;
    };
    perlin.src = "/orb-perlin.png";

    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const u = {
      phase: uniform("uPhase"),
      rotation: uniform("uRotation"),
      warp: uniform("uWarp"),
      glow: uniform("uGlow"),
      main: uniform("uMain"),
      light: uniform("uLight"),
      accent: uniform("uAccent"),
      opacity: uniform("uOpacity"),
      textureMix: uniform("uTextureMix"),
    };
    gl.uniform1i(uniform("uFallbackTexture"), 0);
    gl.uniform1i(uniform("uPerlinTexture"), 1);
    gl.clearColor(0, 0, 0, 0);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let motionScale = reducedMotion.matches ? 0.25 : 1;
    let raf = 0;
    let last = performance.now();
    let time = 0;
    let phase = 0;
    let rotation = 0;
    let turnSpeed = 0;
    let speed = IDLE_SPEED;
    let warp = 0.25;
    let glow = 0;
    let curIn = 0;
    let curOut = 0;
    let opacity = 0;
    let main = hexToRgb(live.current.colors[0]);
    let light = hexToRgb(live.current.colors[1]);
    let tint = hexToRgb(live.current.accent);
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      // 保留原来的插值系数，以 60 FPS 为基准适配不同刷新率。
      const volumeEase = 1 - Math.pow(0.8, dt * 60);
      const motionEase = 1 - Math.pow(0.88, dt * 60);
      const colorEase = 1 - Math.pow(0.92, dt * 60);
      motionScale += ((reducedMotion.matches ? 0.25 : 1) - motionScale) * motionEase;
      const motionDt = dt * motionScale;
      time += motionDt;
      opacity = Math.min(1, opacity + dt * 2);
      if (textureReady) textureMix = Math.min(1, textureMix + dt * 2);

      const current = live.current;
      let targetIn = 0;
      let targetOut = 0.3;
      if (current.state === "listening") {
        targetIn = typeof current.inputLevel === "number"
          ? clamp01(0.25 + current.inputLevel * 1.6)
          : clamp01(0.55 + Math.sin(time * 3.2) * 0.35);
        targetOut = 0.45;
      } else if (current.state === "talking") {
        targetIn = clamp01(0.65 + Math.sin(time * 4.8) * 0.22);
        targetOut = typeof current.outputLevel === "number"
          ? clamp01(0.45 + current.outputLevel)
          : clamp01(0.75 + Math.sin(time * 3.6) * 0.22);
      } else if (current.state === "thinking") {
        targetIn = clamp01(0.38 + 0.07 * Math.sin(time * 0.7) + 0.05 * Math.sin(time * 2.1) * Math.sin(time * 0.37 + 1.2));
        targetOut = clamp01(0.48 + 0.12 * Math.sin(time * 1.05 + 0.6));
      }
      curIn += (targetIn - curIn) * volumeEase;
      curOut += (targetOut - curOut) * volumeEase;

      let targetSpeed = IDLE_SPEED;
      let targetWarp = 0.25;
      let targetGlow = 0;
      if (current.state === "listening") {
        targetSpeed += 0.28 * curIn;
        targetWarp += 0.15 * curIn;
        targetGlow = 0.09 * curIn;
      } else if (current.state === "talking") {
        targetSpeed += 0.55 * curOut;
        targetWarp += 0.24 * curOut + 0.04 * curIn;
        targetGlow = 0.18 * curOut;
      } else if (current.state === "thinking") {
        targetSpeed += 0.10 + 0.08 * curOut;
        targetWarp += 0.06 * curIn;
      }
      speed += (targetSpeed - speed) * motionEase;
      warp += (targetWarp - warp) * motionEase;
      glow += (targetGlow - glow) * motionEase;
      turnSpeed += ((current.state === "thinking" ? 0.18 : 0) - turnSpeed) * motionEase;
      phase = (phase + motionDt * speed) % (2 * Math.PI);
      rotation = (rotation + motionDt * turnSpeed) % (2 * Math.PI);

      const targetMain = hexToRgb(current.colors[0]);
      const targetLight = hexToRgb(current.colors[1]);
      const targetAccent = hexToRgb(current.accent);
      main = main.map((v, i) => v + (targetMain[i] - v) * colorEase) as typeof main;
      light = light.map((v, i) => v + (targetLight[i] - v) * colorEase) as typeof light;
      tint = tint.map((v, i) => v + (targetAccent[i] - v) * colorEase) as typeof tint;

      resize();
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.phase, phase);
      gl.uniform1f(u.rotation, rotation);
      gl.uniform1f(u.warp, warp);
      gl.uniform1f(u.glow, glow);
      gl.uniform3fv(u.main, main);
      gl.uniform3fv(u.light, light);
      gl.uniform3fv(u.accent, tint);
      gl.uniform1f(u.opacity, opacity);
      gl.uniform1f(u.textureMix, textureMix);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      raf = requestAnimationFrame(frame);
    };
    const onLost = () => {
      cancelAnimationFrame(raf);
      showFallback();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.style.removeProperty("display");
    canvas.parentElement?.classList.remove("orb-fallback");
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("webglcontextlost", onLost);
      perlin.onload = null;
      gl.useProgram(null);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(fallbackTexture);
      gl.deleteTexture(perlinTexture);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <div className={`ec-orb ${className}`} style={{ ["--orb-c1" as string]: colors[0], ["--orb-c2" as string]: colors[1] }}>
      <canvas ref={ref} className="h-full w-full" />
    </div>
  );
}
