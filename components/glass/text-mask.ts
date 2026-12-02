export type TextMask = { width: number; height: number; pixels: Uint8Array };

/** 三级分离盒滤波近似高斯。亮度存软化高度，alpha 保留字形的原始覆盖率。 */
export function textHeightField(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, radius: number): TextMask {
  const { width, height } = canvas;
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const field = new Uint8Array(width * height), tmp = new Uint8Array(field.length);
  const pixels = new Uint8Array(field.length * 2);
  for (let i = 0; i < field.length; i++) field[i] = pixels[i * 2 + 1] = rgba[i * 4 + 3];
  const size = radius * 2 + 1;
  function blur(from: Uint8Array, into: Uint8Array, length: number, lines: number, step: number, lineStep: number) {
    for (let line = 0; line < lines; line++) {
      const base = line * lineStep;
      let sum = 0;
      for (let j = 0; j <= radius && j < length; j++) sum += from[base + j * step];
      for (let j = 0; j < length; j++) {
        into[base + j * step] = sum / size;
        if (j - radius >= 0) sum -= from[base + (j - radius) * step];
        if (j + radius + 1 < length) sum += from[base + (j + radius + 1) * step];
      }
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    blur(field, tmp, width, height, 1, width);
    blur(tmp, field, height, width, width, 1);
  }
  for (let i = 0; i < field.length; i++) pixels[i * 2] = field[i];
  return { width, height, pixels };
}
