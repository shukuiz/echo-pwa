import { musicWidgetLayout, type MusicWidgetStyle } from "./music-widget";
import { cleanGlassClock, DEFAULT_GLASS_CLOCK } from "./glassclock";
import { chatWidgetSize, cleanChatWidget, type ChatWidgetSettings } from "./chat-widget";
import { readInnerVoiceStyle, type InnerVoiceStyle } from "./inner-voice-style";
import { cleanDesktop, defaultDesktop, desktopPage, type Desktop, type AppId, type AppItem, type HomeItem, type WidgetItem, type WidgetSize, type WidgetType } from "./desktop";

export type ThemeKind = "glass" | "real";
export type GlassParams = { refract: number; tint: number; blur: number; edge: number; shine: number; wobble: number };
export type { AppId, AppItem, HomeItem, WidgetItem, WidgetSize, WidgetType } from "./desktop";

export type ChatWallpaper = {
  mode: "desktop" | "image" | "color";
  imageKey?: string;
  color: string;
  dim: number;
  blur: number;
};

export const DEFAULT_CHAT_WALLPAPER: ChatWallpaper = { mode: "desktop", color: "#808080", dim: 0, blur: 0 };

export type Beauty = {
  v: 1;
  theme: ThemeKind;
  accent: string;
  mat: "frost" | "solid";
  tint: string;
  me: string;
  bubMode: "glass" | "tint";
  font: "sys" | "song";
  songOrig: boolean;          // 霞鹜新致宋 → 改用本机 IPA 原始字体（IPA 授权要求的恢复途径）
  preset: "mist" | "clear" | "frost" | null;
  icon: string;
  iconA: number;
  wA: number;
  P: GlassParams;
  motion: 0 | 1;
  /** 玻璃画质：auto = iPhone 均衡、其它高清；css = 省电（只用 CSS 毛玻璃） */
  quality: "auto" | "hd" | "balanced" | "css";
  wp: "default" | "user";
  wallpaperKey?: string | null;
  chatWallpaper: ChatWallpaper;
  inkMode: "auto" | "custom";
  inkColor: string;
  meInkMode: "follow" | "custom";
  meInkColor: string;
  items: HomeItem[];
  removed: AppId[];
  innerVoiceStyle?: InnerVoiceStyle;
  desktop: Desktop;
  savedAt: number;            // 上次保存的时间：本地和云端谁新用谁
};


export const TINTS: [string, string][] = [["雾白", "#f3f6fa"], ["冰蓝", "#bfe2ff"], ["樱粉", "#ffc9d8"], ["薄荷", "#bdeedb"], ["奶茶", "#dfc4a8"], ["墨色", "#2b303b"]];
export const ICOLS: [string, string][] = [["雾白", "#f7f8fb"], ["奶白", "#fbf5ea"], ["樱粉", "#ffe6ee"], ["冰蓝", "#e5f1ff"], ["薄荷", "#e3f6ed"], ["雾紫", "#eee8ff"]];
export const MES: [string, string][] = [["樱粉", "#ffb6c8"], ["冰蓝", "#9fd2ff"], ["薄荷", "#9fe3c6"], ["奶茶", "#e6c39f"], ["雾紫", "#cdb8ff"], ["墨色", "#343a48"]];
export const FCOLS: [string, string][] = [["纯白", "#ffffff"], ["奶白", "#fff4e6"], ["墨灰", "#26303d"], ["樱粉", "#c9426f"], ["雾蓝", "#2f5b86"], ["可可", "#5b3d2e"]];
export const PRESETS: Record<"mist" | "clear" | "frost", GlassParams> = {
  mist: { refract: 26, tint: 6, blur: 2, edge: 25, shine: 13, wobble: 15 },
  clear: { refract: 34, tint: 0, blur: 0, edge: 30, shine: 16, wobble: 10 },
  frost: { refract: 18, tint: 14, blur: 7, edge: 20, shine: 10, wobble: 6 },
};
export const SLIDERS: [keyof GlassParams, string, number][] = [["refract", "折射", 60], ["blur", "模糊", 40], ["edge", "边缘", 40], ["shine", "高光", 40], ["wobble", "波动", 40]];

