export type Song = { id: number; name: string; artists: string; album: string; cover: string; durationMs: number; trial?: boolean };
export type SongList = { id: number; name: string; cover: string; count: number; favorite: boolean };
export type MusicAccount = { loggedIn: boolean; accountId?: number; nickname: string; avatar: string; vip: boolean; aware: boolean; allowPlaylists: boolean; allowControl: boolean; noticeAnomalies?: boolean; timeZone?: string };
export type PlayerCommand = { type: "player_command"; label: string } & (
  | { action: "queue_add"; song: Song; position?: "next" | "end" }
  | { action: "play_now"; song: Song }
  | { action: "skip" | "pause" | "resume" }
);
export function playerActionText(card: PlayerCommand) {
  if (card.action === "play_now") return `点播了《${card.song.name}》`;
  if (card.action === "queue_add") return `把《${card.song.name}》加到了${card.position === "next" ? "下一首" : "队尾"}`;
  return { skip: "切到了下一首", pause: "暂停了播放", resume: "继续播放了音乐" }[card.action];
}
export type ListenRecord = { id: number; name: string; artist: string; cover: string; startedAt: number; listenedSec: number; day: string; roomId?: string; repeated?: boolean; segments?: { at: number; seconds: number }[] };
export const colors = { 黑白灰: "#1c1c1e", 雾玫瑰: "#8a5a6b", 夜蓝: "#4a6380", 苔绿: "#6b7a5a", 奶咖: "#8a7360" };
export const levels = { standard: "标准", higher: "较高", exhigher: "极高", lossless: "无损" };
export type Level = keyof typeof levels;
export type Repeat = "列表循环" | "单曲循环" | "随机播放";
export function songTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
// LRC 的正偏移会让歌词提前出现。逐字歌词的起点已是绝对时间。
function timedLines(raw: string) {
  const lines: { ms: number; text: string }[] = [];
  const offset = Number(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im.exec(raw)?.[1]) || 0;
  for (const row of raw.split(/\r?\n/)) {
    const millisecond = /^\[(\d+),\d+\](.*)/.exec(row);
    if (millisecond) {
      const text = millisecond[2].replace(/\(\d+,\d+,\d+\)/g, "").trim();
      if (text) lines.push({ ms: Number(millisecond[1]), text });
      continue;
    }
    const matches = Array.from(row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g));
    const text = row.slice((matches.at(-1)?.index ?? 0) + (matches.at(-1)?.[0].length ?? 0)).trim();
    if (text) for (const m of matches) lines.push({ ms: Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000) - offset, text });
  }
  return lines.sort((a, b) => a.ms - b.ms);
}
export type LyricLine = { ms: number; text: string; translation: string; end?: number; words?: { ms: number; duration: number; end: number }[] };

export function parseLyrics(original: string, translation: string, wordTimed = ""): LyricLine[] {
  const translated = timedLines(translation);
  const alignment = new Map(translated.map(row => [row.ms, row.text]));
  const rows: LyricLine[] = [];
  for (const row of wordTimed.split(/\r?\n/)) {
    const stamp = /^\[(\d+),(\d+)\]/.exec(row);
    if (!stamp) continue;
    let text = "";
    const words: NonNullable<LyricLine["words"]> = [];
    for (const word of row.slice(stamp[0].length).matchAll(/\((\d+),(\d+),\d+\)(.*?)(?=\(\d+,\d+,\d+\)|$)/g)) {
      text += word[3];
      words.push({ ms: Number(word[1]), duration: Number(word[2]), end: text.length });
    }
    if (!text.trim()) continue;
    const ms = Number(stamp[1]), i = lineAt(translated, ms + 150);
    const nearby = translated[i];
    rows.push({ ms, text, translation: alignment.get(ms) || (nearby && Math.abs(nearby.ms - ms) <= 150 ? nearby.text : ""),
      end: ms + Number(stamp[2]), words });
  }
  if (rows.length) return rows.sort((a, b) => a.ms - b.ms);
  return timedLines(original).map(l => ({ ...l, translation: alignment.get(l.ms) || "" }));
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
