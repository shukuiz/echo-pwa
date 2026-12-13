import type { GlassClockSettings } from "./glassclock";
import type { ChatWidgetSettings } from "./chat-widget";

import type { MusicWidgetStyle } from "./music-widget";

export type WidgetType = "clock" | "photo" | "echo" | "remind" | "note" | "calendar" | "countdown" | "gif" | "glassclock" | "music" | "chat" | "server" | "cloudmusic";
export type WidgetSize = "s" | "m" | "l";
export type AppId = "chat" | "memory" | "remind" | "files" | "beauty" | "settings" | "favorites" | "worldbook" | "preset" | "tokens" | "proactive" | "workbench" | "album" | "keychain" | "server" | "music" | "mail" | "lehui" | "erbian" | "quota" | "cowatch" | "offline";

export type WidgetItem = {
  id: string;
  kind: "w";
  type: WidgetType;
  size: WidgetSize;
  bg: "glass" | "solid" | "image";
  style?: "analog" | "flip" | "digital";
  color?: string;
  img?: string;
  photos?: string[];
  media?: { key: string; kind: "img" | "video" };
  text?: string;
  title?: string;
  date?: string;
  op?: number | null;
  glassClock?: GlassClockSettings;
  chat?: ChatWidgetSettings;
  musicStyle?: MusicWidgetStyle;
  musicShowLyrics?: boolean;
  page?: number;
};
export type AppItem = { id: string; kind: "app"; app: AppId; page?: number };
export type HomeItem = WidgetItem | AppItem;

export const DESKTOP_COLORS = [
  ["雾玫瑰", "#A8899A"], ["冷雾蓝", "#8E9FB8"], ["苔绿", "#9AA58E"],
  ["暖陶", "#B79A86"], ["雾灰", "#8B8790"], ["淡粉", "#C8A9B4"],
] as const;

export type DesktopTint = {
  color: string;
  strength: number;
  opacity: number;
  solid: boolean;
  highlights: boolean;
  photos: boolean;
  wallpaperBlur: boolean;
  wallpaperBlurPx: number;
  wallpaperTint: boolean;
  reduceTransparency: boolean;
};

export type AppIcon = { name?: string; image?: string; followTint?: boolean };
export type DesktopIcons = Partial<Record<AppId, AppIcon>>;
export type DesktopFolder = { id: string; name: string; members: string[]; page?: number };
export type FolderTile = { kind: "folder"; id: string; folder: DesktopFolder; apps: AppItem[] };
export type DesktopTile = HomeItem | FolderTile;
export const DOCK_CAPACITY = 4;
export const MAX_HOME_PAGES = 101;
export const defaultDock = (): AppItem[] => (["chat", "workbench", "memory", "album"] as const)
  .map(app => ({ id: `dock-${app}`, kind: "app", app }));

export function desktopPage(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < MAX_HOME_PAGES ? value : undefined;
}

export function tilePage(tile: DesktopTile) {
  return (tile.kind === "folder" ? tile.folder.page : tile.page) ?? 0;
}

export function placeTile<T extends DesktopTile>(tile: T, page: number): T {
  return tile.kind === "folder" ? { ...tile, folder: { ...tile.folder, page } } : { ...tile, page };
}

export type DesktopDesign = { dock: AppItem[]; pageCount: number; tint: DesktopTint; icons: DesktopIcons; folders: DesktopFolder[] };
export type IconPreset = DesktopDesign & { id: string; name: string; items: HomeItem[]; removed: AppId[]; wallpaper?: string };
export type Desktop = DesktopDesign & { presets: IconPreset[]; activePreset?: string; referenceWall?: boolean };

export const defaultTint = (): DesktopTint => ({
  color: DESKTOP_COLORS[0][1], strength: 70, opacity: 62, solid: false, highlights: true, photos: true,
  wallpaperBlur: true, wallpaperBlurPx: 7, wallpaperTint: true, reduceTransparency: false,
});

export const defaultDesktop = (): Desktop => ({ dock: defaultDock(), pageCount: 1, tint: defaultTint(), icons: {}, folders: [], presets: [] });

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

export function desktopHex(raw: unknown): raw is string {
  return typeof raw === "string" && /^#[\da-f]{6}$/i.test(raw);
}

