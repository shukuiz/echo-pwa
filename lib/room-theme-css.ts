import type { RoomTheme } from "./room-style";
import { scopedCss } from "./scoped-css";

const scope = "[data-echo-room]";
export function roomStyles(theme: RoomTheme) {
  const vars = Object.entries(theme.colors).map(([key, value]) =>
    `  --room-${key}: ${value === "music" ? "var(--music-ac, #1c1c1e)" : value};`).join("\n");
  return {
    "base.css": `${scope} {\n${vars}\n}\n`,
    "room.css": `${scope} { background: var(--room-background); color: var(--room-text); }\n`,
    "bubbles.css": `${scope} .room-bubble { color: var(--room-text); }\n${scope} .room-mine { background: var(--room-mine); }\n${scope} .room-echo { background: var(--room-echo); }\n`,
    "player.css": `${scope} .room-player { background: var(--room-echo); color: var(--room-text); }\n${scope} .room-play { color: var(--room-accent); }\n`,
    "custom.css": scopedCss(theme.css, "room"),
  };
}
