import type { GlassClockSettings } from "@/lib/glassclock";
import type { TextMask } from "./text-mask";
import { WALL_UV } from "./wall-shader";

type TextLook = Pick<GlassClockSettings, "refract" | "tint" | "shine" | "dispersion">;
type TextEntry = { el: HTMLElement; x: number; y: number; w: number; h: number; clip?: [number, number] | null; clipX?: [number, number] };
type TextRecord = { mask?: TextMask; look: TextLook; texture?: WebGLTexture; uploaded?: TextMask };

const FS = `
precision highp float;
uniform sampler2D uTex, uMask;
uniform vec2 uRes, uImg, uScale, uStep;
uniform vec4 uBox, uLook;
uniform vec3 uColor;
${WALL_UV}
float heightAt(vec2 uv) { return texture2D(uMask, uv).r; }
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  vec2 uv = (px - uBox.xy) / uBox.zw;
  if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
  vec4 mask = texture2D(uMask, uv);
  if (mask.a < .004) discard;
  vec2 slope = vec2(
    heightAt(uv + vec2(uStep.x, 0.)) - heightAt(uv - vec2(uStep.x, 0.)),
    heightAt(uv + vec2(0., uStep.y)) - heightAt(uv - vec2(0., uStep.y))
  );
  vec3 n = normalize(vec3(-slope * 10., 1.));
  vec2 offset = -n.xy * uLook.x;
  vec3 color = texture2D(uTex, coverUV(px + offset)).rgb;
  if (uLook.w > .5) {
    vec2 split = n.xy * 1.5;
    color.r = texture2D(uTex, coverUV(px + offset - split)).r;
    color.b = texture2D(uTex, coverUV(px + offset + split)).b;
  }
  color = mix(color, uColor, uLook.y);
  float light = clamp(.5 + .7 * dot(n.xy, vec2(-.72,-.69)), 0., 1.);
  float fresnel = pow(1. - n.z, 2.);
  float rim = 1. - smoothstep(.025, .16, abs(mask.r - .50));
  float inner = 1. - smoothstep(.02, .14, abs(mask.r - .78));
  color *= 1. - inner * (.09 + .12 * (1. - light));
  color = mix(color, vec3(1., .96, .98), clamp((rim * (.23 + .63 * light) + .23 * fresnel * light) * uLook.z, 0., .94));
  gl_FragColor = vec4(color, mask.a);
}`;

export class TextGlassPass {
  private records = new Map<HTMLElement, TextRecord>();
  private program?: WebGLProgram;
  private failed = false;
  private u: Record<string, WebGLUniformLocation | null> = {};

  constructor(private gl: WebGLRenderingContext, private vertex: string, private attrib: number) {}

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

  private init() {
    const { gl } = this;
    const vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER), program = gl.createProgram();
    if (!vs || !fs || !program) { this.failed = true; return; }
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
    for (const name of ["uTex", "uMask", "uRes", "uImg", "uScale", "uStep", "uBox", "uLook", "uColor"]) this.u[name] = gl.getUniformLocation(program, name);
  }

  draw(entries: TextEntry[], ox: number, oy: number, scale: [number, number], res: HTMLCanvasElement,
    image: { width: number; height: number }, color: [number, number, number]) {
    if (!entries.length || this.failed) return;
    if (!this.program) this.init();
    if (!this.program) return;
    const { gl, u } = this, [sx, sy] = scale;
    gl.useProgram(this.program);
    gl.uniform1i(u.uTex, 0); gl.uniform1i(u.uMask, 1);
    gl.uniform2f(u.uRes, res.width, res.height); gl.uniform2f(u.uScale, sx, sy);
    gl.uniform2f(u.uImg, image.width, image.height);
    gl.uniform3f(u.uColor, color[0] / 255, color[1] / 255, color[2] / 255);
    gl.activeTexture(gl.TEXTURE1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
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
      gl.bindTexture(gl.TEXTURE_2D, record.texture);
      if (record.uploaded !== mask) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, mask.width, mask.height, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, mask.pixels);
        if (gl.getError() !== gl.NO_ERROR) { entry.el.removeAttribute("data-clock-gl"); continue; }
        record.uploaded = mask;
      }
      gl.scissor(left, res.height - bottom, right - left, bottom - top);
      gl.uniform2f(u.uStep, 1 / mask.width, 1 / mask.height);
      gl.uniform4f(u.uBox, entry.x - ox, entry.y - oy, entry.w, entry.h);
      const { refract, tint, shine, dispersion } = record.look;
      gl.uniform4f(u.uLook, refract * .29, tint / 100, shine / 100, Number(dispersion));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!entry.el.hasAttribute("data-clock-gl")) entry.el.setAttribute("data-clock-gl", "");
    }
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
  }
}