export const APPS: Record<AppId, { n: string; i: string; href: string }> = {
  chat: { n: "聊天", i: "chat", href: "/chat" },
  memory: { n: "记忆本", i: "book", href: "/memory" },
  remind: { n: "记事提醒", i: "bell", href: "/reminders" },
  files: { n: "文件柜", i: "folder", href: "/files" },
  beauty: { n: "美化", i: "palette", href: "/beauty" },
  settings: { n: "设置", i: "gear", href: "/settings" },
  favorites: { n: "收藏本", i: "heart", href: "/favorites" },
  worldbook: { n: "世界书", i: "globe", href: "/worldbook" },
  preset: { n: "预设", i: "doc", href: "/preset" },
  tokens: { n: "tokens", i: "chart", href: "/tokens" },
  proactive: { n: "主动消息", i: "spark", href: "/proactive" },
  workbench: { n: "技能", i: "tool", href: "/workbench" },
  album: { n: "相册", i: "photo", href: "/album" },
  keychain: { n: "钥匙串", i: "key", href: "/keychain" },
  server: { n: "服务器", i: "server", href: "/server" },
  music: { n: "音乐", i: "music", href: "/music" },
  erbian: { n: "耳边", i: "headphones", href: "/erbian" },
  mail: { n: "邮局", i: "mail", href: "/mail" },
  lehui: { n: "乐会", i: "lehui", href: "/lehui" },
  quota: { n: "额度", i: "quota", href: "/quota" },
  cowatch: { n: "共看", i: "cowatch", href: "/cowatch" },
  offline: { n: "线下", i: "win", href: "/offline" },
};
export const WT: Record<WidgetType, { n: string; i: string; d: string; c: [string, string] }> = {
  server: { n: "服务器", i: "server", d: "查看在线状态、CPU 和内存", c: ["#a7a7ab", "#555558"] },
  chat: { n: "聊天", i: "chat", d: "从桌面看消息、打开聊天", c: ["#aeb9c9", "#556171"] },
  music: { n: "音乐卡片", i: "music", d: "播放导入到这台设备的歌", c: ["#b8a2b7", "#79677c"] },
  glassclock: { n: "玻璃时钟", i: "clock", d: "折射壁纸的窄长大数字", c: ["#efd1e2", "#ad7997"] },
  clock: { n: "时钟", i: "clock", d: "指针、翻页、数字", c: ["#9fd2ff", "#6aa8f0"] },
  photo: { n: "照片", i: "image", d: "多张会自动轮播", c: ["#ffc6a8", "#ff9a7a"] },
  echo: { n: "祂的状态", i: "star", d: "头像和最新一条消息", c: ["#ffb6c8", "#ff86a6"] },
  remind: { n: "下一个提醒", i: "bell", d: "最近要做的事", c: ["#ffd59e", "#ffae55"] },
  note: { n: "便签", i: "pen", d: "随手写两句", c: ["#ffe79a", "#f7c948"] },
  calendar: { n: "日历", i: "cal", d: "月历，点选日期", c: ["#79797e", "#444448"] },
  countdown: { n: "倒数日", i: "hour", d: "离那天还有几天", c: ["#bfe8d4", "#5fc79c"] },
  cloudmusic: { n: "网易云音乐", i: "music", d: "播放音乐、查看当前歌词", c: ["#b3b3b8", "#626266"] },
  gif: { n: "动图", i: "film", d: "GIF 或短视频循环播放", c: ["#d6c2ff", "#9a7cf0"] },
};

export const nid = () => "w" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

function nextChristmas() {
  const n = new Date();
  const y = n.getMonth() === 11 && n.getDate() > 25 ? n.getFullYear() + 1 : n.getFullYear();
  return `${y}-12-25`;
}

