import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { localTime } from "./local-time.js";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

export const cowatchId = value => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
export const legacyCowatch = message => message?.source === "共看" || message?.note === "共看" || /^cowatch-\d+$/.test(message?.id ?? "");
const save = (file, value) => writeJSONAtomic(file, value, { mode: 0o600 });
const comparable = value => value.normalize("NFKC").replace(/[\p{P}\p{S}\s]/gu, "").toLowerCase();
const numerals = "零一二三四五六七八九";
export function partLabel(part) {
  if (!part) return "";
  if (part < 10) return `第${numerals[part]}部`;
  if (part < 100) {
    const tens = Math.floor(part / 10), ones = part % 10;
    return `第${tens > 1 ? numerals[tens] : ""}十${ones ? numerals[ones] : ""}部`;
  }
  return `第${part}部`;
}

const episodeNumber = value => {
  if (/^\d{1,5}$/.test(value)) return Number(value) || null;
  if (value.length === 1) return numerals.indexOf(value) > 0 ? numerals.indexOf(value) : value === "两" ? 2 : value === "十" ? 10 : null;
  const match = value.match(/^([一二两三四五六七八九])?百(?:零)?(.*)$/u);
  if (match) return episodeNumber(match[1] || "一") * 100 + (episodeNumber(match[2]) || 0);
  const tens = value.match(/^([二三四五六七八九])?十([一二三四五六七八九])?$/u);
  return tens ? episodeNumber(tens[1] || "一") * 10 + (episodeNumber(tens[2] || "") || 0) : null;
};

export function displayFields(text) {
  const fields = {};
  for (const [, key, raw] of text.matchAll(/^[ \t]*(博主|标题|字幕)[ \t]*[:：][ \t]*([^\n]+)/gm)) {
    const value = raw.trim().slice(0, 150);
    if (value && !/^(无|未知|不详|不可见|看不清|无字幕|无标题)$/.test(comparable(value))) fields[key] = value;
  }
  return fields;
}

export function videoFields(text) {
  return Object.fromEntries(Object.entries(displayFields(text)).map(([key, value]) => [key, comparable(value)]));
}

export function switchedVideo(before, after) {
  // 有可比的博主或标题时，滚动字幕本身不算切换。
  const keys = ["博主", "标题"].filter(key => before[key] && after[key]);
  if (keys.length) return keys.some(key => before[key] !== after[key]);
  const a = before.字幕, b = after.字幕;
  if (!a || !b || Math.min(a.length, b.length) < 4) return false;
  return !Array.from(a.slice(1), (_, i) => a.slice(i, i + 2)).some(pair => b.includes(pair));
}

export function identifyVideo(fields) {
  const author = fields.博主 || "", title = fields.标题 || "";
  const hints = [title, fields.字幕 || "", author].map(value => value.normalize("NFKC"));
  const quoted = hints.map(value => value.match(/《([^》]{1,80})》/u)?.[1]).find(Boolean);
  const combined = hints.join("\n");
  const partMatch = combined.match(/第\s*([\d零一二两三四五六七八九十百]+)\s*部/u);
  const episodes = "([\\d零一二两三四五六七八九十百]+)";
  const range = new RegExp(`第\\s*${episodes}\\s*(?:集)?\\s*[–—~～至-]\\s*(?:第\\s*)?${episodes}\\s*集`, "u");
  const episodeMatch = combined.match(range) || combined.match(new RegExp(`第\\s*${episodes}\\s*集`, "u"));
  const part = partMatch ? episodeNumber(partMatch[1]) : null;
  const episode = episodeMatch ? episodeNumber(episodeMatch[1]) : null;
  const episodeEnd = episodeMatch?.[2] ? episodeNumber(episodeMatch[2]) : episode;
  const fromTitle = episode ? hints[0].split(/第\s*[\d零一二两三四五六七八九十百]+\s*[集部]/u)[0].replace(/[\p{P}\p{S}\s]+$/u, "").trim() : "";
  const show = quoted?.replace(/\s*第\s*[\d零一二两三四五六七八九十百]+\s*部$/u, "").trim() || fromTitle;
  return { author, title, show: show.slice(0, 80), part, episode, episodeEnd };
}

export const videoLabel = video => video.show
  ? `《${video.show}》${video.part ? partLabel(video.part) + " " : ""}${episodeLabel(video.episode, video.episodeEnd)}`.trim()
  : [video.author, video.title].filter(Boolean).join(" · ");

export function episodeLabel(first, last = first) {
  return first ? `第${first}${last && last !== first ? "–" + last : ""}集` : "";
}

export function createCowatchSessions(dir) {
  const root = join(dir, "cowatch", "sessions");
  const file = id => join(root, id + ".json");
  const get = id => cowatchId(id) ? readJSON(file(id), null) : null;
  const put = session => save(file(session.id), session);
  async function create(at) {
    const session = { id: randomUUID(), startedAt: at, endedAt: null, durationMs: 0, videos: [], messages: [], memories: [], observations: [] };
    await put(session);
    return session;
  }
  async function ids() {
    return (await readdir(root).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    })).filter(name => name.endsWith(".json") && cowatchId(name.slice(0, -5))).map(name => name.slice(0, -5));
  }
  return { get, put, create, ids, voiceFile: (id, name) => join(root, id, name) };
}

export async function recentCowatchLine(dir = DATA_DIR) {
  const latest = await readJSON(join(dir, "cowatch", "latest.json"), null);
  if (!latest?.label || !Number.isFinite(latest.at)) return "";
  const [, month, day] = localTime(latest.at).date.split("-").map(Number);
  return `最近一起看过：${latest.label.replace(/\s*\n\s*/g, " ")}，${month} 月 ${day} 日`;
}

export function saveRecentCowatch(dir, session) {
  const label = session.videos.map(videoLabel).filter(Boolean).at(-1);
  if (!label) return;
  return save(join(dir, "cowatch", "latest.json"), { label, at: session.startedAt });
}
