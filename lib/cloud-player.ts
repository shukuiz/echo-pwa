"use client";

import { useSyncExternalStore } from "react";
import { colors, levels, lineAt, parseLyrics, type Level, type PlayerCommand, type Repeat, type Song } from "./cloud-music";
import { queueCandidates, streamExpiresAt, streamFresh } from "./cloud-queue";
import { musicGet, musicPath, musicPost } from "./music-api";

import { finishListening, flushListening, listeningCheckpoint, listeningPaused, listeningStarted, restoreListening } from "./cloud-listening";
import { bridgeBackgroundAudio, pauseBackgroundAudio, playBackgroundAudio, primeBackgroundAudio } from "./background-audio";

const storage = "echo-cloud-music-v1";
const initial = {
  queue: [] as Song[], index: -1, queuedNext: 0, positionMs: 0, durationMs: 0, playing: false, fm: false,
  mode: "列表循环" as Repeat, color: colors.黑白灰, level: "exhigher" as Level,
  aware: true, allowControl: true, roomId: "", instrumental: false, lyrics: [] as ReturnType<typeof parseLyrics>, error: "", received: [] as string[],
};
let state = initial;
let lyricText = "", trialStartMs = 0;
let audio: HTMLAudioElement | null = null, releaseLocal: ((switchingSource: boolean) => void) | undefined;
let generation = 0, lyricRequest = 0, ownsAudio = false, resumeAt = 0;
let endedGeneration = -1;
let sourceState: "idle" | "resolving" | "assigned" | "failed" = "idle";
let lastSave = 0, lastReport = 0;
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
      color: Object.values(colors).includes(data.color) ? data.color : initial.color });
  } catch {}
}
/** Read the shared media clock without notifying React subscribers. */
export function cloudClock() {
  return ownsAudio && sourceState === "assigned" && audio?.readyState && audio.currentSrc === activeSource && !resumeAt
    ? { ms: audio.currentTime * 1000, duration: state.durationMs }
    : { ms: state.positionMs, duration: state.durationMs };
}
function lyricOffset() {
  // 试听音源如果只包含片段，媒体秒数从片段开头算，歌词仍按全曲走。
  const full = current()?.durationMs || 0;
  return full && state.durationMs < full - 1000 ? trialStartMs : 0;
}
export function cloudLyricClock() {
  const { ms, duration } = cloudClock(), offset = lyricOffset();
  return { ms: ms + offset, duration: duration + offset };
}
export function seekCloudLyric(ms: number) { seekCloud(ms - lyricOffset()); }