export function newWidget(type: WidgetType, size: WidgetSize, chat?: ChatWidgetSettings, musicStyle?: MusicWidgetStyle): WidgetItem {
  const w: WidgetItem = { id: nid(), kind: "w", type, size, bg: "glass" };
  if (type === "chat") { w.chat = cleanChatWidget(chat ?? { style: size === "s" ? "c" : "a" }); w.size = chatWidgetSize(w.chat.style); }
  if (type === "music" || type === "cloudmusic") {
    const layout = musicWidgetLayout(musicStyle, size);
    w.musicStyle = layout.id;
    w.size = layout.size;
  }
  if (type === "server") w.size = "s";
  if (type === "glassclock") { w.size = "m"; w.glassClock = { ...DEFAULT_GLASS_CLOCK }; }
  if (type === "clock") w.style = "analog";
  if (type === "photo") w.photos = [];
  if (type === "countdown") { w.title = "圣诞节"; w.date = nextChristmas(); }
  if (type === "note") w.text = "写点什么吧 (｡･ω･｡)";
  return w;
}

const seedItems = (): HomeItem[] => [
  { id: "w-cal", kind: "w", type: "calendar", size: "s", bg: "glass" },
  { id: "a-chat", kind: "app", app: "chat" },
  { id: "a-beauty", kind: "app", app: "beauty" },
  { id: "a-remind", kind: "app", app: "remind" },
  { id: "a-memory", kind: "app", app: "memory" },
  { id: "a-worldbook", kind: "app", app: "worldbook" },
  { id: "a-preset", kind: "app", app: "preset" },
  { id: "a-settings", kind: "app", app: "settings" },
  { id: "w-desk-photo", kind: "w", type: "photo", size: "s", bg: "glass" },
  { id: "a-favorites", kind: "app", app: "favorites" },
  { id: "a-tokens", kind: "app", app: "tokens" },
  { id: "a-files", kind: "app", app: "files" },
  { id: "a-album", kind: "app", app: "album" },
  { id: "a-proactive", kind: "app", app: "proactive" },
  { id: "a-keychain", kind: "app", app: "keychain" },
  { id: "a-server", kind: "app", app: "server" },
  { id: "a-music", kind: "app", app: "music" },
  { id: "a-mail", kind: "app", app: "mail" },
  { id: "a-erbian", kind: "app", app: "erbian" },
  { id: "a-lehui", kind: "app", app: "lehui" },
  { id: "a-quota", kind: "app", app: "quota" },
  { id: "a-cowatch", kind: "app", app: "cowatch" },
  { id: "a-offline", kind: "app", app: "offline" },
];

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export const DEFAULT_ACCENT = "#b4637a";

export const defaultBeauty = (): Beauty => ({
  v: 1, theme: "glass", accent: DEFAULT_ACCENT, mat: "frost", tint: "#f3f6fa", me: "#ffb6c8", bubMode: "glass", font: "sys", songOrig: false,
  preset: "mist", icon: "#f7f8fb", iconA: 88, wA: 100, P: { ...PRESETS.mist }, motion: reducedMotion() ? 0 : 1, quality: "auto", wp: "default",
  inkMode: "auto", inkColor: "#ffffff", meInkMode: "follow", meInkColor: "#3a2630",
  chatWallpaper: { ...DEFAULT_CHAT_WALLPAPER },
  items: seedItems(), removed: [], desktop: {
    ...defaultDesktop(), referenceWall: true,
    folders: [{ id: "f-desk", name: "小抽屉", members: ["a-favorites", "a-tokens", "a-files", "a-album"] }],
  }, savedAt: 0,
});

// ---------- 读取 + 迁移：每个字段单独校验，坏字段退回默认，不让一次脏数据弄坏整个桌面 ----------
const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
const oneOf = <T extends string | number>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : undefined);
const WTYPES = Object.keys(WT) as WidgetType[];
export const APPIDS = Object.keys(APPS) as AppId[];
const DOCK_ONLY = new Set<AppId>(["workbench", "album"]);

