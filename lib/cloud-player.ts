"use client";

import { useSyncExternalStore } from "react";
import { colors, levels, lineAt, parseLyrics, type Level, type PlayerCommand, type Repeat, type Song } from "./cloud-music";
import { musicGet, musicPost } from "./music-api";

import { finishListening, flushListening, listeningCheckpoint, listeningPaused, listeningStarted, restoreListening } from "./cloud-listening";

const storage = "echo-cloud-music-v1";
const initial = {
  queue: [] as Song[], index: -1, queuedNext: 0, positionMs: 0, durationMs: 0, playing: false, fm: false,
  mode: "列表循环" as Repeat, color: colors.黑白灰, level: "exhigher" as Level,
  aware: true, allowControl: true, widgetLyrics: true, roomId: "", instrumental: false, lyrics: [] as ReturnType<typeof parseLyrics>, error: "", received: [] as string[],
};
let state = initial;
let audio: HTMLAudioElement | null = null, releaseLocal: (() => void) | undefined;
let generation = 0, lyricRequest = 0, ownsAudio = false, resumeAt = 0;
let sourceState: "idle" | "resolving" | "assigned" | "failed" = "idle";
let lastSave = 0, lastReport = 0, unlocked = false;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function useCloudPlayer() { return useSyncExternalStore(subscribe, () => state, () => initial); }
export function useCloudPlaybackLyrics() {
  const playing = useSyncExternalStore(subscribe, () => state.playing, () => initial.playing);
  const lines = useSyncExternalStore(subscribe, () => state.lyrics, () => initial.lyrics);
  const instrumental = useSyncExternalStore(subscribe, () => state.instrumental, () => initial.instrumental);
  return { playing, lines, instrumental };
}
function patch(update: Partial<typeof initial>, persist = false) {
  state = { ...state, ...update };
  if (persist) {
    const { playing, lyrics, instrumental, error, ...saved } = state;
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
    const queuedNext = Math.max(0, Math.min(queue.length - index - 1, Math.floor(Number(data.queuedNext) || 0)));
    patch({ queue, index, queuedNext, positionMs: Math.max(0, Number(id === queue[index]?.id ? position : data.positionMs) || 0),
      durationMs: queue[index]?.durationMs || 0, fm: data.fm === true, received: Array.isArray(data.received) ? data.received : [],
      mode: ["列表循环", "单曲循环", "随机播放"].includes(data.mode) ? data.mode : initial.mode,
      level: Object.keys(levels).includes(data.level) ? data.level : initial.level, aware: data.aware !== false, allowControl: data.allowControl !== false,
      roomId: typeof data.roomId === "string" ? data.roomId : "",
      color: Object.values(colors).includes(data.color) ? data.color : initial.color, widgetLyrics: data.widgetLyrics !== false });
  } catch {}
}
/** Read the shared media clock without notifying React subscribers. */
export function cloudClock() {
  return ownsAudio && sourceState === "assigned" && audio?.readyState && !resumeAt
    ? { ms: audio.currentTime * 1000, duration: state.durationMs }
    : { ms: state.positionMs, duration: state.durationMs };
}
export function cloudMusicNow() {
  const song = current();
  if (!song) return;
  const line = lineAt(state.lyrics, state.positionMs);
  const first = Math.min(state.index, Math.max(0, state.queue.length - 5));
  return { songId: song.id, name: song.name, artists: song.artists, album: song.album, cover: song.cover,
    positionMs: state.positionMs, durationMs: state.durationMs, playing: state.playing, ...(state.roomId ? { roomId: state.roomId } : {}),
    currentLyric: state.lyrics[line]?.text || "", nextLyric: state.lyrics[line + 1]?.text || "",
    queue: state.queue.slice(first, first + 5).map(({ id, name, artists }) => ({ id, name, artists })), updatedAt: Date.now() };
}
function report() {
  const now = cloudMusicNow();
  if (!now) return;
  lastReport = now.updatedAt;
  void musicPost<{ roomId?: string }>("now", now).then(response => {
    if (now.roomId && state.roomId === now.roomId && response?.roomId === "") setCloudRoom("");
  }).catch(() => {});
}
export function releaseCloudAudio() {
  generation++;
  if (!ownsAudio) return;
  finishListening();
  ownsAudio = false;
  sourceState = "idle";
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
    play: resumeCloud, pause: pauseCloud,
    nexttrack: () => stepCloud(1), previoustrack: () => stepCloud(-1),
    seekto: ({ seekTime }) => { if (seekTime !== undefined) seekCloud(seekTime * 1000); },
  };
  for (const [name, fn] of Object.entries(handlers)) {
    try { session.setActionHandler(name as MediaSessionAction, fn); } catch {}
  }
}
function sync() {
  if (!ownsAudio || sourceState !== "assigned" || !audio || audio.error) return;
  const durationMs = Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : current()?.durationMs || 0;
  const positionMs = resumeAt || (!audio.readyState ? state.positionMs : Math.round(audio.currentTime * 1000));
  const playing = !audio.paused && !audio.ended;
  const changed = state.playing !== playing;
  patch({ positionMs, durationMs, playing, ...(playing ? { error: "" } : {}) });
  if (changed || Date.now() - lastSave >= 4000) savePosition();
  if (changed || (playing && Date.now() - lastReport >= 15000)) {
    report();
    if (playing) listeningCheckpoint();
  }
  if (navigator.mediaSession) {
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    try { if (durationMs) navigator.mediaSession.setPositionState({ duration: durationMs / 1000, position: Math.min(positionMs, durationMs) / 1000 }); } catch {}
  }
}
function failure(reason: unknown) {
  listeningPaused();
  patch({ playing: false, error: reason instanceof Error && reason.name === "NotAllowedError" ? "请再点一次播放，允许设备出声" : reason instanceof Error ? reason.message : "暂时无法播放" });
  report();
}
// iOS grants playback to this element during the tap. Track URLs arrive asynchronously.
export function primeCloudAudio() {
  if (!audio || unlocked || audio.currentSrc || audio.src || !navigator.userActivation?.isActive) return;
  audio.src = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
  void audio.play().then(() => { unlocked = true; }).catch(() => {});
}
async function start(index: number, ms: number, continueListening = false) {
  const song = state.queue[index], element = audio;
  if (!song || !element) return;
  if (continueListening) listeningPaused();
  else finishListening();
  const ticket = ++generation, lyricTicket = ++lyricRequest;
  if (!ownsAudio) releaseLocal?.();
  ownsAudio = true;
  sourceState = "resolving";
  element.pause();
  element.removeAttribute("src");
  element.load();
  element.loop = false;
  primeCloudAudio();
  resumeAt = ms;
  patch({ index, playing: false, durationMs: song.durationMs, positionMs: ms, lyrics: [], instrumental: false, error: "" }, true);
  report();
  void musicGet<{ original: string; translation: string; wordTimed?: string; instrumental?: boolean }>("lyric", { id: song.id, timeline: 1 }).then(({ original, translation, wordTimed, instrumental }) => {
    if (lyricTicket !== lyricRequest || !ownsAudio || current()?.id !== song.id) return;
    patch({ lyrics: instrumental ? [] : parseLyrics(original, translation, wordTimed), instrumental: instrumental === true });
    if (state.playing) report();
  }).catch(() => {});
  try {
    const { url } = await musicGet<{ url: string }>("song/url/v1", { id: song.id, level: state.level });
    if (ticket !== generation) return;
    element.src = url;
    sourceState = "assigned";
    mediaSession();
    await element.play();
    unlocked = true;
  } catch (e) {
    if (ticket !== generation) return;
    if (sourceState === "resolving") sourceState = "failed";
    else if (e instanceof Error && e.name === "AbortError") return;
    failure(e);
  }
}
export function playList(queue: Song[], index = 0, fm = false) {
  if (!queue[index]) return;
  patch({ queue, fm, queuedNext: 0 });
  void start(index, 0);
}
export function receiveSong(key: string, song: Song, position: "next" | "end" = "end") {
  if (state.received.includes(key)) return;
  const queue = [...state.queue];
  queue.splice(position === "next" ? state.index + 1 : queue.length, 0, song);
  const queuedNext = state.queuedNext + (position === "next" && state.index >= 0 ? 1 : 0);
  patch({ queue, queuedNext, received: [...state.received, key], index: Math.max(0, state.index) }, true);
  report();
}

