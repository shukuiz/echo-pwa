"use client";

import { useSyncExternalStore } from "react";
import { colors, levels, lineAt, parseLyrics, type Level, type Repeat, type Song } from "./cloud-music";
import { musicGet, musicPost } from "./music-api";

const storage = "echo-cloud-music-v1";
const initial = {
  queue: [] as Song[], index: -1, positionMs: 0, durationMs: 0, playing: false, fm: false,
  mode: "列表循环" as Repeat, color: colors.黑白灰, level: "exhigher" as Level,
  aware: true, widgetLyrics: true, lyrics: [] as ReturnType<typeof parseLyrics>, error: "", received: [] as string[],
};
let state = initial;
let audio: HTMLAudioElement | null = null, releaseLocal: (() => void) | undefined;
let generation = 0, ownsAudio = false, loaded = false, retry = true, resumeAt = 0;
let lastSave = 0, lastReport = 0, unlocked = false;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function useCloudPlayer() { return useSyncExternalStore(subscribe, () => state, () => initial); }
function patch(update: Partial<typeof initial>, persist = false) {
  state = { ...state, ...update };
  if (persist) {
    const { playing, lyrics, error, ...saved } = state;
    try { localStorage.setItem(storage, JSON.stringify(saved)); } catch {}
    savePosition();
  }
  listeners.forEach(fn => fn());
}
const current = () => state.queue[state.index];
function savePosition() {
  try { localStorage.setItem(storage + "-position", JSON.stringify([current()?.id, state.positionMs])); } catch {}
  lastSave = Date.now();
}
function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(storage) || "{}");
    const queue: Song[] = Array.isArray(data.queue) ? data.queue.filter((s: Song) => s && Number.isSafeInteger(s.id) && typeof s.name === "string") : [];
    const index = Math.min(queue.length - 1, Math.max(0, Math.floor(Number(data.index) || 0)));
    const [id, position] = JSON.parse(localStorage.getItem(storage + "-position") || "[]");
    patch({ queue, index, positionMs: Math.max(0, Number(id === queue[index]?.id ? position : data.positionMs) || 0),
      durationMs: queue[index]?.durationMs || 0, fm: data.fm === true, received: Array.isArray(data.received) ? data.received : [],
      mode: ["列表循环", "单曲循环", "随机播放"].includes(data.mode) ? data.mode : initial.mode,
      level: Object.keys(levels).includes(data.level) ? data.level : initial.level, aware: data.aware !== false,
      color: Object.values(colors).includes(data.color) ? data.color : initial.color, widgetLyrics: data.widgetLyrics !== false });
  } catch {}
}
function report() {
  const song = current();
  if (!song) return;
  const line = lineAt(state.lyrics, state.positionMs);
  lastReport = Date.now();
  void musicPost("now", { songId: song.id, name: song.name, artists: song.artists, album: song.album, cover: song.cover,
    positionMs: state.positionMs, durationMs: state.durationMs,
    playing: state.playing, currentLyric: state.lyrics[line]?.text || "", nextLyric: state.lyrics[line + 1]?.text || "", updatedAt: lastReport }).catch(() => {});
}
export function releaseCloudAudio() {
  generation++;
  if (!ownsAudio) return;
  ownsAudio = false;
  loaded = false;
  audio?.pause();
  patch({ playing: false });
  savePosition();
  report();
  const session = navigator.mediaSession;
  if (session) {
    for (const action of ["play", "pause", "nexttrack", "previoustrack", "seekto"] as const) {
      try { session.setActionHandler(action, null); } catch {}
    }
    session.metadata = null;
    session.playbackState = "none";
  }
}
function mediaSession() {
  const session = navigator.mediaSession, song = current();
  if (!session || !song) return;
  if (typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata({
    title: song.name, artist: song.artists, album: song.album, artwork: song.cover ? [{ src: song.cover }] : [],
  });
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: () => { if (!state.playing) toggleCloud(); }, pause: () => audio?.pause(),
    nexttrack: () => stepCloud(1), previoustrack: () => stepCloud(-1),
    seekto: ({ seekTime }) => { if (seekTime !== undefined) seekCloud(seekTime * 1000); },
  };
  for (const [name, fn] of Object.entries(handlers)) {
    try { session.setActionHandler(name as MediaSessionAction, fn); } catch {}
  }
}
function sync() {
  if (!ownsAudio || !loaded || !audio) return;
  const durationMs = Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : current()?.durationMs || 0;
  const positionMs = Math.round(audio.currentTime * 1000);
  const playing = !audio.paused && !audio.ended;
  const changed = state.playing !== playing;
  patch({ positionMs, durationMs, playing, ...(playing ? { error: "" } : {}) });
  if (changed || Date.now() - lastSave >= 4000) savePosition();
  if (changed || (playing && Date.now() - lastReport >= 15000)) report();
  if (navigator.mediaSession) {
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    try { if (durationMs) navigator.mediaSession.setPositionState({ duration: durationMs / 1000, position: Math.min(positionMs, durationMs) / 1000 }); } catch {}
  }
}
function failure(reason: unknown) {
  patch({ playing: false, error: reason instanceof Error && reason.name === "NotAllowedError" ? "请再点一次播放，允许设备出声" : reason instanceof Error ? reason.message : "暂时无法播放" });
  report();
}
// iOS grants playback to this element during the tap. Track URLs arrive asynchronously.
export function primeCloudAudio() {
  if (!audio || unlocked || audio.currentSrc || audio.src || !navigator.userActivation?.isActive) return;
  audio.src = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
  void audio.play().then(() => { unlocked = true; }).catch(() => {});
}
async function start(index: number, ms: number, refresh = false) {
  const song = state.queue[index], element = audio;
  if (!song || !element) return;
  const ticket = ++generation;
  if (!ownsAudio) releaseLocal?.();
  ownsAudio = true;
  loaded = false;
  element.pause();
  element.removeAttribute("src");
  element.load();
  element.loop = false;
  primeCloudAudio();
  retry = !refresh;
  resumeAt = ms;
  patch({ index, playing: false, durationMs: song.durationMs, positionMs: ms, lyrics: [], error: "" }, true);
  report();
  void musicGet<{ original: string; translation: string }>("lyric", { id: song.id }).then(({ original, translation }) => {
    if (ticket !== generation) return;
    patch({ lyrics: parseLyrics(original, translation) });
    if (state.playing) report();
  }).catch(() => {});
  try {
    const { url } = await musicGet<{ url: string }>("song/url/v1", { id: song.id, level: state.level });
    if (ticket !== generation) return;
    element.src = url;
    loaded = true;
    mediaSession();
    await element.play();
    unlocked = true;
  } catch (e) { if (ticket === generation) failure(e); }
}
export function playList(queue: Song[], index = 0, fm = false) {
  if (!queue[index]) return;
  patch({ queue, fm });
  void start(index, 0);
}
export function receiveSong(key: string, song: Song) {
  if (state.received.includes(key)) return;
  patch({ queue: [...state.queue, song], received: [...state.received, key], index: Math.max(0, state.index) }, true);
}
export function playCard(song: Song) {
  const at = state.queue.findIndex(s => s.id === song.id);
  playList(at < 0 ? [...state.queue, song] : state.queue, at < 0 ? state.queue.length : at);
}
export function toggleCloud() {
  if (!current()) return;
  if (!audio || !loaded || !ownsAudio || audio.error) { void start(state.index, state.positionMs); return; }
  if (audio.paused) void audio.play().catch(failure);
  else audio.pause();
}
export async function stepCloud(delta: 1 | -1, ended = false) {
  const { queue, index, mode, fm } = state;
  if (!queue.length) return;
  if (ended && mode === "单曲循环") { void start(index, 0); return; }
  if (fm && delta === 1 && index === queue.length - 1) {
    const ticket = ++generation;
    try {
      const more = await musicGet<Song[]>("personal_fm");
      if (ticket !== generation) return;
      if (!more.length) throw new Error("暂时没有新的私人 FM 歌曲");
      playList([...state.queue, ...more], index + 1, true);
    } catch (e) { if (ticket === generation) failure(e); }
    return;
  }
  const offset = mode === "随机播放" && queue.length > 1 ? 1 + Math.floor(Math.random() * (queue.length - 1)) : delta;
  void start((index + offset + queue.length) % queue.length, 0);
}
export function seekCloud(ms: number) {
  const positionMs = Math.max(0, Math.min(ms, state.durationMs));
  resumeAt = positionMs;
  if (ownsAudio && loaded && audio?.readyState) audio.currentTime = positionMs / 1000;
  patch({ positionMs });
  savePosition();
}
export function configureCloud(update: Partial<Pick<typeof initial, "color" | "level" | "aware" | "mode" | "widgetLyrics">>) {
  const restart = update.level && update.level !== state.level && state.playing;
  patch(update, true);
  if (restart) void start(state.index, state.positionMs);
}
export function resetCloud() { releaseCloudAudio(); patch({ queue: [], index: -1, durationMs: 0, positionMs: 0, lyrics: [], fm: false, error: "" }, true); }
export function bindCloudAudio(element: HTMLAudioElement, stopLocal: () => void) {
  audio = element;
  releaseLocal = stopLocal;
  unlocked = false;
  restore();
  function metadata() {
    if (!ownsAudio || !loaded) return;
    if (resumeAt > 0 && Number.isFinite(element.duration)) element.currentTime = Math.min(resumeAt / 1000, element.duration);
    resumeAt = 0;
    mediaSession();
    sync();
  }
  function ended() { if (ownsAudio && loaded) void stepCloud(1, true); }
  function failed() {
    if (!ownsAudio || !loaded) return;
    if (retry) void start(state.index, state.positionMs, true);
    else failure(new Error("音频加载失败，请点播放重试"));
  }
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  function stopHeartbeat() { clearInterval(heartbeat); heartbeat = undefined; }
  function playbackChanged() {
    stopHeartbeat();
    sync();
    if (ownsAudio && loaded && !element.paused) heartbeat = setInterval(sync, 15000);
  }
  const events: Record<string, () => void> = { playing: playbackChanged, pause: playbackChanged, timeupdate: sync, seeked: sync, loadedmetadata: metadata, ended, error: failed };
  for (const [event, fn] of Object.entries(events)) element.addEventListener(event, fn);
  return () => {
    releaseCloudAudio();
    stopHeartbeat();
    for (const [event, fn] of Object.entries(events)) element.removeEventListener(event, fn);
    audio = null;
  };
}