function cleanItem(raw: unknown, seen: Set<string>): HomeItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  let id = typeof r.id === "string" && r.id ? r.id.slice(0, 40) : nid();
  if (seen.has(id)) id = nid();
  if (r.kind === "app") {
    if (!APPIDS.includes(r.app as AppId)) return null;
    seen.add(id);
    const page = desktopPage(r.page);
    return { id, kind: "app", app: r.app as AppId, ...(page === undefined ? {} : { page }) };
  }
  if (r.kind !== "w" || !WTYPES.includes(r.type as WidgetType)) return null;
  seen.add(id);
  const w: WidgetItem = { id, kind: "w", type: r.type as WidgetType, size: oneOf(r.size, ["s", "m", "l"] as const, "s"), bg: oneOf(r.bg, ["glass", "solid", "image"] as const, "glass") };
  if (w.type === "glassclock") { w.size = "m"; w.glassClock = cleanGlassClock(r.glassClock); }
  if (w.type === "music" || w.type === "cloudmusic") {
    const layout = musicWidgetLayout(r.musicStyle, r.size);
    w.musicStyle = layout.id;
    if (typeof r.musicShowLyrics === "boolean") w.musicShowLyrics = r.musicShowLyrics;
    w.size = layout.size;
    w.bg = "glass";
  }
  if (w.type === "chat") {
    w.chat = cleanChatWidget(r.chat);
    w.size = chatWidgetSize(w.chat.style);
    w.bg = "glass";
  }
  if (w.type === "server") { w.size = "s"; w.bg = "glass"; }
  const page = desktopPage(r.page);
  if (page !== undefined) w.page = page;
  if (r.style) w.style = oneOf(r.style, ["analog", "flip", "digital"] as const, "analog");
  if (isHex(r.color)) w.color = r.color;
  if (typeof r.img === "string") w.img = r.img;
  if (Array.isArray(r.photos)) w.photos = r.photos.filter((p): p is string => typeof p === "string").slice(0, 12);
  if (r.media && typeof r.media === "object") {
    const m = r.media as Record<string, unknown>;
    if (typeof m.key === "string") w.media = { key: m.key, kind: m.kind === "video" ? "video" : "img" };
  }
  const text = str(r.text); if (text !== undefined) w.text = text;
  const title = str(r.title, 60); if (title !== undefined) w.title = title;
  if (typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) w.date = r.date;
  w.op = typeof r.op === "number" ? num(r.op, 0, 100, 100) : null;
  if (w.bg === "image" && !w.img) w.bg = "glass";
  return w;
}

function cleanChatWallpaper(raw: unknown): ChatWallpaper {
  const r = raw && typeof raw === "object" ? raw as Partial<ChatWallpaper> : {};
  return {
    mode: oneOf(r.mode, ["desktop", "image", "color"], "desktop"),
    ...(typeof r.imageKey === "string" && /^wp:[a-z\d-]{1,64}$/i.test(r.imageKey) ? { imageKey: r.imageKey } : {}),
    color: isHex(r.color) ? r.color : DEFAULT_CHAT_WALLPAPER.color,
    dim: num(r.dim, 0, 80, 0),
    blur: num(r.blur, 0, 30, 0),
  };
}

export function cleanHomeItems(raw: unknown[]): HomeItem[] {
  const seen = new Set<string>();
  return raw.map((it) => cleanItem(it, seen)).filter((it): it is HomeItem => !!it);
}

