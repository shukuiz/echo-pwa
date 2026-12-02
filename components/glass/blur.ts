/** Separable Gaussian for small kernels, three box passes for larger kernels. */
export function blurPixels(pixels: Uint8Array, width: number, height: number, sigma: number) {
  const channels = pixels.length / (width * height);
  const tmp = new Uint8Array(pixels.length);
  const passes = sigma > 1.5 ? 3 : 1;
  // Three boxes of width 2r+1 have variance r(r+1).
  const radius = passes === 3 ? Math.round(Math.sqrt(sigma ** 2 + .25) - .5) : Math.ceil(sigma * 3);
  const weights = Float32Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-.5 * ((i - radius) / sigma) ** 2));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const boxSize = radius * 2 + 1;

  function blur(from: Uint8Array, into: Uint8Array, length: number, lines: number, step: number, lineStep: number) {
    for (let line = 0; line < lines; line++) {
      for (let channel = 0; channel < channels; channel++) {
        const base = line * lineStep + channel;
        const at = (i: number) => from[base + Math.max(0, Math.min(length - 1, i)) * step];
        if (passes === 3) {
          let sum = 0;
          for (let k = -radius; k <= radius; k++) sum += at(k);
          for (let i = 0; i < length; i++) {
            into[base + i * step] = Math.round(sum / boxSize);
            sum += at(i + radius + 1) - at(i - radius);
          }
        } else {
          for (let i = 0; i < length; i++) {
            let sum = 0;
            for (let k = -radius; k <= radius; k++) sum += at(i + k) * weights[k + radius];
            into[base + i * step] = Math.round(sum / total);
          }
        }
      }
    }
  }

  for (let pass = 0; pass < passes; pass++) {
    blur(pixels, tmp, width, height, channels, width * channels);
    blur(tmp, pixels, height, width, width * channels, channels);
  }
}
