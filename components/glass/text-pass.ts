import type { GlassClockSettings } from "@/lib/glassclock";
import { blurPixels } from "./blur";
import type { TextMask } from "./text-mask";

export type TextLook = Pick<GlassClockSettings, "tint" | "dispersion" | "frost">;
type TextEntry = { el: HTMLElement; x: number; y: number; w: number; h: number; clip?: [number, number] | null; clipX?: [number, number] };
type TextRecord = { mask?: TextMask; look: TextLook; texture?: WebGLTexture; uploaded?: TextMask };

const FS = `
precision highp float;
uniform sampler2D uMask, uSoft, uFrost;
uniform vec2 uRes, uScale, uStep;
uniform vec4 uBox, uInk;
uniform vec3 uLook;
uniform vec3 uColor;
float heightAt(vec2 uv) { return texture2D(uMask, uv).r; }
vec3 wallAt(vec2 uv, float frost) {
  return mix(texture2D(uSoft, uv).rgb, texture2D(uFrost, uv).rgb, frost);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  vec2 uv = (px - uBox.xy) / uBox.zw;
  if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
  vec4 mask = texture2D(uMask, uv);
  float shadow = mask.b * .18 * (1. - mask.a);
  if (mask.a < .004) {
    if (shadow < .002) discard;
    gl_FragColor = vec4(0., 0., 0., shadow);
    return;
  }
  vec2 slope = vec2(
    heightAt(uv + vec2(uStep.x, 0.)) - heightAt(uv - vec2(uStep.x, 0.)),
    heightAt(uv + vec2(0., uStep.y)) - heightAt(uv - vec2(0., uStep.y))
  ) / (2. * uStep * uBox.zw);
  vec2 samplePx = px - slope * (14. / 3.);
  float centerY = uBox.y + uBox.w * (uInk.y + uInk.w * .5);
  samplePx.y = centerY + (samplePx.y - centerY) * .92;
  vec2 toUV = uScale / uRes;
  vec2 wallUV = samplePx * toUV;
  float frost = min(1., mask.g * uLook.y);
  vec3 color = wallAt(wallUV, frost);
  if (uLook.z > .5) {
    vec2 split = slope * 2. * toUV;
    color.r = wallAt(wallUV - split, frost).r;
    color.b = wallAt(wallUV + split, frost).b;
  }
  color = color * (.9 - uLook.x) + uColor * uLook.x + .10;
  float v = clamp((uv.y - uInk.y) / uInk.w, 0., 1.);
  float sheen = (uv.x - uInk.x - uInk.z * .3) * uBox.z / 60.;
  color = color * (1.08 - .16 * v) + .10 * exp(-sheen * sheen) * (1. - v);
  float light = dot(normalize(vec3(slope, .02)).xy, vec2(-.7, -.7));
  float bright = max(light, 0.);
  float dark = max(-light, 0.);
  float edge = min(length(slope) * 90., 1.);
  float rim = 1. - smoothstep(.6, .8, mask.g * 10.);
  color += .30 * rim + (.30 * bright * bright - .06 * dark * dark) * edge;
  float alpha = mask.a + shadow;
  gl_FragColor = vec4(clamp(color, 0., 1.) * mask.a / alpha, alpha);
}`;

export class TextGlassPass {
  private records = new Map<HTMLElement, TextRecord>();
  private program?: WebGLProgram;
  private failed = false;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private wallpaper?: { image: HTMLImageElement; width: number; height: number };
  private softTexture?: WebGLTexture;
  private frostTexture?: WebGLTexture;
  private wallpaperReady = false;

  constructor(private gl: WebGLRenderingContext, private vertex: string, private attrib: number) {}