export function migrateBeauty(raw: unknown): Beauty {
  const d = defaultBeauty();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  // 以后升级到 v2 时在这里按 r.v 逐级迁移；现在只有 v1
  const P = (r.P && typeof r.P === "object" ? r.P : {}) as Record<string, unknown>;
  const b: Beauty = {
    v: 1,
    theme: oneOf(r.theme, ["glass", "real"] as const, d.theme),
    mat: oneOf(r.mat, ["frost", "solid"] as const, d.mat),
    accent: isHex(r.accent) ? r.accent : d.accent,
    tint: isHex(r.tint) ? r.tint : d.tint,
    me: isHex(r.me) ? r.me : d.me,
    bubMode: oneOf(r.bubMode, ["glass", "tint"] as const, d.bubMode),
    font: oneOf(r.font, ["sys", "song"] as const, d.font),
    songOrig: r.songOrig === true,
    preset: r.preset === null ? null : oneOf(r.preset, ["mist", "clear", "frost"] as const, "mist"),
    icon: isHex(r.icon) ? r.icon : d.icon,
    iconA: num(r.iconA, 0, 100, d.iconA),
    wA: num(r.wA, 0, 100, d.wA),
    P: {
      refract: num(P.refract, 0, 60, d.P.refract), tint: num(P.tint, 0, 80, d.P.tint), blur: num(P.blur, 0, 40, d.P.blur),
      edge: num(P.edge, 0, 40, d.P.edge), shine: num(P.shine, 0, 40, d.P.shine), wobble: num(P.wobble, 0, 40, d.P.wobble),
    },
    motion: r.motion === 0 ? 0 : r.motion === 1 ? 1 : d.motion,
    quality: oneOf(r.quality, ["auto", "hd", "balanced", "css"] as const, "auto"),
    wp: oneOf(r.wp, ["default", "user"] as const, "default"),
    inkMode: oneOf(r.inkMode, ["auto", "custom"] as const, "auto"),
    inkColor: isHex(r.inkColor) ? r.inkColor : d.inkColor,
    meInkMode: oneOf(r.meInkMode, ["follow", "custom"] as const, "follow"),
    meInkColor: isHex(r.meInkColor) ? r.meInkColor : d.meInkColor,
    chatWallpaper: cleanChatWallpaper(r.chatWallpaper),
    items: d.items,
    removed: Array.isArray(r.removed) ? (r.removed.filter((a) => APPIDS.includes(a as AppId)) as AppId[]) : [],
    desktop: d.desktop,
    savedAt: num(r.savedAt, 0, 1e15, 0),
  };
  const innerVoiceStyle = readInnerVoiceStyle(r.innerVoiceStyle);
  if (innerVoiceStyle) b.innerVoiceStyle = innerVoiceStyle;
  if (Array.isArray(r.items)) {
    const items = cleanHomeItems(r.items);
    if (items.length || !r.items.length) b.items = items;
  }
  b.desktop = cleanDesktop(r.desktop, b.items, APPIDS, cleanHomeItems);
  // 新版本加了新应用：既不在桌面也没被移走的，补到最后
  const onHome = new Set(b.items.filter((i): i is AppItem => i.kind === "app").map((i) => i.app));
  b.removed = b.removed.filter((a, i, arr) => !onHome.has(a) && arr.indexOf(a) === i);
  const dockApps = new Set(b.desktop.dock.map(item => item.app));
  for (const a of APPIDS) if (!DOCK_ONLY.has(a) && !dockApps.has(a) && !onHome.has(a) && !b.removed.includes(a)) b.items.push({ id: "a-" + a + "-" + nid(), kind: "app", app: a });
  if (r.wallpaperKey === null || (typeof r.wallpaperKey === "string" && /^wp:[a-z\d-]{1,64}$/i.test(r.wallpaperKey))) {
    b.wallpaperKey = r.wallpaperKey;
  }
  if (!r.desktop && r.theme === "real") {
    if (isHex(r.icon) && r.icon.toLowerCase() !== d.icon.toLowerCase()) b.desktop.tint.color = r.icon.toUpperCase();
    if (typeof r.iconA === "number" && r.iconA !== d.iconA) {
      b.desktop.tint.opacity = b.iconA;
      b.desktop.tint.solid = b.iconA === 100;
    }
  }
  return b;
}