export function cloudMusicNow(includeLyrics = true) {
  const song = current();
  if (!song) return;
  const { ms: positionMs, duration: durationMs } = cloudClock();
  const lyricPositionMs = positionMs + lyricOffset();
  const line = lineAt(state.lyrics, lyricPositionMs);
  const playing = ownsAudio && sourceState === "assigned" && !!audio && !audio.paused && !audio.ended;
  const first = Math.min(state.index, Math.max(0, state.queue.length - 5));
  return { songId: song.id, name: song.name, artists: song.artists, album: song.album, cover: song.cover,
    positionMs, durationMs, playing, ...(state.roomId ? { roomId: state.roomId } : {}),
    currentLyric: state.lyrics[line]?.text || "", nextLyric: state.lyrics[line + 1]?.text || "",
    ...(includeLyrics ? { lyrics: lyricText, lyricPositionMs, instrumental: state.instrumental } : {}),
    queue: state.queue.slice(first, first + 5).map(({ id, name, artists }) => ({ id, name, artists })), updatedAt: Date.now() };
}
function report() {
  const now = cloudMusicNow(!!state.roomId);
  if (!now) return;
  lastReport = now.updatedAt;
  void musicPost<{ roomId?: string }>("now", now).then(response => {
    if (now.roomId && state.roomId === now.roomId && response?.roomId === "") setCloudRoom("");
  }).catch(() => {});
}
export function releaseCloudAudio(switchingSource = false) {
  generation++;
  if (!ownsAudio) return;
  wantsPlayback = false;
  advancing = undefined;
  pendingAdvance = undefined;
  finishListening();
  ownsAudio = false;
  sourceState = "idle";
  if (!switchingSource) { audio?.pause(); pauseBackgroundAudio(); }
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
  patch({ positionMs, durationMs, playing });
  prefetch();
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
  pauseBackgroundAudio();
  listeningPaused();
  if (reason instanceof Error && reason.name === "NotAllowedError") wantsPlayback = false;
  patch({ playing: false, error: reason instanceof Error && reason.name === "NotAllowedError" ? "点一下继续，允许设备出声" : reason instanceof Error ? reason.message : "暂时无法播放" });
  report();
}
let wantsPlayback = false;
let recoveryAttempts = 0;
let recoverySongId: number | undefined;
function recoverInterrupted(force = false) {
  const song = current();
  if (wantsPlayback && pendingAdvance && advancing === undefined) {
    stepCloud(pendingAdvance.delta, pendingAdvance.ended);
    return;
  }
  if (!wantsPlayback || !ownsAudio || !song || (!force && !audio?.paused) || audio?.ended || sourceState === "resolving") return;
  if (recoverySongId !== song.id) { recoverySongId = song.id; recoveryAttempts = 0; }
  if (recoveryAttempts >= 2) {
    if (!state.error) patch({ error: "这首歌暂时接不上，点一下继续" });
    return;
  }
  recoveryAttempts++;
  streams.delete(song.id);
  start(state.index, cloudClock().ms, true, undefined, "正在重连…");
}
function retryInterrupted(delay: number, force = false) {
  const ticket = generation;
  window.setTimeout(() => { if (ticket === generation) recoverInterrupted(force); }, delay);
}
// Only prime an unused element during a gesture, before the first cloud URL exists.
export function primeCloudAudio() {
  if (!audio || audio.currentSrc || audio.getAttribute("src") || !navigator.userActivation?.isActive) return;
  audio.src = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
  void audio.play().catch(() => {});
}
type Stream = { url: string; expiresAt: number; refreshAt: number; trial?: boolean; trialStartMs?: number; level: Level };
const streams = new Map<number, Stream>();
const lookups = new Map<number, Promise<Stream>>();
const prefetchRetry = new Map<number, number>();
const unavailable = (error: unknown) => (error as { status?: number } | null)?.status === 404;
function transient(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return status === 0 || status === 408 || status === 429 || (status !== undefined && status >= 500);
}
let plan: { queue: Song[]; index: number; mode: Repeat; fm: boolean; queuedNext: number; candidates: number[] } | undefined;
let prefetchAt = 0;
let previousSongId: number | undefined;
let fmNext: Promise<Song[]> | undefined;
let fmReady: Song[] = [];
let activeSource = "";
let activeLevel: Level;

export function cloudVoiceMixSource(element: HTMLAudioElement) {
  const song = current();
  if (ownsAudio && song && activeSource === element.src && sourceState === "assigned") {
    return musicPath("voice-mix-stream", { id: song.id, level: activeLevel });
  }
}

function resolveStream(id: number) {
  const existing = lookups.get(id);
  if (existing) return existing;
  const level = state.level;
  let lookup!: Promise<Stream>;
  lookup = (async () => {
    let response: Pick<Stream, "url" | "trial" | "trialStartMs"> & { expiresIn?: number } | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { response = await musicGet<typeof response>("song/url/v1", { id, level }); break; }
      catch (error) {
        if (attempt === 2 || !transient(error)) throw error;
        await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
      }
    }
    const { url, expiresIn, trial, trialStartMs } = response!;
    if (!url) throw new Error("歌曲暂无可用音源");
    const now = Date.now(), expiresAt = streamExpiresAt(now, expiresIn);
    const stream = { url, expiresAt, refreshAt: expiresAt - Math.min(35_000, (expiresAt - now) / 2), trial, trialStartMs, level };
    if (lookups.get(id) === lookup && state.level === level) {
      streams.delete(id);
      streams.set(id, stream);
      if (streams.size > 24) streams.delete(streams.keys().next().value!);
    }
    return stream;
  })().finally(() => { if (lookups.get(id) === lookup) lookups.delete(id); });
  lookups.set(id, lookup);
  return lookup;
}

function preparedStream(id: number) {
  const stream = streams.get(id);
  return stream && streamFresh(stream.expiresAt, Date.now(), 15_000) ? stream : undefined;
}