export function receivePlayerCommand(key: string, card: PlayerCommand) {
  if (state.received.includes(key)) return;
  if (state.allowControl && card.action === "queue_add") {
    receiveSong(key, card.song, card.position);
    return;
  }
  patch({ received: [...state.received, key] }, true);
  if (!state.allowControl) return;
  switch (card.action) {
    case "play_now": playCard(card.song); break;
    case "skip": void stepCloud(1); break;
    case "pause":
      pauseCloud();
      break;
    case "resume":
      resumeCloud();
      break;
  }
}
export function playCard(song: Song) {
  const at = state.queue.findIndex(s => s.id === song.id);
  playList(at < 0 ? [...state.queue, song] : state.queue, at < 0 ? state.queue.length : at);
}
function pauseCloud() {
  ++generation; // Also cancel a pending FM advance or URL lookup.
  if (!ownsAudio) return;
  if (sourceState === "resolving") sourceState = "idle";
  audio?.pause();
}
function resumeCloud() {
  if (!audio || !current() || sourceState === "resolving") return;
  if (!ownsAudio || sourceState !== "assigned" || audio.error) {
    void start(state.index, state.positionMs, true);
  } else if (audio.paused) {
    const ticket = generation;
    void audio.play().catch(e => { if (ticket === generation) failure(e); });
  }
}
export function toggleCloud() {
  if (ownsAudio && sourceState === "assigned" && audio && !audio.paused && !audio.error) pauseCloud();
  else resumeCloud();
}
export async function stepCloud(delta: 1 | -1, ended = false) {
  const { queue, index, mode, fm } = state;
  if (!queue.length) return;
  // A requested next track takes precedence over one-track repeat and shuffle.
  if (delta === 1 && state.queuedNext > 0 && index + 1 < queue.length) {
    patch({ queuedNext: state.queuedNext - 1 });
    void start(index + 1, 0);
    return;
  }
  if (state.queuedNext) patch({ queuedNext: 0 });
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
  if (ownsAudio && sourceState === "assigned" && audio?.readyState) {
    resumeAt = 0;
    audio.currentTime = positionMs / 1000;
  } else resumeAt = positionMs;
  patch({ positionMs });
  savePosition();
}
export function configureCloud(update: Partial<Pick<typeof initial, "color" | "level" | "aware" | "allowControl" | "mode" | "widgetLyrics">>) {
  if (Object.entries(update).some(([key, value]) => state[key as keyof typeof update] !== value)) patch(update, true);
}
export function setCloudRoom(roomId: string) {
  if (roomId === state.roomId) return;
  finishListening();
  patch({ roomId }, true);
  const song = current();
  if (song && state.playing) listeningStarted(song, roomId);
  if (song && roomId) report();
}
export function resetCloud() { releaseCloudAudio(); patch({ queue: [], index: -1, queuedNext: 0, durationMs: 0, positionMs: 0, lyrics: [], instrumental: false, roomId: "", fm: false, error: "" }, true); }
export function bindCloudAudio(element: HTMLAudioElement, stopLocal: () => void) {
  audio = element;
  releaseLocal = stopLocal;
  unlocked = false;
  restore();
  restoreListening();
  if (typeof window !== "undefined") {
    window.addEventListener("online", flushListening);
    window.addEventListener("pagehide", pageHidden);
    window.addEventListener("pageshow", pageShown);
  }
  function pageHidden() { finishListening(); }
  function syncRoom() {
    const room = state.roomId;
    if (room) void musicGet<{ id: string }>("room").then(({ id }) => {
      if (state.roomId === room && id !== room) setCloudRoom("");
    }).catch(() => {});
  }
  syncRoom();
  function pageShown() {
    syncRoom();
    if (ownsAudio && sourceState === "assigned" && !element.paused && !element.ended && element.readyState >= 3 && current()) listeningStarted(current(), state.roomId);
    void flushListening();
  }
  function metadata() {
    if (!ownsAudio || sourceState !== "assigned") return;
    if (resumeAt > 0) {
      element.currentTime = Math.min(resumeAt / 1000, Number.isFinite(element.duration) ? element.duration : Infinity);
      resumeAt = 0;
    }
    mediaSession();
    sync();
  }
  function ended() {
    if (!ownsAudio || sourceState !== "assigned" || !element.ended) return;
    finishListening(state.mode === "单曲循环" && state.queuedNext === 0);
    void stepCloud(1, true);
  }
  function failed() {
    if (!ownsAudio || sourceState !== "assigned" || !element.error) return;
    // An error can arrive while paused or while WebKit is restoring the page.
    // Keep the last good playhead and resolve a fresh URL on explicit playback.
    sourceState = "failed";
    stopHeartbeat();
    failure(new Error("音频加载失败，请点播放重试"));
  }
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  function stopHeartbeat() { clearInterval(heartbeat); heartbeat = undefined; }
  function playbackChanged() {
    stopHeartbeat();
    if (ownsAudio && sourceState === "assigned" && !element.paused && current()) listeningStarted(current(), state.roomId);
    else listeningPaused();
    sync();
    if (ownsAudio && sourceState === "assigned" && !element.paused) heartbeat = setInterval(sync, 15000);
  }
  const events: Record<string, () => void> = { playing: playbackChanged, pause: playbackChanged, timeupdate: sync, waiting: listeningPaused,
    seeking: listeningPaused, seeked: () => {
      if (ownsAudio && sourceState === "assigned" && !element.paused && element.readyState >= 3 && current()) listeningStarted(current(), state.roomId);
      sync();
    }, loadedmetadata: metadata, ended, error: failed };
  for (const [event, fn] of Object.entries(events)) element.addEventListener(event, fn);
  return () => {
    releaseCloudAudio();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", flushListening);
      window.removeEventListener("pagehide", pageHidden);
      window.removeEventListener("pageshow", pageShown);
    }
    stopHeartbeat();
    for (const [event, fn] of Object.entries(events)) element.removeEventListener(event, fn);
    audio = null;
  };
}