export function cleanTint(raw: unknown): DesktopTint {
  const r = record(raw);
  const d = defaultTint();
  const amount = (value: unknown, fallback: number, max = 100) => typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(max, Math.round(value))) : fallback;
  return {
    color: desktopHex(r.color) ? r.color.toUpperCase() : d.color,
    strength: amount(r.strength, d.strength), opacity: amount(r.opacity, d.opacity),
    solid: r.solid === true, highlights: r.highlights !== false, photos: r.photos !== false,
    wallpaperBlur: r.wallpaperBlur !== false, wallpaperBlurPx: amount(r.wallpaperBlurPx, d.wallpaperBlurPx, 30),
    wallpaperTint: r.wallpaperTint !== false,
    reduceTransparency: r.reduceTransparency === true,
  };
}

export function desktopName(raw: unknown, fallback = "") {
  return typeof raw === "string" ? raw.trim().slice(0, 40) || fallback : fallback;
}

const imageKey = /^desk-icon:[a-z\d-]{1,64}$/i;
const wallpaperKey = /^wp:[a-z\d-]{1,64}$/i;
const inlineImage = /^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+={0,2}$/i;
const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 40;

function cleanIcons(raw: unknown, appIds: readonly AppId[], portable = false): DesktopIcons {
  const out: DesktopIcons = {};
  const r = record(raw);
  for (const app of appIds) {
    const val = record(r[app]);
    const name = desktopName(val.name);
    const image = typeof val.image === "string" && (portable
      ? val.image.length <= 300_000 && inlineImage.test(val.image) : imageKey.test(val.image)) ? val.image : undefined;
    if (name || image) out[app] = { ...(name ? { name } : {}), ...(image ? { image, followTint: val.followTint !== false } : {}) };
  }
  return out;
}

export function cleanFolders(raw: unknown, items: readonly HomeItem[]): DesktopFolder[] {
  if (!Array.isArray(raw)) return [];
  const itemIds = new Set(items.map((it) => it.id));
  const appIds = new Set(items.filter((it) => it.kind === "app").map((it) => it.id));
  const claimed = new Set<string>();
  const out: DesktopFolder[] = [];
  for (const value of raw) {
    const r = record(value);
    if (!validId(r.id) || itemIds.has(r.id) || !Array.isArray(r.members)) continue;
    const members = [...new Set(r.members.filter((id): id is string => typeof id === "string" && appIds.has(id) && !claimed.has(id)))];
    if (members.length < 2) continue;
    itemIds.add(r.id);
    members.forEach((id) => claimed.add(id));
    const page = desktopPage(r.page);
    out.push({ id: r.id, name: desktopName(r.name, "文件夹"), members, ...(page === undefined ? {} : { page }) });
  }
  return out;
}

function cleanDock(raw: unknown, items: HomeItem[], appIds: readonly AppId[]): AppItem[] {
  const used = new Set(items.map(item => item.id));
  if (!Array.isArray(raw)) return defaultDock().map(app => {
    let id = app.id;
    while (used.has(id)) id += "-";
    return { ...app, id };
  });
  const dock: AppItem[] = [];
  for (const value of raw.slice(0, DOCK_CAPACITY)) {
    const r = record(value);
    if (!validId(r.id) || used.has(r.id) || !appIds.includes(r.app as AppId)) continue;
    used.add(r.id);
    dock.push({ kind: "app", id: r.id, app: r.app as AppId });
  }
  return dock;
}

const cleanPageCount = (value: unknown) => typeof value === "number" && Number.isInteger(value)
  ? Math.max(1, Math.min(MAX_HOME_PAGES, value)) : 1;

type CleanItems = (raw: unknown[]) => HomeItem[];

function cleanPreset(raw: unknown, appIds: readonly AppId[], cleanItems: CleanItems, portable = false): IconPreset | null {
  const r = record(raw);
  if (!validId(r.id) || !desktopName(r.name) || !Array.isArray(r.items)) return null;
  const items = cleanItems(r.items);
  const wallpaper = typeof r.wallpaper === "string" && (portable
    ? r.wallpaper.length <= 4_000_000 && inlineImage.test(r.wallpaper) : wallpaperKey.test(r.wallpaper)) ? r.wallpaper : undefined;
  return {
    id: r.id, name: desktopName(r.name), items, dock: cleanDock(r.dock, items, appIds), pageCount: cleanPageCount(r.pageCount), tint: cleanTint(r.tint), folders: cleanFolders(r.folders, items),
    icons: cleanIcons(r.icons, appIds, portable),
    ...(wallpaper ? { wallpaper } : {}),
    removed: Array.isArray(r.removed) ? appIds.filter((id) => (r.removed as unknown[]).includes(id)) : [],
  };
}

