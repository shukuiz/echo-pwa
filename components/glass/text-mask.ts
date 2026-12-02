import { blurPixels } from "./blur";

export type TextMask = ReturnType<typeof textHeightField> & { ink: [number, number, number, number] };

/** Squared Euclidean distance to the nearest pixel outside the glyph. */
function squaredDistances(alpha: Uint8Array, width: number, height: number) {
  const horizontal = new Float32Array(alpha.length);
  const output = new Float32Array(alpha.length);
  const far = width + height;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let outside = -far;
    for (let x = 0; x < width; x++) {
      if (alpha[row + x] < 128) outside = x;
      horizontal[row + x] = (x - outside) ** 2;
    }
    outside = width + far;
    for (let x = width - 1; x >= 0; x--) {
      if (alpha[row + x] < 128) outside = x;
      horizontal[row + x] = Math.min(horizontal[row + x], (outside - x) ** 2);
    }
  }

  // For each column, find the lower envelope of the distance parabolas from its rows.
  const rows = new Int32Array(height);
  const starts = new Float32Array(height + 1);
  starts[0] = -Infinity;
  for (let x = 0; x < width; x++) {
    let end = 0;
    rows[0] = 0;
    starts[1] = Infinity;
    for (let y = 1; y < height; y++) {
      let intersection: number;
      while (true) {
        const row = rows[end];
        intersection = (horizontal[y * width + x] - horizontal[row * width + x]) / (2 * (y - row)) + (y + row) / 2;
        if (intersection > starts[end]) break;
        end--;
      }
      rows[++end] = y;
      starts[end] = intersection;
      starts[end + 1] = Infinity;
    }
    end = 0;
    for (let y = 0; y < height; y++) {
      while (starts[end + 1] < y) end++;
      const row = rows[end];
      output[y * width + x] = horizontal[row * width + x] + (y - row) ** 2;
    }
  }
  return output;
}

/** RGBA: bevel height, inward distance (0–10 CSS px), shifted shadow, glyph coverage. */
export function textHeightField(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, scale: number) {
  const { width, height } = canvas;
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
  blurPixels(alpha, width, height, scale / 3);
  const distances = squaredDistances(alpha, width, height);
  const field = new Uint8Array(alpha.length);
  const pixels = new Uint8Array(rgba.length);
  for (let i = 0; i < alpha.length; i++) {
    const distance = Math.sqrt(distances[i]) / scale;
    const bevel = Math.min(1, distance / 3);
    field[i] = Math.round(255 * Math.sqrt(1 - (1 - bevel) ** 2));
    pixels[i * 4 + 1] = Math.round(255 * Math.min(1, distance / 10));
    pixels[i * 4 + 3] = alpha[i];
  }
  blurPixels(field, width, height, scale * .5);
  blurPixels(alpha, width, height, scale * 5);
  const shift = Math.round(scale * 3) * width;
  for (let i = 0; i < field.length; i++) {
    pixels[i * 4] = field[i];
    pixels[i * 4 + 2] = i < shift ? 0 : alpha[i - shift];
  }
  return { width, height, pixels };
}
