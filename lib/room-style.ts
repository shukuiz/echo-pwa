import { readHex } from "./room-color";

export const roomStyleKey = "echo-room-style-v1";
export const cssLimit = 80_000;
export const colorLabels = { background: "房间背景", mine: "我的气泡", echo: "对方气泡", text: "文字", accent: "播放强调色" };
export type ColorTarget = keyof typeof colorLabels;
export type RoomTheme = { name: string; colors: Record<ColorTarget, string>; css: string };
export type RoomPreset = RoomTheme & { id: string };
export type RoomShelf = { active: string; presets: RoomPreset[] };
export const builtins: RoomPreset[] = [
  { id: "default", name: "默认", colors: { background: "#F1F1F3", mine: "#DADADD", echo: "#FFFFFF", text: "#232326", accent: "music" }, css: "" },
  { id: "night", name: "夜谈", colors: { background: "#252528", mine: "#505057", echo: "#343438", text: "#F3F3F5", accent: "#DDDEE3" }, css: "" },
];
export const initialShelf: RoomShelf = { active: "default", presets: [] };
export const isBuiltin = (id: string) => builtins.some(p => p.id === id);
export const activePreset = (shelf: RoomShelf) => [...builtins, ...shelf.presets].find(p => p.id === shelf.active) || builtins[0];

function presetName(name: unknown) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 64) throw new Error("请输入 1 到 64 个字的预设名");
  return name.trim();
}

export function readTheme(input: unknown): RoomTheme {
  if (!input || typeof input !== "object") throw new Error("主题文件格式有误");
  const source = input as Partial<RoomTheme>;
  const name = presetName(source.name);
  if (typeof source.css !== "string" || source.css.length > cssLimit) throw new Error("主题 CSS 无效或过长");
  const colors = { ...builtins[0].colors };
  for (const key of Object.keys(colorLabels) as ColorTarget[]) {
    const value = source.colors?.[key];
    if (key === "accent" && value === "music") continue;
    if (typeof value !== "string" || !readHex(value)) throw new Error("主题颜色无效");
    colors[key] = value.trim().startsWith("#") ? value.trim() : "#" + value.trim();
  }
  return { name, colors, css: source.css };
}

export function readShelf(raw: string | null): RoomShelf {
  if (!raw) return initialShelf;
  try {
    const { active, presets } = JSON.parse(raw);
    if (!Array.isArray(presets)) return initialShelf;
    const seen = new Set(builtins.map(p => p.id));
    const valid: RoomPreset[] = [];
    for (const p of presets) {
      if (!p || typeof p.id !== "string" || !p.id || seen.has(p.id)) continue;
      try { valid.push({ ...readTheme(p), id: p.id }); seen.add(p.id); } catch { /* Keep other valid presets. */ }
    }
    return { active: seen.has(active) ? active : "default", presets: valid };
  } catch { return initialShelf; }
}

export function addPreset(shelf: RoomShelf, theme: RoomTheme, id = crypto.randomUUID() as string): RoomShelf {
  if ([...builtins, ...shelf.presets].some(p => p.id === id)) throw new Error("预设已存在");
  return { active: id, presets: [...shelf.presets, { ...readTheme(theme), id }] };
}
function requireCustom(shelf: RoomShelf, id: string) {
  if (!shelf.presets.some(p => p.id === id)) throw new Error("内置预设请另存为新预设");
}
export function replacePreset(shelf: RoomShelf, id: string, theme: RoomTheme): RoomShelf {
  requireCustom(shelf, id);
  return { ...shelf, presets: shelf.presets.map(p => p.id === id ? { ...readTheme(theme), id } : p) };
}
export function renamePreset(shelf: RoomShelf, id: string, name: string): RoomShelf {
  requireCustom(shelf, id);
  return { ...shelf, presets: shelf.presets.map(p => p.id === id ? { ...p, name: presetName(name) } : p) };
}
export function deletePreset(shelf: RoomShelf, id: string): RoomShelf {
  requireCustom(shelf, id);
  return { active: shelf.active === id ? builtins[0].id : shelf.active, presets: shelf.presets.filter(p => p.id !== id) };
}
