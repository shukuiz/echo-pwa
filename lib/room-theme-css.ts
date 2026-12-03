import type { RoomTheme } from "./room-style";
import { scopedCss } from "./scoped-css";

const scope = "[data-echo-room]";
export function roomStyles(theme: RoomTheme, desktopColors = false) {
  const defaults: Record<string, string> = {
    background: "color-mix(in srgb, var(--feature-light-surface) 52%, #f4f4f4)",
    mine: "var(--feature-dark-surface)", echo: "var(--feature-light-surface)", text: "var(--feature-light-text)",
    accent: "var(--feature-light-accent)",
  };
  const vars = Object.entries(theme.colors).map(([key, value]) =>
    `  --room-${key}: ${desktopColors ? defaults[key] : value === "music" ? "var(--music-ac, #1c1c1e)" : value};`).join("\n");
  return {
    "base.css": `${scope} {\n${vars}\n}\n`,
    "room.css": `${scope} { background: var(--room-background); color: var(--room-text); }\n`,
    "bubbles.css": `${scope} .room-bubble { color: var(--room-text); }\n${scope} .room-mine { ${desktopColors ? "color: var(--feature-dark-text); " : ""}background: var(--room-mine); }\n${scope} .room-echo { background: var(--room-echo); }\n`,
    "player.css": `${scope} .room-player { background: var(--room-echo); color: var(--room-text); }\n${scope} .room-play { ${desktopColors ? "color: var(--room-echo); background: var(--room-text); border-radius: 50%;" : "color: var(--room-accent);"} }\n`,
    "custom.css": scopedCss(theme.css, "room"),
  };
}