function nextPlan(ended: boolean, delta: 1 | -1 = 1) {
  const { index, queue, mode, fm, queuedNext } = state;
  if (delta === -1) {
    const candidates = queueCandidates(queue.length, index, queuedNext, "列表循环", delta, ended, fm);
    const previous = mode === "随机播放" ? queue.findIndex(song => song.id === previousSongId) : -1;
    return previous >= 0 && previous !== index ? [previous, ...candidates.filter(i => i !== previous)] : candidates;
  }
  if (!ended && mode === "单曲循环" && !queuedNext)
    return queueCandidates(queue.length, index, queuedNext, mode, delta, ended, fm);
  if (!plan || plan.queue !== queue || plan.index !== index || plan.mode !== mode || plan.fm !== fm || plan.queuedNext !== queuedNext) {
    plan = { queue, index, mode, fm, queuedNext, candidates: queueCandidates(queue.length, index, queuedNext, mode, delta, true, fm) };
  }
  return plan.candidates;
}

function prefetch(force = false) {
  if (!ownsAudio || sourceState !== "assigned" || !state.playing) return;
  const now = Date.now();
  if (!force && now - prefetchAt < 3000) return;
  prefetchAt = now;
  const candidates = nextPlan(true);
  if (state.fm && candidates.length <= 1 && !fmNext && !fmReady.length) {
    const request = musicGet<Song[]>("personal_fm");
    fmNext = request;
    void request.then(songs => {
      if (fmNext !== request) return;
      fmReady = songs;
      prefetch(true);
    }).catch(() => {}).finally(() => { if (fmNext === request) fmNext = undefined; });
  }
  const upcoming = candidates.slice(0, 3).map(index => state.queue[index].id);
  const manual = [nextPlan(false, -1)[0], nextPlan(false)[0]].map(index => state.queue[index]?.id);
  const fmIds = fmReady.slice(0, 3).map(song => song.id);
  const ids = new Set([...upcoming, ...fmIds, ...manual]);
  for (const id of prefetchRetry.keys()) {
    if (!ids.has(id)) prefetchRetry.delete(id);
  }
  for (const id of ids) {
    if (id === undefined || now < (prefetchRetry.get(id) ?? 0) || lookups.has(id)) continue;
    const cached = streams.get(id);
    if (!cached || now >= cached.refreshAt) {
      prefetchRetry.set(id, now + 10_000);
      void resolveStream(id).then(() => { prefetchRetry.delete(id); }, () => {});
    }
  }
}

function start(index: number, ms: number, continueListening = false, prepared?: Stream, notice = "", queueUpdate: Partial<Pick<typeof initial, "queue" | "queuedNext" | "fm">> = {}) {
  const song = (queueUpdate.queue ?? state.queue)[index], element = audio;
  if (!song || !element) return;
  const ticket = ++generation, lyricTicket = ++lyricRequest;
  advancing = undefined;
  wantsPlayback = true;
  if (recoverySongId !== song.id) { recoverySongId = song.id; recoveryAttempts = 0; }
  if (!ownsAudio) releaseLocal?.(!!prepared);
  ownsAudio = true;
  sourceState = "resolving";
  resumeAt = ms;
  lyricText = "";
  trialStartMs = 0;
  const update = { ...queueUpdate, index, playing: false, durationMs: song.durationMs, positionMs: ms, lyrics: [], instrumental: false, error: notice };

  function onFailure(e: unknown) {
    if (ticket !== generation || (e instanceof Error && e.name === "AbortError")) return;
    if (sourceState === "resolving") {
      sourceState = "failed";
      if (element && !element.paused) element.pause();
    }
    failure(e);
    if (wantsPlayback && transient(e)) retryInterrupted(350);
  }
  function play(stream: Stream) {
    if (ticket !== generation || !element) return;
    if (song.trial !== stream.trial) {
      const queue = [...(queueUpdate.queue ?? state.queue)];
      queue[index] = { ...song, trial: stream.trial };
      state = { ...state, queue };
    }
    trialStartMs = stream.trial ? stream.trialStartMs || 0 : 0;
    element.loop = false;
    element.src = stream.url;
    activeSource = element.src;
    activeLevel = stream.level;
    sourceState = "assigned";
    const playback = element.play();
    mediaSession();
    void playback.then(() => {
      if (ticket === generation && !element.paused && !element.ended) playBackgroundAudio();
    }, onFailure);
  }

  if (continueListening) listeningPaused();
  else finishListening();
  prefetchAt = 0;
  if (prepared) {
    // Publish the new track to media callbacks, then hand off before notifying UI or fetching lyrics.
    state = { ...state, ...update };
    play(prepared);
    patch({}, true);
  } else {
    patch(update, true);
    void resolveStream(song.id).then(play, onFailure);
  }
  report();
  void musicGet<{ original: string; translation: string; wordTimed?: string; instrumental?: boolean }>("lyric", { id: song.id, timeline: 1 }).then(({ original, translation, wordTimed, instrumental }) => {
    if (lyricTicket !== lyricRequest || !ownsAudio || current()?.id !== song.id) return;
    const lyrics = instrumental ? [] : parseLyrics(original, translation, wordTimed);
    const originalLines = instrumental ? [] : parseLyrics(original, "");
    lyricText = (originalLines.length ? originalLines : lyrics).map(line => line.text.trim()).filter(Boolean).join("\n").slice(0, 4000);
    patch({ lyrics, instrumental: instrumental === true });
    if (state.playing || state.roomId) report();
  }).catch(() => {});
}

