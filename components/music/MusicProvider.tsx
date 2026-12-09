"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { bindCloudAudio, cloudVoiceMixSource, releaseCloudAudio, receiveSong } from "@/lib/cloud-player";
import { useStore } from "@/lib/store";
import { watchPageVisibility } from "@/lib/page-visibility";
import { downscale } from "@/lib/idb";
import { adjacentMusicTrack, EMPTY_MUSIC, musicText, type MusicLibrary, type MusicTrack } from "@/lib/music-data";
import { readMusic, type MusicChange } from "@/lib/music-db";
import { musicFileType, readMusicTags } from "@/lib/music-tags";
import { bindBackgroundAudio, playBackgroundAudio, pauseBackgroundAudio, primeBackgroundAudio } from "@/lib/background-audio";
import { bindVoiceMix } from "@/lib/voice-mix";

const INITIAL_POSITION = { time: 0, duration: 0, playing: false };
const LOCAL_PLAYBACK_KEY = "echo-local-music-playback-v1";

type Player = MusicLibrary & {
  ready: boolean;
  error: string;
  current: MusicTrack | undefined;
  position: typeof INITIAL_POSITION;
  select: (id: string) => void;
  toggle: () => void;
  advance: (direction: 1 | -1) => void;
  seek: (time: number) => void;
  pauseForStory: () => void;
  change: (change: MusicChange) => Promise<void>;
  importFiles: (files: File[]) => Promise<{ added: number; skipped: string[] }>;
};

const MusicContext = createContext<Player | null>(null);

export function useMusic() {
  const player = useContext(MusicContext);
  if (!player) throw new Error("缺少音乐播放器");
  return player;
}

function CloudPlayback({ audioRef, stopLocal }: { audioRef: RefObject<HTMLAudioElement>; stopLocal: (switchingSource: boolean) => void }) {
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const unbindCloud = bindCloudAudio(audio, stopLocal);
    const unbindMix = bindVoiceMix(audio, () => cloudVoiceMixSource(audio));
    return () => { unbindMix(); unbindCloud(); };
  }, [audioRef, stopLocal]);
  const { messages } = useStore();
  useEffect(() => {
    for (const msg of messages) {
      if (msg.role === "echo" && msg.status === "done" && msg.card?.type === "song") receiveSong(msg.genId || msg.id, msg.card);
    }
  }, [messages]);
  return null;
}