  setWallpaper(image: HTMLImageElement, cssWidth: number, cssHeight: number) {
    if (!cssWidth || !cssHeight || this.failed) return;
    const width = Math.round(cssWidth), height = Math.round(cssHeight);
    if (this.wallpaper?.image === image && this.wallpaper.width === width && this.wallpaper.height === height) return;
    this.wallpaper = { image, width, height };
    this.wallpaperReady = false;

    // Both maps use viewport coordinates. Resize and filter them once, before any animation draws.
    const scale = Math.min(1, 960 / Math.max(width, height), Math.sqrt(360_000 / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const cover = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    const w = image.naturalWidth * cover, h = image.naturalHeight * cover;
    ctx.imageSmoothingQuality = "high";
    try {
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      const source = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const soft = new Uint8Array(source);
      const frost = new Uint8Array(source);
      blurPixels(soft, canvas.width, canvas.height, 2 / 3 * scale);
      blurPixels(frost, canvas.width, canvas.height, 16 / 3 * scale);
      this.softTexture ??= this.gl.createTexture() ?? undefined;
      this.frostTexture ??= this.gl.createTexture() ?? undefined;
      if (!this.softTexture || !this.frostTexture) return;
      this.gl.activeTexture(this.gl.TEXTURE2);
      this.upload(this.softTexture, canvas.width, canvas.height, soft);
      this.gl.activeTexture(this.gl.TEXTURE3);
      this.upload(this.frostTexture, canvas.width, canvas.height, frost);
      this.wallpaperReady = this.gl.getError() === this.gl.NO_ERROR;
    } catch (error) {
      console.warn("玻璃时钟壁纸贴图失败，使用渐变数字", error);
    } finally {
      this.gl.activeTexture(this.gl.TEXTURE0);
    }
  }

  private upload(texture: WebGLTexture, width: number, height: number, pixels: Uint8Array) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }

  update(el: HTMLElement, mask: TextMask | undefined, look: TextLook) {
    const previous = this.records.get(el);
    this.records.set(el, { ...previous, mask, look });
  }

  remove(el: HTMLElement) {
    const record = this.records.get(el);
    if (record?.texture) this.gl.deleteTexture(record.texture);
    this.records.delete(el);
    el.removeAttribute("data-clock-gl");
  }

  dispose() {
    for (const el of this.records.keys()) this.remove(el);
    if (this.softTexture) this.gl.deleteTexture(this.softTexture);
    if (this.frostTexture) this.gl.deleteTexture(this.frostTexture);
    if (this.program) this.gl.deleteProgram(this.program);
  }

  private init() {
    const { gl } = this;
    const vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER), program = gl.createProgram();
    if (!vs || !fs || !program) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (program) gl.deleteProgram(program);
      this.failed = true;
      return;
    }
    gl.shaderSource(vs, this.vertex); gl.compileShader(vs);
    gl.shaderSource(fs, FS); gl.compileShader(fs);
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, this.attrib, "p");
    gl.linkProgram(program);
    this.failed = !gl.getProgramParameter(program, gl.LINK_STATUS);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (this.failed) {
      console.warn("玻璃时钟着色器失败，使用渐变数字", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return;
    }
    this.program = program;
    for (const name of ["uMask", "uSoft", "uFrost", "uRes", "uScale", "uStep", "uBox", "uInk", "uLook", "uColor"]) {
      this.u[name] = gl.getUniformLocation(program, name);
    }
  }

  draw(entries: TextEntry[], ox: number, oy: number, scale: [number, number], res: HTMLCanvasElement,
    color: [number, number, number]) {
    if (!entries.length || this.failed) return;
    if (!this.wallpaperReady) {
      for (const { el } of entries) el.removeAttribute("data-clock-gl");
      return;
    }
    if (!this.program) this.init();
    if (!this.program) return;
    const { gl, u } = this, [sx, sy] = scale;
    gl.useProgram(this.program);
    gl.uniform1i(u.uMask, 1); gl.uniform1i(u.uSoft, 2); gl.uniform1i(u.uFrost, 3);
    gl.uniform2f(u.uRes, res.width, res.height); gl.uniform2f(u.uScale, sx, sy);
    gl.uniform3f(u.uColor, color[0] / 255, color[1] / 255, color[2] / 255);
    gl.activeTexture(gl.TEXTURE1);
    gl.enable(gl.SCISSOR_TEST); gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const entry of entries) {
      const record = this.records.get(entry.el), mask = record?.mask;
      if (!record || !mask) { entry.el.removeAttribute("data-clock-gl"); continue; }
      const left = Math.max(0, Math.floor((Math.max(entry.x, entry.clipX?.[0] ?? -Infinity) - ox) * sx));
      const right = Math.min(res.width, Math.ceil((Math.min(entry.x + entry.w, entry.clipX?.[1] ?? Infinity) - ox) * sx));
      const top = Math.max(0, Math.floor((Math.max(entry.y, entry.clip?.[0] ?? -Infinity) - oy) * sy));
      const bottom = Math.min(res.height, Math.ceil((Math.min(entry.y + entry.h, entry.clip?.[1] ?? Infinity) - oy) * sy));
      if (left >= right || top >= bottom) continue;
      if (!record.texture) record.texture = gl.createTexture() ?? undefined;
      if (!record.texture) continue;
      if (record.uploaded !== mask) {
        this.upload(record.texture, mask.width, mask.height, mask.pixels);
        if (gl.getError() !== gl.NO_ERROR) { entry.el.removeAttribute("data-clock-gl"); continue; }
        record.uploaded = mask;
      } else gl.bindTexture(gl.TEXTURE_2D, record.texture);
      gl.scissor(left, res.height - bottom, right - left, bottom - top);
      gl.uniform2f(u.uStep, 1 / mask.width, 1 / mask.height);
      gl.uniform4f(u.uBox, entry.x - ox, entry.y - oy, entry.w, entry.h);
      gl.uniform4f(u.uInk, ...mask.ink);
      const { tint, frost, dispersion } = record.look;
      const tintMix = tint <= 28 ? tint / 100 : .28 + .62 * (tint - 28) / 72;
      gl.uniform3f(u.uLook, tintMix, frost / 60, Number(dispersion));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!entry.el.hasAttribute("data-clock-gl")) entry.el.setAttribute("data-clock-gl", "");
    }
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
  }
}
