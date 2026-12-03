export type Song = { id: number; name: string; artists: string; album: string; cover: string; durationMs: number };
export type SongList = { id: number; name: string; cover: string; count: number; favorite: boolean };
export type MusicAccount = { loggedIn: boolean; nickname: string; avatar: string; vip: boolean; aware: boolean; allowPlaylists: boolean; allowControl: boolean; timeZone?: string };
export type PlayerCommand = { type: "player_command"; label: string } & (
  | { action: "queue_add"; song: Song; position?: "next" | "end" }
  | { action: "play_now"; song: Song }
  | { action: "skip" | "pause" | "resume" }
);
export type ListenRecord = { id: number; name: string; artist: string; cover: string; startedAt: number; listenedSec: number; day: string };
export const colors = { 黑白灰: "#1c1c1e", 雾玫瑰: "#8a5a6b", 夜蓝: "#4a6380", 苔绿: "#6b7a5a", 奶咖: "#8a7360" };
export const levels = { standard: "标准", higher: "较高", exhigher: "极高", lossless: "无损" };
export type Level = keyof typeof levels;
export type Repeat = "列表循环" | "单曲循环" | "随机播放";
export function songTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
function timedLines(raw: string) {
  const lines: { ms: number; text: string }[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const matches = Array.from(row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g));
    const text = row.slice((matches.at(-1)?.index ?? 0) + (matches.at(-1)?.[0].length ?? 0)).trim();
    if (text) for (const m of matches) lines.push({ ms: Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000), text });
  }
  return lines.sort((a, b) => a.ms - b.ms);
}
export function parseLyrics(original: string, translation: string) {
  const translated = new Map(timedLines(translation).map(l => [l.ms, l.text]));
  return timedLines(original).map(l => ({ ...l, translation: translated.get(l.ms) || "" }));
}
export function lineAt(lines: { ms: number }[], ms: number) {
  let low = 0, high = lines.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (lines[mid].ms <= ms) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}