export function playList(queue: Song[], index = 0, fm = false) {
  if (!queue[index]) return;
  pendingAdvance = undefined;
  recoveryAttempts = 0;
  plan = undefined;
  previousSongId = undefined;
  fmReady = []; fmNext = undefined;
  primeCloudAudio();
  primeBackgroundAudio();
  start(index, 0, false, preparedStream(queue[index].id), "", { queue, fm, queuedNext: 0 });
}
export function receiveSong(key: string, song: Song, position: "next" | "end" = "end") {
  if (state.received.includes(key)) return;
  const queue = [...state.queue];
  queue.splice(position === "next" ? state.index + 1 : queue.length, 0, song);
  const queuedNext = state.queuedNext + (position === "next" && state.index >= 0 ? 1 : 0);
  patch({ queue, queuedNext, received: [...state.received, key], index: Math.max(0, state.index) }, true);
  prefetch(true);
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
  wantsPlayback = false;
  advancing = undefined;
  if (!ownsAudio) return;
  pauseBackgroundAudio();
  if (sourceState === "resolving") sourceState = "idle";
  audio?.pause();
}
let pendingAdvance: { delta: 1 | -1; ended: boolean } | undefined;
let advancing: number | undefined;
function resumeCloud() {
  const song = current();
  if (!audio || !song || sourceState === "resolving" || advancing !== undefined) return;
  primeBackgroundAudio();
  wantsPlayback = true;
  recoveryAttempts = 0;
  if (pendingAdvance) {
    const { delta, ended } = pendingAdvance;
    stepCloud(delta, ended);
    return;
  }
  if (!ownsAudio || sourceState !== "assigned" || audio.error) {
    primeCloudAudio();
    start(state.index, state.positionMs, true, audio.error || sourceState === "failed" ? undefined : preparedStream(song.id));
  } else if (audio.paused) {
    if (state.error) patch({ error: "" });
    const ticket = generation;
    void audio.play().catch(e => { if (ticket === generation) failure(e); });
  }
}
export function toggleCloud() {
  if (ownsAudio && (advancing !== undefined || (sourceState === "assigned" && audio && !audio.paused && !audio.error))) pauseCloud();
  else resumeCloud();
}
export function stepCloud(delta: 1 | -1, ended = false, readyOnly = false) {
  pendingAdvance = undefined;
  const { queue, index, mode, fm, queuedNext } = state;
  if (!queue.length) return false;
  const candidates = nextPlan(ended, delta);
  const more = fm && delta === 1 && !candidates.length ? fmReady : [];
  const nextQueue = more.length ? [...queue, ...more] : queue;
  const indexes = more.length ? more.map((_, i) => queue.length + i) : candidates;
  const repeated = ended && mode === "单曲循环" && candidates[0] === index;
  if (repeated && audio && activeSource && audio.src === activeSource) {
    const element = audio, ticket = generation;
    element.currentTime = 0;
    void element.play().catch(e => { if (ticket === generation) failure(e); });
    finishListening(true);
    if (!element.paused && current()) listeningStarted(current(), state.roomId);
    sync();
    return true;
  }
  function advance(i: number, stream: Stream, notice = "") {
    pendingAdvance = undefined;
    const previous = queue[index];
    console.info("[music] track switch", {
      from: previous?.id, to: nextQueue[i]?.id, source: ended ? "ended" : delta < 0 ? "previous" : "manual-next",
      positionMs: state.positionMs, declaredDurationMs: previous?.durationMs ?? 0,
      mediaDurationMs: Number.isFinite(audio?.duration) ? Math.round(audio!.duration * 1000) : 0,
      cached: stream === prepared, remainingUrlMs: stream.expiresAt - Date.now(),
      trial: previous?.trial === true, nextTrial: stream.trial === true,
    });
    const remaining = delta === 1 && i > index && i <= index + queuedNext ? queuedNext - (i - index) : 0;
    if (more.length) fmReady = [];
    plan = undefined;
    previousSongId = queue[index]?.id;
    start(i, 0, false, stream, notice, { queue: nextQueue, queuedNext: remaining });
  }
  const next = nextQueue[indexes[0]], prepared = next && preparedStream(next.id);
  if (prepared) {
    advance(indexes[0], prepared);
    return true;
  }
  if (readyOnly) return false;
  if (ended) console.warn("[music] 自动连播预取未命中", { from: queue[index]?.id, next: next?.id, expired: !!(next && streams.has(next.id)), fm, room: !!state.roomId });
  if (!ended) primeCloudAudio();
  const ticket = ++generation, level = state.level;
  if (ended) {
    advancing = ticket;
    pendingAdvance = { delta, ended };
    bridgeBackgroundAudio();
  }
  const stillCurrent = () => ticket === generation && state.queue === queue && state.level === level;
  void (async () => {
    const failures: string[] = [];
    for (const i of indexes) {
      try {
        const id = nextQueue[i].id;
        const stream = preparedStream(id) ?? await resolveStream(id);
        if (!stillCurrent()) return;
        advance(i, stream, failures.length ? `已跳过：${failures.join("、")}` : "");
        return;
      } catch (error) {
        if (!stillCurrent()) return;
        if (!unavailable(error)) {
          pendingAdvance = { delta, ended };
          if (ended) failure(new Error("下一首暂时接不上，点一下继续"));
          else patch({ error: "下一首暂时接不上，点一下继续" });
          return;
        }
        failures.push(nextQueue[i].name);
      }
    }
    if (fm && delta === 1 && index === queue.length - 1 && !more.length) {
      const songs = fmReady.length ? fmReady : await (fmNext ?? musicGet<Song[]>("personal_fm"));
      if (!stillCurrent()) return;
      if (!songs.length) throw new Error("暂时没有新的私人 FM 歌曲");
      fmReady = songs;
      stepCloud(delta, ended);
    } else failure(new Error(`没有可播放的下一首${failures.length ? `，已跳过：${failures.join("、")}` : ""}`));
  })().catch(e => { if (stillCurrent()) failure(e); }).finally(() => {
    if (advancing === ticket) advancing = undefined;
  });
  return false;
}
export function seekCloud(ms: number) {
  const positionMs = Math.max(0, Math.min(ms, state.durationMs));
  if (ownsAudio && sourceState === "assigned" && audio?.readyState) {
    resumeAt = 0;
    audio.currentTime = positionMs / 1000;
  } else resumeAt = positionMs;
  patch({ positionMs });
  savePosition();
  if (state.roomId) report();
}
export function configureCloud(update: Partial<Pick<typeof initial, "color" | "level" | "aware" | "allowControl" | "mode">>) {
  if (update.level && update.level !== state.level) { streams.clear(); lookups.clear(); prefetchRetry.clear(); }
  if (Object.entries(update).some(([key, value]) => state[key as keyof typeof update] !== value)) { patch(update, true); prefetch(true); }
}
export function setCloudRoom(roomId: string) {
  if (roomId === state.roomId) return;
  finishListening();
  patch({ roomId }, true);
  const song = current();
  if (song && state.playing) listeningStarted(song, roomId);
  if (song && roomId) report();
}
export function resetCloud() { streams.clear(); lookups.clear(); prefetchRetry.clear(); plan = undefined; fmReady = []; fmNext = undefined; releaseCloudAudio(); patch({ queue: [], index: -1, queuedNext: 0, durationMs: 0, positionMs: 0, lyrics: [], instrumental: false, roomId: "", fm: false, error: "" }, true); }
export function bindCloudAudio(element: HTMLAudioElement, stopLocal: (switchingSource: boolean) => void) {
  audio = element;
  releaseLocal = stopLocal;
  activeSource = "";
  restore();
  restoreListening();
  if (typeof window !== "undefined") {
    window.addEventListener("online", flushListening);
    window.addEventListener("online", recoverOnOnline);
    window.addEventListener("pagehide", pageHidden);
    window.addEventListener("pageshow", pageShown);
    window.document?.addEventListener("visibilitychange", visibilityChanged);
  }
  function pageHidden() { sync(); savePosition(); prefetch(true); finishListening(); }
  function recoverOnOnline() { recoverInterrupted(); }
  function visibilityChanged() {
    if (document.hidden) { sync(); savePosition(); prefetch(true); }
    else pageShown();
  }
  function syncRoom() {
    const room = state.roomId;
    if (room) void musicGet<{ id: string }>("room").then(({ id }) => {
      if (state.roomId === room && id !== room) setCloudRoom("");
    }).catch(() => {});
  }
  syncRoom();
  function pageShown() {
    syncRoom();
    sync();
    prefetch(true);
    if (ownsAudio && sourceState === "assigned" && !element.paused && !element.ended && element.readyState >= 3 && current()) listeningStarted(current(), state.roomId);
    void flushListening();
    recoverInterrupted();
  }
  function metadata() {
    if (!ownsAudio || sourceState !== "assigned") return;
    if (resumeAt > 0) {
      element.currentTime = Math.min(resumeAt / 1000, Number.isFinite(element.duration) ? element.duration : Infinity);
      resumeAt = 0;
    }
    sync();
  }
  function ended() {
    if (!ownsAudio || !wantsPlayback || sourceState !== "assigned" || !element.ended || endedGeneration === generation) return;
    if (!stepCloud(1, true)) {
      endedGeneration = generation;
      finishListening();
      sync();
    }
  }
  function timeupdate() {
    sync();
  }
  function failed() {
    if (!ownsAudio || sourceState !== "assigned" || !element.error) return;
    // An error can arrive while paused or while WebKit is restoring the page.
    // Keep the last good playhead and resolve a fresh URL on explicit playback.
    sourceState = "failed";
    stopHeartbeat();
    failure(new Error("音频加载失败，请点播放重试"));
    if (wantsPlayback) retryInterrupted(500, true);
  }
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let stalledTimer: ReturnType<typeof setTimeout> | undefined;
  function clearStalledTimer() { clearTimeout(stalledTimer); stalledTimer = undefined; }
  function waiting() {
    listeningPaused();
    clearStalledTimer();
    if (!wantsPlayback || !ownsAudio) return;
    const ticket = generation;
    stalledTimer = setTimeout(() => {
      if (ticket === generation && element.readyState < 3) recoverInterrupted(true);
    }, 7000);
  }
  function stopHeartbeat() { clearInterval(heartbeat); heartbeat = undefined; }
  function playbackChanged() {
    clearStalledTimer();
    stopHeartbeat();
    if (ownsAudio && sourceState === "assigned" && !element.paused && current()) {
      playBackgroundAudio();
      listeningStarted(current(), state.roomId);
    } else {
      listeningPaused();
      if (ownsAudio && sourceState === "assigned" && !element.ended) pauseBackgroundAudio();
    }
    sync();
    if (ownsAudio && sourceState === "assigned" && !element.paused) heartbeat = setInterval(sync, 15000);
  }
  const events: Record<string, () => void> = { playing: playbackChanged, pause: playbackChanged, timeupdate, waiting, stalled: waiting,
    seeking: listeningPaused, seeked: () => {
      if (ownsAudio && sourceState === "assigned" && !element.paused && element.readyState >= 3 && current()) listeningStarted(current(), state.roomId);
      sync();
    }, loadedmetadata: metadata, ended, error: failed };
  for (const [event, fn] of Object.entries(events)) element.addEventListener(event, fn);
  return () => {
    releaseCloudAudio();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", flushListening);
      window.removeEventListener("online", recoverOnOnline);
      window.removeEventListener("pagehide", pageHidden);
      window.removeEventListener("pageshow", pageShown);
      window.document?.removeEventListener("visibilitychange", visibilityChanged);
    }
    stopHeartbeat();
    clearStalledTimer();
    for (const [event, fn] of Object.entries(events)) element.removeEventListener(event, fn);
    audio = null;
  };
}
