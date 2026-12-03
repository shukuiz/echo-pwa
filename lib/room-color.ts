import { hex2rgb } from "./color";

export type PickerColor = { h: number; s: number; v: number; opacity: number };
export function readHex(input: string) {
  let digits = input.trim().replace(/^#/, "").toUpperCase();
  if (!/^(?:[\dA-F]{3,4}|[\dA-F]{6}|[\dA-F]{8})$/.test(digits)) return null;
  if (digits.length < 5) digits = Array.from(digits, c => c + c).join("");
  return { hex: "#" + digits.slice(0, 6), opacity: digits.length === 8 ? Math.round(parseInt(digits.slice(6), 16) * 100 / 255) : 100 };
}
const byte = (n: number) => Math.round(n).toString(16).padStart(2, "0").toUpperCase();
const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function withOpacity(hex: string, opacity: number) {
  return hex + (opacity >= 100 ? "" : byte(clamp(opacity / 100) * 255));
}

export function hexToPicker(hex: string): PickerColor {
  const color = readHex(hex);
  if (!color) throw new Error("请输入有效的 HEX 颜色");
  const [r, g, b] = hex2rgb(color.hex).map(n => n / 255);
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
  let sector = 0;
  if (delta) {
    if (max === r) sector = (g - b) / delta;
    else if (max === g) sector = (b - r) / delta + 2;
    else sector = (r - g) / delta + 4;
  }
  return { h: (sector * 60 + 360) % 360, s: max ? delta / max : 0, v: max, opacity: color.opacity };
}

export function pickerHex({ h, s, v, opacity }: PickerColor) {
  const sat = clamp(s), val = clamp(v), sector = ((h % 360) + 360) % 360 / 60;
  const chroma = val * sat, alternate = chroma * (1 - Math.abs(sector % 2 - 1));
  const parts = [[chroma, alternate, 0], [alternate, chroma, 0], [0, chroma, alternate],
    [0, alternate, chroma], [alternate, 0, chroma], [chroma, 0, alternate]][Math.floor(sector)];
  return withOpacity("#" + parts.map(n => byte((n + val - chroma) * 255)).join(""), opacity);
}
