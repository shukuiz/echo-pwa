import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { localTime } from "./local-time.js";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

export const cowatchId = value => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
export const legacyCowatch = message => message?.source === "共看" || message?.note === "共看" || /^cowatch-\d+$/.test(message?.id ?? "");
const save = (file, value) => writeJSONAtomic(file, value, { mode: 0o600 });
export const comparable = value => value.normalize("NFKC").replace(/[\p{P}\p{S}\s]/gu, "").toLowerCase();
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

const pageTypes = new Map([
  ["视频", "video"], ["视频播放中", "video"], ["video", "video"], ["设置", "settings"], ["聊天", "chat"],
  ["桌面", "desktop"], ["其他", "other"], ["其他app", "other"], ["未知", "unknown"],
]);
const topics = new Set(["猫猫", "宠物", "美食", "搞笑", "游戏", "日常", "其他"]);
const interludeText = {
  settings: "她去看设置时", chat: "她去回消息时", desktop: "她回到桌面时", other: "她在别的页面时",
};

/** 切出视频本身不记；只有祂在那一页真的吐槽了，才记一句「她去回消息时，祂说：…」。 */
export function interludeLine(page, said) {
  const text = typeof said === "string" ? said.replace(/\s+/g, " ").trim() : "";
  if (!Object.hasOwn(interludeText, page) || !text) return null;
  const chars = Array.from(text);
  return interludeText[page] + "，祂说：" + (chars.length > 40 ? chars.slice(0, 40).join("") + "…" : text);
}

function readable(value) {
  if (!value) return false;
  const normalized = comparable(value.replace(/[（(][^）)]*[）)]/gu, ""));
  return !!normalized && !/^(?:(?:无|没有|未知|不详|不清楚|未显示|未识别|看不了|看不清楚?|看不见|看不到|不可见|无法(?:辨认|识别|看清)|未能辨认)(?:博主|用户名|标题|字幕|剧名|集数)?|匿名(?:用户|博主|账号)?|空(?:白)?|none|null|na|unknown|unknownuser)$/u.test(normalized);
}

export function parseCowatchFrame(text) {
  const fields = {};
  for (const [, key, raw] of text.matchAll(/^[ 	]*(页面|博主|标题|字幕|剧名|集数|题材)[ 	]*[:：][ 	]*([^\n]+)/gm)) {
    const value = raw.trim().slice(0, 240);
    if (!Object.hasOwn(fields, key) && (key === "页面" || readable(value))) fields[key] = value;
  }
  const page = pageTypes.get(comparable(fields.页面 || "")) || "unknown";
  return page === "video" ? { page, ...fields } : { page };
}

const number = "[\\d零一二两三四五六七八九十百]+";
const partPattern = new RegExp(`第\\s*(${number})\\s*部`, "u");
const episodePattern = new RegExp(`第\\s*(${number})\\s*(?:(?:集)?\\s*[–—~～至-]\\s*(?:第\\s*)?(${number})\\s*)?集`, "u");

export function identifyVideo(frame, roleName = "") {
  if (frame.page !== "video") return null;
  const title = (frame.标题 || "").normalize("NFKC");
  const explicit = (frame.剧名 || "").normalize("NFKC");
  const heading = [explicit, frame.集数, title].filter(Boolean).join("\n");
  const partMatch = heading.match(partPattern);
  const episodeMatch = heading.match(episodePattern);
  const episode = episodeMatch ? episodeNumber(episodeMatch[1]) : null;
  const episodeEnd = episodeMatch?.[2] ? episodeNumber(episodeMatch[2]) : episode;
  const part = partMatch ? episodeNumber(partMatch[1]) : null;
  // 字幕和博主名从不用于认剧；剧名行只收画面内标在片头、角标或播放卡上的字。
  const quotedTitle = title.match(/^《([^》]{1,80})》(.*)$/u);
  const titleIsEpisode = quotedTitle && episodePattern.test(quotedTitle[2]) &&
    !quotedTitle[2].replace(partPattern, "").replace(episodePattern, "").replace(/[\p{P}\p{S}\s]/gu, "");
  let show = explicit ? explicit.match(/《([^》]{1,80})》/u)?.[1] || explicit : titleIsEpisode ? quotedTitle[1] : "";
  show = show.replace(partPattern, "").replace(episodePattern, "").trim();
  if (show && (!readable(show) || /^(?:短剧|合集|剧集|短剧合集)$/u.test(comparable(show)))) show = "";
  let key = comparable(show);
  if (!key && episode && /短剧|剧集合集|合集/u.test(title)) {
    const label = title.replace(partPattern, "").replace(episodePattern, "").replace(/短剧|剧集合集|合集/gu, "");
    show = label.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "").trim();
    key = comparable(show);
    if (!key) {
      show = "未标剧名的短剧";
      key = "unnamed:";
    }
  }
  if (!key || [roleName, frame.博主 || ""].some(name => comparable(name) === key)) return null;
  return { show: show.slice(0, 80), key, part, episode, episodeEnd };
}

function identity(frame, drama) {
  return { author: comparable(frame.博主 || ""), title: comparable(frame.标题 || ""), drama: drama?.key || "" };
}

function changes(before, after) {
  return Object.fromEntries(Object.keys(after).filter(key => before[key] && after[key] && before[key] !== after[key])
    .map(key => [key, after[key]]));
}

