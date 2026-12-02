import { hex2rgb, mix, type RGB } from "./color";
import type { DesktopTint } from "./desktop";

export function desktopColors(tint: DesktopTint) {
  const base = hex2rgb(tint.color);
  const strength = tint.strength / 70;
  const neutral: RGB = [150, 147, 149];
  const color = mix(neutral, base, strength).map((channel) => Math.round(Math.max(0, Math.min(255, channel)))) as RGB;
  const dark = color.map((channel, index) => Math.max(0, channel - [48, 45, 46][index]));
  return {
    "--ds-t": color.join(","),
    "--ds-td": dark.join(","),
    "--ds-a": tint.solid || tint.reduceTransparency ? 1 : tint.opacity / 100,
    "--ds-strength": tint.strength / 70,
  };
}
