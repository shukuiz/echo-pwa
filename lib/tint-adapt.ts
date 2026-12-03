type RGB = [number, number, number];
type LCH = [number, number, number];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const linear = (v: number) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
const srgb = (v: number) => v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055;
const rgb = (hex: string): RGB => {
  const expanded = /^#?[0-9a-f]{3}$/i.test(hex) ? hex.replace(/^#/, "").replace(/./g, "$&$&") : hex.replace(/^#/, "");
  const value = /^[0-9a-f]{6}$/i.test(expanded) ? expanded : "808080";
  return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16) / 255) as RGB;
};
const hex = (values: RGB) => "#" + values.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0")).join("");

function oklch(value: string): LCH {
  const [r, g, b] = rgb(value).map(linear);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const y = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, Math.hypot(a, y), Math.atan2(y, a)];
}

function inGamut(lightness: number, chroma: number, hue: number) {
  for (let c = chroma; ; c *= .8) {
    const a = c * Math.cos(hue), b = c * Math.sin(hue);
    const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3;
    const m = (lightness - .1055613458 * a - .0638541728 * b) ** 3;
    const s = (lightness - .0894841775 * a - 1.291485548 * b) ** 3;
    const rgb: RGB = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
      -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
    if (c < .00001 || rgb.every(v => v >= 0 && v <= 1)) return hex(rgb.map(srgb) as RGB);
  }
}

const luminance = (color: string) => rgb(color).map(linear).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
export function contrastRatio(a: string, b: string) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

function readable([l, c, h]: LCH, surface: string, darkInk: boolean) {
  const step = darkInk ? -.025 : .025;
  const edge = darkInk ? .001 : .999;
  for (let next = l; ; next = darkInk ? Math.max(edge, next + step) : Math.min(edge, next + step)) {
    const ink = inGamut(next, c, h);
    if (contrastRatio(ink, surface) >= 4.5 || next === edge) return ink;
  }
}

function darkText(surface: string) {
  return contrastRatio("#000000", surface) >= contrastRatio("#ffffff", surface);
}

export function textOnTintSurface(surface: string) {
  const dark = darkText(surface);
  const ink = readable([dark ? .19 : .98, 0, 0], surface, dark);
  const shadow = contrastRatio(ink, surface) >= 4.5 ? "none"
    : dark ? "0 0 2px rgba(255,255,255,.45)" : "0 1px 2px rgba(0,0,0,.45)";
  return { ink, shadow };
}

export function adaptTint(input: string, mode: "auto" | "light" | "dark" | "black" = "auto", strength = 100) {
  const [l, chroma, h] = oklch(input);
  const c = Math.min(.105, chroma) * clamp(strength / 100, 0, 1);
  const dark = mode === "dark" || mode === "black" || (mode === "auto" && l < .54);
  const surface = mode === "black" ? "#101010" : inGamut(dark ? clamp(l * .13 + .16, .18, .28) : clamp(l * .15 + .78, .88, .96), c * .34, h);
  const ink = darkText(surface);
  const guard = hex(rgb(surface).map(value => value * .89 + (ink ? 0 : .11)) as RGB);
  return {
    surface,
    tint: inGamut(dark ? .38 : .81, c, h),
    accent: readable([ink ? .49 : .76, c, h], guard, ink),
    text: readable([ink ? .19 : .98, c * .22, h], guard, ink),
    subtext: readable([ink ? .48 : .74, c * .46, h], guard, ink),
  };
}

/** The capsule can be translucent. Test the progress ink against its lightest possible composite. */
export function tintProgress(color: string, surface: string) {
  const [l, c, h] = oklch(color);
  const ink = darkText(surface);
  return readable([ink ? clamp(l, .39, .55) : clamp(l, .72, .89), Math.min(c, .115), h], surface, ink);
}

export function tintVariables(color: string, strength: number) {
  const modes = [["", "auto"], ["-light", "light"], ["-dark", "dark"], ["-black", "black"]] as const;
  return Object.fromEntries(modes.flatMap(([suffix, mode]) =>
    Object.entries(adaptTint(color, mode, strength)).map(([key, value]) => [`--feature${suffix}-${key}`, value])));
}
