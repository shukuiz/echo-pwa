"use client";
/*
 * 通话光球：移植自 ElevenLabs UI 的 Orb 组件（https://github.com/elevenlabs/ui，MIT License，
 * Copyright (c) ElevenLabs）。原版用 three.js + react-three-fiber 和一张线上的噪声图；
 * 这里改成不依赖任何库的 WebGL2 全屏片元着色器，着色器逻辑保持原样。
 * 噪声图用原版那张（放在 public/orb-perlin.png），加载前先用 canvas 画的顶一下；
 * 颜色按 three.js 的做法先从 sRGB 换成线性值再送进着色器，不然会偏淡发白。
 * 完整许可见 docs/THIRD_PARTY_NOTICES.md。
 */
import { useEffect, useRef } from "react";

export type OrbState = "idle" | "listening" | "thinking" | "talking";

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

// 片元着色器：除了版本头 / 输出变量 / 圆形裁切，其余和 ElevenLabs Orb 一致
const FRAG = `#version 300 es
precision highp float;
uniform float uTime;
uniform float uAnimation;
uniform float uInverted;
uniform float uOffsets[7];
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform float uInputVolume;
uniform float uOutputVolume;
uniform float uOpacity;
uniform sampler2D uPerlinTexture;
in vec2 vUv;
out vec4 fragColor;
const float PI = 3.14159265358979323846;

bool drawOval(vec2 polarUv, vec2 polarCenter, float a, float b, bool reverseGradient, float softness, out vec4 color) {
  vec2 p = polarUv - polarCenter;
  float oval = (p.x * p.x) / (a * a) + (p.y * p.y) / (b * b);
  float edge = smoothstep(1.0, 1.0 - softness, oval);
  if (edge > 0.0) {
    float gradient = reverseGradient ? (1.0 - (p.x / a + 1.0) / 2.0) : ((p.x / a + 1.0) / 2.0);
    gradient = mix(0.5, gradient, 0.1);
    color = vec4(vec3(gradient), 0.85 * edge);
    return true;
  }
  return false;
}
vec3 colorRamp(float g, vec3 c1, vec3 c2, vec3 c3, vec3 c4) {
  if (g < 0.33) return mix(c1, c2, g * 3.0);
  else if (g < 0.66) return mix(c2, c3, (g - 0.33) * 3.0);
  return mix(c3, c4, (g - 0.66) * 3.0);
}
vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float noise2D(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float n = mix(mix(dot(hash2(i), f), dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
                mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);
  return 0.5 + 0.5 * n;
}
float sharpRing(vec3 d, float time) {
  float noise = mix(noise2D(vec2(d.x, time) * 5.0), noise2D(vec2(d.y, time) * 5.0), d.z);
  noise = (noise - 0.5) * 2.5;
  return 1.0 + noise * 0.3 * 1.5;
}
float smoothRing(vec3 d, float time) {
  float noise = mix(noise2D(vec2(d.x, time) * 6.0), noise2D(vec2(d.y, time) * 6.0), d.z);
  noise = (noise - 0.5) * 5.0;
  return 0.9 + noise * 0.2;
}
float flow(vec3 d, float time) {
  return mix(texture(uPerlinTexture, vec2(time, d.x / 2.0)).r, texture(uPerlinTexture, vec2(time, d.y / 2.0)).r, d.z);
}
void main() {
  vec2 uv = vUv * 2.0 - 1.0;
  float radius = length(uv);
  if (radius > 1.0) discard;
  float theta = atan(uv.y, uv.x);
  if (theta < 0.0) theta += 2.0 * PI;
  vec3 decomposed = vec3(theta / (2.0 * PI), mod(theta / (2.0 * PI) + 0.5, 1.0) + 1.0, abs(theta / PI - 1.0));
  float n0 = flow(decomposed, radius * 0.03 - uAnimation * 0.2) - 0.5;
  theta += n0 * mix(0.08, 0.25, uOutputVolume);
  vec4 color = vec4(1.0);
  float originalCenters[7] = float[7](0.0, 0.5 * PI, 1.0 * PI, 1.5 * PI, 2.0 * PI, 2.5 * PI, 3.0 * PI);
  float centers[7];
  for (int i = 0; i < 7; i++) centers[i] = originalCenters[i] + 0.5 * sin(uTime / 20.0 + uOffsets[i]);
  vec4 ovalColor;
  for (int i = 0; i < 7; i++) {
    float noise = texture(uPerlinTexture, vec2(mod(centers[i] + uTime * 0.05, 1.0), 0.5)).r;
    float a = 0.5 + noise * 0.3;
    float b = noise * mix(3.5, 2.5, uInputVolume);
    bool reverseGradient = (i % 2 == 1);
    float distTheta = min(abs(theta - centers[i]), min(abs(theta + 2.0 * PI - centers[i]), abs(theta - 2.0 * PI - centers[i])));
    if (drawOval(vec2(distTheta, radius), vec2(0.0), a, b, reverseGradient, 0.6, ovalColor)) {
      color.rgb = mix(color.rgb, ovalColor.rgb, ovalColor.a);
      color.a = max(color.a, ovalColor.a);
    }
  }
  float ringRadius1 = sharpRing(decomposed, uTime * 0.1);
  float ringRadius2 = smoothRing(decomposed, uTime * 0.1);
  float inputRadius1 = radius + uInputVolume * 0.2;
  float inputRadius2 = radius + uInputVolume * 0.15;
  float opacity1 = mix(0.2, 0.6, uInputVolume);
  float opacity2 = mix(0.15, 0.45, uInputVolume);
  float ringAlpha1 = (inputRadius2 >= ringRadius1) ? opacity1 : 0.0;
  float ringAlpha2 = smoothstep(ringRadius2 - 0.05, ringRadius2 + 0.05, inputRadius1) * opacity2;
  float totalRingAlpha = max(ringAlpha1, ringAlpha2);
  color.rgb = 1.0 - (1.0 - color.rgb) * (1.0 - vec3(1.0) * totalRingAlpha);
  float luminance = mix(color.r, 1.0 - color.r, uInverted);
  color.rgb = colorRamp(luminance, vec3(0.0), uColor1, uColor2, vec3(1.0));
  float edge = smoothstep(1.0, 0.985, radius);
  color.a *= uOpacity * edge;
  fragColor = vec4(color.rgb * color.a, color.a);
}`;