export function cleanDesktop(raw: unknown, items: HomeItem[], appIds: readonly AppId[], cleanItems: CleanItems): Desktop {
  const r = record(raw);
  const presets: IconPreset[] = [];
  if (Array.isArray(r.presets)) for (const value of r.presets) {
    const preset = cleanPreset(value, appIds, cleanItems);
    if (preset && !presets.some(({ id }) => id === preset.id)) presets.push(preset);
  }
  return {
    dock: cleanDock(r.dock, items, appIds), pageCount: cleanPageCount(r.pageCount),
    tint: cleanTint(r.tint), icons: cleanIcons(r.icons, appIds), folders: cleanFolders(r.folders, items), presets,
    activePreset: presets.find(({ id }) => id === r.activePreset)?.id,
    ...(r.referenceWall === true ? { referenceWall: true } : {}),
  };
}

export function encodeIconPreset(preset: IconPreset, images: ReadonlyMap<string, string>) {
  const icons: DesktopIcons = {};
  for (const [app, icon] of Object.entries(preset.icons) as [AppId, AppIcon][]) {
    if (icon.image && !images.has(icon.image)) throw new Error("找不到预设中的图标图片");
    icons[app] = { ...icon, image: icon.image && images.get(icon.image) };
  }
  const wallpaper = preset.wallpaper && images.get(preset.wallpaper);
  if (preset.wallpaper && !wallpaper) throw new Error("找不到预设中的壁纸");
  return JSON.stringify({ format: "echo-desktop-preset", version: 1, preset: { ...preset, icons, wallpaper } }, null, 2);
}

export function decodeIconPreset(text: string, appIds: readonly AppId[], cleanItems: CleanItems): IconPreset {
  const r = record(JSON.parse(text));
  const preset = cleanPreset(r.preset, appIds, cleanItems, true);
  if (r.format !== "echo-desktop-preset" || r.version !== 1 || !preset) throw new Error("无法识别这个图标预设");
  const original = record(r.preset);
  if (original.wallpaper !== undefined && !preset.wallpaper) throw new Error("预设中的壁纸格式不正确");
  const originalIcons = record(original.icons);
  for (const app of appIds) {
    if (record(originalIcons[app]).image !== undefined && !preset.icons[app]?.image) throw new Error("预设中的图标图片格式不正确");
  }
  return preset;
}

/** 文件夹只改变桌面上的呈现，旧版仍然能读取原有应用列表。 */
export function desktopTiles(items: readonly HomeItem[], folders: readonly DesktopFolder[]): DesktopTile[] {
  const apps = new Map(items.filter((it): it is AppItem => it.kind === "app").map((app) => [app.id, app]));
  const byMember = new Map<string, DesktopFolder>();
  folders.forEach((folder) => folder.members.forEach((id) => byMember.set(id, folder)));
  const placed = new Set<string>();
  const out: DesktopTile[] = [];
  for (const item of items) {
    const folder = byMember.get(item.id);
    if (!folder) out.push(item);
    else if (!placed.has(folder.id)) {
      placed.add(folder.id);
      out.push({ kind: "folder", id: folder.id, folder, apps: folder.members.flatMap((id) => apps.get(id) ?? []) });
    }
  }
  return out;
}

export function expandTiles(tiles: readonly DesktopTile[]): HomeItem[] {
  return tiles.flatMap((tile) => tile.kind === "folder" ? tile.apps : [tile]);
}

export function groupTiles(tiles: readonly DesktopTile[], source: string, target: string, id: string): DesktopTile[] {
  const app = tiles.find((tile) => tile.id === source);
  const into = tiles.find((tile) => tile.id === target);
  if (!app || app.kind !== "app" || !into || into.kind === "w" || into.id === app.id) return [...tiles];
  const apps = into.kind === "folder" ? [...into.apps, app] : [into, app];
  const folder = { id: into.kind === "folder" ? into.id : id, name: into.kind === "folder" ? into.folder.name : "文件夹", members: apps.map((it) => it.id) };
  return tiles.filter((tile) => tile.id !== source).map((tile) => tile.id === target ? { kind: "folder", id: folder.id, folder, apps } : tile);
}

export function ungroupTile(tiles: readonly DesktopTile[], folderId: string, appId: string): DesktopTile[] {
  return tiles.flatMap((tile): DesktopTile[] => {
    if (tile.kind !== "folder" || tile.id !== folderId) return [tile];
    const app = tile.apps.find((item) => item.id === appId);
    if (!app) return [tile];
    const apps = tile.apps.filter((item) => item.id !== appId);
    return apps.length < 2
      ? [...apps, app].map(item => placeTile(item, tilePage(tile)))
      : [{ ...tile, apps, folder: { ...tile.folder, members: apps.map((it) => it.id) } }, placeTile(app, tilePage(tile))];
  });
}
