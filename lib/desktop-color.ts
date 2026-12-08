import { desktopGlassColor, hex2rgb, rgb2hsl } from "./color";
import type { DesktopTint } from "./desktop";

export function desktopColors(tint: DesktopTint) {
  const base = hex2rgb(tint.color);
  const strength = tint.strength / 70;
  const color = desktopGlassColor(tint.color, tint.strength);
  const dark = color.map((channel, index) => Math.max(0, channel - [48, 45, 46][index]));
  const shadow = (offsets: number[]) => dark.map((channel, index) => Math.max(0, channel - offsets[index])).join(",");
  const [hue, saturation] = rgb2hsl(base);
  // 70% 对应参考稿的饱和度，调整染色时只改变灰底的饱和度。
  const dockTint = `${hue} ${saturation * 0.21 * strength}%`;
  return {
    "--ds-main": tint.color,
    "--ds-t": color.join(","),
    "--ds-selected": `rgb(${color.join(",")})`,
    "--ds-ink": "#262626",
    "--ds-muted": "#686868",
    "--ds-solid": `rgb(${color.join(",")})`,
    "--ds-surface": `rgba(${color.join(",")},${tint.solid || tint.reduceTransparency ? 1 : tint.opacity / 100})`,
    "--ds-edit": `rgba(${color.join(",")},.35)`,
    "--ds-folder": `rgba(${color.join(",")},.28)`,
    "--ds-overlay": `rgba(${dark.join(",")},.25)`,
    "--ds-sheet-color": `color-mix(in srgb, rgb(${color.join(",")}) 10%, #f5f5f5)`,
    "--ds-sheet-card-color": `color-mix(in srgb, rgb(${color.join(",")}) 4%, #ffffff)`,
    "--ds-sheet-ink-color": "#262626",
    "--ds-sheet-secondary-color": "#666666",
    "--ds-sheet-line-color": `color-mix(in srgb, rgb(${color.join(",")}) 18%, #ffffff)`,
    "--ds-td": dark.join(","),
    "--ds-wall-mid": shadow([30, 22, 26]),
    "--ds-wall-end": shadow([50, 37, 44]),
    "--ds-a": tint.solid || tint.reduceTransparency ? 1 : tint.opacity / 100,
    "--ds-strength": strength,
    "--ds-dock": `hsl(${dockTint} 24.3% / .34)`,
    "--ds-dock-light": `hsl(${dockTint} 39.6% / .36)`,
    "--ds-dock-solid": `hsl(${dockTint} 24.3%)`,
    "--ds-wall-blur": `${tint.wallpaperBlurPx}px`,
  };
}