export function MusicProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const backgroundRef = useRef<HTMLAudioElement>(null);
  const visible = useRef(false);
  const source = useRef<{ id: string; url: string }>();
  const clearLocalSession = useRef<() => void>();
  const storyHasSession = useRef(false);
  const libraryRef = useRef(EMPTY_MUSIC);
  const channel = useRef<BroadcastChannel | null>(null);
  const savedPosition = useRef<{ id: string; time: number; duration: number } | null>(null);
  const lastPositionSave = useRef(0);
  const intent = useRef(false);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>();
  const [library, setLibrary] = useState(EMPTY_MUSIC);
  const [ready, setReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [position, setPosition] = useState(INITIAL_POSITION);
  const [error, setError] = useState("");
  const [localSessionSuspended, setLocalSessionSuspended] = useState(false);
  const current = library.tracks.find((track) => track.id === activeId);

  const stopLocal = useCallback((switchingSource: boolean, keepSource: boolean) => {
    const audio = audioRef.current, previous = source.current;
    source.current = undefined;
    if (previous) {
      intent.current = false;
      clearTimeout(retryTimer.current);
      clearLocalSession.current?.();
      if (!switchingSource) { audio?.pause(); pauseBackgroundAudio(); }
      if (!keepSource) {
        audio?.removeAttribute("src");
        audio?.load();
      }
      URL.revokeObjectURL(previous.url);
    }
    setActiveId(null);
    setPosition(INITIAL_POSITION);
    setError("");
  }, []);

  const stop = useCallback(() => stopLocal(false, false), [stopLocal]);
  const handOff = useCallback((switchingSource: boolean) => {
    window.dispatchEvent(new Event("erbian:music-start"));
    stopLocal(switchingSource, true);
  }, [stopLocal]);

  const applyLibrary = useCallback((next: MusicLibrary) => {
    libraryRef.current = next;
    setLibrary(next);
    if (!source.current) {
      let saved = savedPosition.current;
      if (!saved) {
        try { saved = JSON.parse(localStorage.getItem(LOCAL_PLAYBACK_KEY) || "null"); } catch {}
        savedPosition.current = saved;
      }
      const track = saved && next.tracks.find(({ id }) => id === saved?.id);
      if (track) {
        setActiveId(track.id);
        setPosition({ time: saved!.time || 0, duration: saved!.duration || 0, playing: false });
      }
    }
    if (source.current && !next.tracks.some(({ id }) => id === source.current?.id)) stop();
  }, [stop]);

  useEffect(() => {
    let alive = true;
    const reload = () => {
      void readMusic().then((data) => {
        if (!alive) return;
        applyLibrary(data);
        setReady(true);
        setError((message) => message === "读取本地歌单失败" ? "" : message);
      }, () => { if (alive) setError("读取本地歌单失败"); });
    };
    try {
      channel.current = new BroadcastChannel("echo-music-library");
      channel.current.onmessage = reload;
    } catch {}
    window.addEventListener("pageshow", reload);
    reload();
    return () => {
      alive = false;
      channel.current?.close();
      channel.current = null;
      window.removeEventListener("pageshow", reload);
      stop();
    };
  }, [applyLibrary, stop]);

  const change = useCallback(async (update: MusicChange) => {
    applyLibrary(await readMusic(update));
    setReady(true);
    channel.current?.postMessage("changed");
  }, [applyLibrary]);

  const syncPosition = useCallback((saveNow = false) => {
    const audio = audioRef.current, session = navigator.mediaSession;
    if (!audio || !source.current || audio.error || !audio.readyState) return;
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const time = Number.isFinite(audio.currentTime) ? Math.max(0, Math.min(audio.currentTime, duration)) : 0;
    const playing = !audio.paused && !audio.ended;
    savedPosition.current = { id: source.current.id, time, duration };
    if (saveNow || Date.now() - lastPositionSave.current >= 4000) {
      try { localStorage.setItem(LOCAL_PLAYBACK_KEY, JSON.stringify(savedPosition.current)); } catch {}
      lastPositionSave.current = Date.now();
    }
    if (visible.current) setPosition((previous) =>
      previous.time === time && previous.duration === duration && previous.playing === playing
        ? previous : { time, duration, playing });
    if (!session || storyHasSession.current) return;
    session.playbackState = playing ? "playing" : "paused";
    try {
      if (duration > 0) session.setPositionState?.({ duration, position: time, playbackRate: audio.playbackRate });
      else session.setPositionState?.();
    } catch {}
  }, []);

  const playCurrent = useCallback(() => {
    const audio = audioRef.current, playing = source.current;
    if (!audio || !playing) return;
    void audio.play().catch((reason: DOMException) => {
      if (source.current !== playing || !intent.current || reason.name === "AbortError") return;
      pauseBackgroundAudio();
      if (reason.name === "NotAllowedError") intent.current = false;
      setError(reason.name === "NotAllowedError" ? "点一下继续，允许设备出声" : "这首歌暂时接不上，点一下继续");
    });
  }, []);

  const recover = useCallback((force = false) => {
    const audio = audioRef.current, playing = source.current;
    if (!audio || !playing || !intent.current || audio.ended || (!force && !audio.paused && !audio.error)) return;
    if (retries.current >= 2) {
      pauseBackgroundAudio();
      setError("这首歌暂时接不上，点一下继续");
      return;
    }
    retries.current++;
    if (audio.error || force) {
      const saved = savedPosition.current;
      audio.src = playing.url;
      if (saved?.id === playing.id) audio.currentTime = saved.time;
    }
    playCurrent();
  }, [playCurrent]);

  useEffect(() => {
    const online = () => recover();
    const unwatch = watchPageVisibility((next) => {
      visible.current = next;
      syncPosition(!next);
      if (next) recover();
    });
    window.addEventListener("online", online);
    return () => {
      unwatch();
      window.removeEventListener("online", online);
    };
  }, [recover, syncPosition]);

  const play = useCallback((track: MusicTrack) => {
    const audio = audioRef.current;
    if (!audio) return;
    window.dispatchEvent(new Event("erbian:music-start"));
    storyHasSession.current = false;
    setLocalSessionSuspended(false);
    primeBackgroundAudio();
    releaseCloudAudio(true);
    intent.current = true;
    retries.current = 0;
    clearTimeout(retryTimer.current);
    setError("");
    const previous = source.current;
    if (previous?.id !== track.id) {
      const url = URL.createObjectURL(track.audio);
      source.current = { id: track.id, url };
      audio.loop = libraryRef.current.mode === "repeat";
      audio.src = url;
      if (previous) URL.revokeObjectURL(previous.url);
      setActiveId(track.id);
      const saved = savedPosition.current;
      const restored = saved?.id === track.id ? saved : null;
      audio.currentTime = restored?.time || 0;
      setPosition(restored ? { time: restored.time, duration: restored.duration, playing: false } : INITIAL_POSITION);
    } else if (audio.error) {
      audio.src = previous.url;
      audio.currentTime = savedPosition.current?.id === track.id ? savedPosition.current.time : 0;
    } else if (audio.ended) {
      audio.currentTime = 0;
    }
    // 这里必须直接由按钮调用，同一只 audio 在切歌和换页时持续复用。
    playCurrent();
  }, [playCurrent]);

  const resume = useCallback(() => {
    const track = libraryRef.current.tracks.find(({ id }) => id === (source.current?.id ?? activeId)) ?? libraryRef.current.tracks[0];
    if (track) play(track);
  }, [activeId, play]);

  const select = useCallback((id: string) => {
    const track = libraryRef.current.tracks.find((item) => item.id === id);
    if (track) play(track);
  }, [play]);

  const pause = useCallback(() => {
    intent.current = false;
    clearTimeout(retryTimer.current);
    audioRef.current?.pause();
    pauseBackgroundAudio();
    syncPosition(true);
  }, [syncPosition]);

  const pauseForStory = useCallback(() => {
    if (source.current) {
      pause();
      clearLocalSession.current?.();
      setLocalSessionSuspended(true);
    }
    storyHasSession.current = true;
    releaseCloudAudio();
  }, [pause]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (source.current && audio && !audio.paused && !audio.ended) pause();
    else resume();
  }, [pause, resume]);

  const advance = useCallback((direction: 1 | -1, ended = false) => {
    const { tracks, mode } = libraryRef.current;
    const track = adjacentMusicTrack(tracks, source.current?.id ?? null, mode, direction, ended);
    if (track) {
      if (ended) console.info("[music] local track switch", { from: source.current?.id, to: track.id,
        source: "ended", position: audioRef.current?.currentTime, duration: audioRef.current?.duration, trial: false });
      play(track);
    } else {
      intent.current = false;
      pauseBackgroundAudio();
      syncPosition(true);
    }
  }, [play, syncPosition]);

  const timeUpdate = useCallback(() => {
    syncPosition();
  }, [syncPosition]);

  const seek = useCallback((time: number) => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.duration) && Number.isFinite(time)) {
      audio.currentTime = Math.max(0, Math.min(time, audio.duration));
      syncPosition();
    }
  }, [syncPosition]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio && source.current) audio.loop = library.mode === "repeat";
  }, [library.mode]);

  useEffect(() => {
    const element = backgroundRef.current;
    if (element) return bindBackgroundAudio(element);
  }, []);

  const id = current?.id, title = current?.title, artist = current?.artist, cover = current?.cover;
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !id || localSessionSuspended || source.current?.id !== id) return;
    let active = true;
    const actions: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: resume,
      pause,
      stop,
      previoustrack: () => advance(-1),
      nexttrack: () => advance(1),
      seekto: ({ seekTime }) => { if (seekTime !== undefined) seek(seekTime); },
      seekbackward: ({ seekOffset }) => seek((audioRef.current?.currentTime ?? 0) - (seekOffset ?? 10)),
      seekforward: ({ seekOffset }) => seek((audioRef.current?.currentTime ?? 0) + (seekOffset ?? 10)),
    };
    const registrations = Object.entries(actions) as [MediaSessionAction, MediaSessionActionHandler][];
    for (const [action, handler] of registrations) {
      try { session.setActionHandler(action, handler); } catch {}
    }
    const metadata = (src: string, type: string) => {
      if (active && source.current?.id === id && typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata({ title, artist, artwork: [{ src, type }] });
    };
    metadata("/icon-192.png", "image/png");
    const artwork = cover && new FileReader();
    if (artwork) {
      artwork.onload = () => { if (typeof artwork.result === "string") metadata(artwork.result, cover.type); };
      artwork.readAsDataURL(cover);
    }
    syncPosition();
    function clearSession() {
      if (!active || !session) return;
      active = false;
      if (artwork?.readyState === FileReader.LOADING) artwork.abort();
      for (const [action] of registrations) {
        try { session.setActionHandler(action, null); } catch {}
      }
      session.metadata = null;
      session.playbackState = "none";
      try { session.setPositionState?.(); } catch {}
    }
    clearLocalSession.current = clearSession;
    return clearSession;
  }, [id, title, artist, cover, resume, pause, stop, advance, seek, syncPosition, localSessionSuspended]);

  async function importFiles(files: File[]) {
    const audio = audioRef.current;
    const tracks: MusicTrack[] = [], skipped: string[] = [];
    for (const file of files) {
      const audioType = musicFileType(file, (type) => !!audio?.canPlayType(type));
      if (!audioType || !file.size) { skipped.push(file.name); continue; }
      const tags = await readMusicTags(file, audioType.format).catch(() => undefined);
      const fallback = musicText(file.name.replace(/\.[^.]+$/, ""));
      tracks.push({
        id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join(""),
        title: tags?.title || fallback || "未命名歌曲",
        artist: tags?.artist || "",
        favorite: false,
        audio: file.slice(0, file.size, audioType.type),
        ...(tags?.cover?.size ? { cover: await downscale(tags.cover, 512) } : {}),
      });
    }
    if (tracks.length) await change({ kind: "import", tracks });
    return { added: tracks.length, skipped };
  }

  return <MusicContext.Provider value={{ ...library, ready, error, current, position, select, toggle, advance, seek, change, importFiles, pauseForStory }}>
    {/* Keep the shared media element outside and ahead of the route subtree. */}
    <audio ref={backgroundRef} preload="auto" hidden aria-hidden="true" />
    <audio ref={audioRef} preload="metadata" hidden
      onPlaying={() => {
        if (!source.current || !intent.current) return;
        clearTimeout(retryTimer.current);
        setError("");
        syncPosition();
        playBackgroundAudio();
      }}
      onPause={() => {
        if (!source.current || audioRef.current?.ended) return;
        syncPosition(true);
        pauseBackgroundAudio();
      }}
      onTimeUpdate={timeUpdate} onDurationChange={() => syncPosition()} onRateChange={() => syncPosition()} onSeeked={() => syncPosition(true)}
      onEnded={() => { if (source.current && intent.current && audioRef.current?.ended) advance(1, true); }}
      onWaiting={() => {
        if (!source.current || !intent.current) return;
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => { if ((audioRef.current?.readyState ?? 0) < 3) recover(true); }, 7000);
      }}
      onError={() => {
        if (!source.current || !intent.current || !audioRef.current?.error) return;
        pauseBackgroundAudio();
        setPosition(previous => ({ ...previous, playing: false }));
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => recover(true), 500);
      }} />
    <CloudPlayback audioRef={audioRef} stopLocal={handOff} />
    {children}
  </MusicContext.Provider>;
}
