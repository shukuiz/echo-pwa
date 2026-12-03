export const MUSIC_WIDGETS = [
  { id: "a", name: "玻璃", size: "m", dimensions: "4×2" },
  { id: "b", name: "玻璃 · 歌词", size: "l", dimensions: "4×4" },
  { id: "c", name: "纸感", size: "s", dimensions: "2×2" },
  { id: "d", name: "纯黑唱片", size: "m", dimensions: "4×2" },
  { id: "e", name: "雾面实色", size: "m", dimensions: "4×2" },
  { id: "e", name: "雾面实色", size: "s", dimensions: "2×2" },
  { id: "f", name: "满版封面", size: "m", dimensions: "4×2" },
] as const;
export type MusicWidgetStyle = typeof MUSIC_WIDGETS[number]["id"];

export function musicWidgetLayout(style: unknown, size: unknown) {
  return MUSIC_WIDGETS.find(w => w.id === style && w.size === size)
    ?? MUSIC_WIDGETS.find(w => w.id === style) ?? MUSIC_WIDGETS[0];
}