/** 一张可平铺的柔和噪声图，代替原版从 CDN 下载的 perlin-noise.png */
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
// three.js 的 THREE.Color 会把 #hex 当 sRGB 换成线性值，原版光球的颜色就是这么来的
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const colorOf = (hex: string) => hexToRgb(hex).map(toLinear) as [number, number, number];
const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/**
 * state 决定自动动画；inputLevel / outputLevel（0–1）传进来时用真实音量（她说话 / TA 说话）
 * 不支持 WebGL2 的机器退回一个同色的渐变圆
 */
export default function Orb({ state = "idle", inputLevel, outputLevel, colors = ["#CADCFC", "#A0B9D1"], className = "" }: {
  state?: OrbState; inputLevel?: number; outputLevel?: number; colors?: [string, string]; className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ state, inputLevel, outputLevel, colors });
  live.current = { state, inputLevel, outputLevel, colors };
  const fallback = useRef(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) { fallback.current = true; canvas.style.display = "none"; canvas.parentElement?.classList.add("orb-fallback"); return; }
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
      return s;
    };
    let prog: WebGLProgram;
    try {
      prog = gl.createProgram()!;
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("link");
    } catch {
      canvas.style.display = "none"; canvas.parentElement?.classList.add("orb-fallback"); return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, noiseCanvas());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    let gone = false;
    const perlin = new Image();
    perlin.onload = () => {
      if (gone || gl.isContextLost()) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, perlin);
    };
    perlin.src = "/orb-perlin.png";
    const U = (n: string) => gl.getUniformLocation(prog, n);
    const u = { time: U("uTime"), anim: U("uAnimation"), inv: U("uInverted"), off: U("uOffsets"), c1: U("uColor1"), c2: U("uColor2"), vin: U("uInputVolume"), vout: U("uOutputVolume"), op: U("uOpacity"), tex: U("uPerlinTexture") };
    gl.uniform1i(u.tex, 0);
    gl.uniform1fv(u.off, new Float32Array(Array.from({ length: 7 }, () => Math.random() * Math.PI * 2)));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let raf = 0, last = performance.now(), time = 0, anim = 0.1, speed = 0.1, curIn = 0, curOut = 0, opacity = 0;
    let c1 = colorOf(live.current.colors[0]), c2 = colorOf(live.current.colors[1]);
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      time += dt * 0.5;
      opacity = Math.min(1, opacity + dt * 2);
      const L = live.current;
      const t = time * 2;
      let tin = 0, tout = 0.3;
      if (L.state === "listening") { tin = clamp01(0.55 + Math.sin(t * 3.2) * 0.35); tout = 0.45; }
      else if (L.state === "talking") { tin = clamp01(0.65 + Math.sin(t * 4.8) * 0.22); tout = clamp01(0.75 + Math.sin(t * 3.6) * 0.22); }
      else if (L.state === "thinking") { tin = clamp01(0.38 + 0.07 * Math.sin(t * 0.7) + 0.05 * Math.sin(t * 2.1) * Math.sin(t * 0.37 + 1.2)); tout = clamp01(0.48 + 0.12 * Math.sin(t * 1.05 + 0.6)); }
      // 有真实音量就用真实的（她说话时 input 跟着麦克风走）
      if (typeof L.inputLevel === "number" && L.state === "listening") tin = clamp01(0.25 + L.inputLevel * 1.6);
      if (typeof L.outputLevel === "number" && L.state === "talking") tout = clamp01(0.45 + L.outputLevel);
      curIn += (tin - curIn) * 0.2; curOut += (tout - curOut) * 0.2;
      const ts = 0.1 + (1 - Math.pow(curOut - 1, 2)) * 0.9;
      speed += (ts - speed) * 0.12; anim += dt * speed;
      const t1 = colorOf(L.colors[0]), t2 = colorOf(L.colors[1]);
      c1 = c1.map((v, i) => v + (t1[i] - v) * 0.08) as typeof c1; c2 = c2.map((v, i) => v + (t2[i] - v) * 0.08) as typeof c2;
      resize();
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.time, time); gl.uniform1f(u.anim, anim); gl.uniform1f(u.inv, document.documentElement.classList.contains("dark") ? 1 : 0);
      gl.uniform3fv(u.c1, c1); gl.uniform3fv(u.c2, c2); gl.uniform1f(u.vin, curIn); gl.uniform1f(u.vout, curOut); gl.uniform1f(u.op, opacity);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const onLost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(raf); };
    canvas.addEventListener("webglcontextlost", onLost);
    return () => { gone = true; cancelAnimationFrame(raf); canvas.removeEventListener("webglcontextlost", onLost); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
  }, []);

  return (
    <div className={`ec-orb ${className}`} style={{ ["--orb-c1" as string]: colors[0], ["--orb-c2" as string]: colors[1] }}>
      <canvas ref={ref} className="h-full w-full" />
    </div>
  );
}