export function advanceCowatchFrame(session, ts, text, remember, roleName) {
  const frame = parseCowatchFrame(text);
  const videos = [...session.videos];
  let video = videos.at(-1);
  // 升级前的分段没有经过两张画面确认，新画面从自己的识别状态开始。
  const prior = session.frameState || { page: "unknown", away: {} };
  const state = { ...prior, page: frame.page, at: ts };
  const interludes = [...(session.interludes || [])];
  const rows = [];
  let showKey = null, videoId = null;
  if (frame.page !== "video") {
    state.pending = state.evidence = null;
    rows.push({ kind: "page", page: frame.page, ts });
  } else {
    const drama = identifyVideo(frame, roleName);
    const next = identity(frame, drama);
    const before = prior.identity || {};
    const diff = changes(before, next);
    const keys = Object.keys(diff);
    const split = keys.some(key => diff[key] === prior.pending?.diff[key]);
    const candidate = { ts, text, frame, drama, diff };
    if (!prior.identity || split) {
      const first = split ? prior.pending : candidate;
      if (video?.endedAt === null || (video && session.endedAt !== null && video.endedAt === session.endedAt)) {
        videos[videos.length - 1] = { ...video, endedAt: first.ts };
      }
      video = { id: randomUUID(), startedAt: first.ts, endedAt: session.endedAt };
      videos.push(video);
      state.identity = { author: next.author || comparable(first.frame.博主 || ""), title: next.title || comparable(first.frame.标题 || "") };
      video.author = frame.博主 || first.frame.博主;
      video.title = frame.标题 || first.frame.标题;
    } else {
      video = { ...video };
      videos[videos.length - 1] = video;
      state.identity = { ...before };
      for (const [key, value] of Object.entries(next)) if (key !== "drama" && !before[key] && value && !keys.length) state.identity[key] = value;
      if (!keys.length) {
        video.author ||= frame.博主;
        video.title ||= frame.标题;
      }
    }

    state.pending = keys.length && !split ? candidate : null;
    const previous = prior.evidence;
    state.evidence = drama ? candidate : null;
    if (!state.pending) {
      videoId = video.id;
      const topic = topics.has(frame.题材) ? frame.题材 : "其他";
      if (!video.topic || video.topic === "其他") video.topic = topic;
      const confirmed = drama && previous?.drama.key === drama.key && (drama.key !== "unnamed:" ||
        (previous.drama.episode === drama.episode && previous.drama.episodeEnd === drama.episodeEnd));
      const known = drama && video.dramaKey === drama.key &&
        (drama.key !== "unnamed:" || (drama.episode >= video.episode && drama.episodeEnd <= video.episodeEnd));
      if (confirmed || known) {
        state.identity.drama = drama.key;
        showKey = video.showKey || (drama.key === "unnamed:" ? drama.key + video.id : drama.key);
        const episodes = [video.episode, video.episodeEnd, drama.episode, drama.episodeEnd,
          ...(confirmed ? [previous.drama.episode, previous.drama.episodeEnd] : [])].filter(Number.isFinite);
        Object.assign(video, { show: drama.show, dramaKey: drama.key, showKey,
          part: drama.part || (confirmed && previous.drama.part) || video.part || null,
          episode: episodes.length ? Math.min(...episodes) : null, episodeEnd: episodes.length ? Math.max(...episodes) : null });
        if (confirmed && previous.text) {
          rows.push({ kind: "vision", page: "video", ts: previous.ts, videoId, showKey, text: previous.text,
            raw: [previous.frame.标题, previous.frame.字幕].filter(Boolean).join("\n") });
        }
        rows.push({ kind: "vision", page: "video", ts, videoId, showKey, text,
          raw: [frame.标题, frame.字幕].filter(Boolean).join("\n") });
      } else {
        rows.push({ kind: "page", page: frame.page, ts, videoId });
      }
    } else {
      rows.push({ kind: "page", page: frame.page, ts, videoId: null });
    }
  }
  const present = frame.page === "video" && !state.pending ? (video?.showKey || null)
    : state.pending ? prior.present : null;
  state.away = { ...prior.away };
  if (prior.present && present !== prior.present) state.away[prior.present] = ts;
  if (present) delete state.away[present];
  state.present = present;
  state.videoId = videoId;
  const previousRows = remember ? session.observations.filter(row => row.kind === "audio" || !rows.some(next => next.ts === row.ts)) : [];
  if (!remember) {
    state.pending = state.pending && { ...state.pending, text: "", frame: { 博主: frame.博主, 标题: frame.标题 } };
    state.evidence = state.evidence && { ...state.evidence, text: "", frame: {} };
  }
  return { session: { ...session, videos, interludes, frameState: state, observations: remember ? [...previousRows, ...rows] : [] },
    row: { kind: "vision", page: frame.page, ts, text, videoId } };
}

export function ordinaryVideoLine(videos) {
  const topics = [...new Set(videos.filter(video => !video.showKey && video.topic).map(video => video.topic))];
  const known = topics.filter(topic => topic !== "其他");
  return known.length ? `今天一起刷了${known.length > 1 ? known.slice(0, -1).join("、") + "和" : ""}${known.at(-1)}`
    : topics.length ? "今天一起刷了会儿视频" : "";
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
    const session = { id: randomUUID(), startedAt: at, endedAt: null, durationMs: 0, videos: [], messages: [], memories: [], interludes: [], observations: [] };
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

export function recentCowatchLabel(session) {
  const deleted = new Set((session.memories || []).filter(card => card.deleted).map(card => card.showKey));
  return session.videos.filter(video => video.showKey && !deleted.has(video.showKey)).map(videoLabel).at(-1) || "";
}

export async function saveRecentCowatch(dir, session) {
  const file = join(dir, "cowatch", "latest.json");
  const label = recentCowatchLabel(session);
  if (label) return save(file, { label, sessionId: session.id, at: session.startedAt });
  const latest = await readJSON(file, null);
  if (latest?.sessionId === session.id) await save(file, null);
}
