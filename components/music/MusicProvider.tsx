"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { bindCloudAudio, releaseCloudAudio, receiveSong } from "@/lib/cloud-player";
import { useStore } from "@/lib/store";
import { watchPageVisibility } from "@/lib/page-visibility";
import { downscale } from "@/lib/idb";
import { adjacentMusicTrack, EMPTY_MUSIC, musicText, type MusicLibrary, type MusicTrack } from "@/lib/music-data";
import { readMusic, type MusicChange } from "@/lib/music-db";
import { musicFileType, readMusicTags } from "@/lib/music-tags";

const INITIAL_POSITION = { time: 0, duration: 0, playing: false };

type Player = MusicLibrary & {
  ready: boolean;
  error: string;
  current: MusicTrack | undefined;
  position: typeof INITIAL_POSITION;
  select: (id: string) => void;
  toggle: () => void;
  advance: (direction: 1 | -1) => void;
  seek: (time: number) => void;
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
    if (audioRef.current) return bindCloudAudio(audioRef.current, stopLocal);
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
  const visible = useRef(false);
  const source = useRef<{ id: string; url: string }>();
  const clearLocalSession = useRef<() => void>();
  const libraryRef = useRef(EMPTY_MUSIC);
  const channel = useRef<BroadcastChannel | null>(null);
  const [library, setLibrary] = useState(EMPTY_MUSIC);
  const [ready, setReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [position, setPosition] = useState(INITIAL_POSITION);
  const [error, setError] = useState("");
  const current = library.tracks.find((track) => track.id === activeId);

  const stopLocal = useCallback((switchingSource: boolean, keepSource: boolean) => {
    const audio = audioRef.current, previous = source.current;
    source.current = undefined;
    if (previous) {
      clearLocalSession.current?.();
      if (!switchingSource) audio?.pause();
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
  const handOff = useCallback((switchingSource: boolean) => stopLocal(switchingSource, true), [stopLocal]);

  const applyLibrary = useCallback((next: MusicLibrary) => {
    libraryRef.current = next;
    setLibrary(next);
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

  const syncPosition = useCallback(() => {
    const audio = audioRef.current, session = navigator.mediaSession;
    if (!audio || !source.current) return;
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const time = Number.isFinite(audio.currentTime) ? Math.max(0, Math.min(audio.currentTime, duration)) : 0;
    const playing = !audio.paused && !audio.ended;
    if (visible.current) setPosition((previous) =>
      previous.time === time && previous.duration === duration && previous.playing === playing
        ? previous : { time, duration, playing });
    if (!session) return;
    session.playbackState = playing ? "playing" : "paused";
    try {
      if (duration > 0) session.setPositionState?.({ duration, position: time, playbackRate: audio.playbackRate });
      else session.setPositionState?.();
    } catch {}
  }, []);

  useEffect(() => watchPageVisibility((next) => {
    visible.current = next;
    if (next) syncPosition();
  }), [syncPosition]);

  const play = useCallback((track: MusicTrack) => {
    const audio = audioRef.current;
    if (!audio) return;
    releaseCloudAudio(true);
    setError("");
    const previous = source.current;
    if (previous?.id !== track.id) {
      const url = URL.createObjectURL(track.audio);
      source.current = { id: track.id, url };
      audio.loop = libraryRef.current.mode === "repeat";
      audio.src = url;
      if (previous) URL.revokeObjectURL(previous.url);
      setActiveId(track.id);
      setPosition(INITIAL_POSITION);
    } else if (audio.ended) {
      audio.currentTime = 0;
    }
    const playing = source.current;
    // 这里必须直接由按钮调用，同一只 audio 在切歌和换页时持续复用。
    void audio.play().catch((reason: DOMException) => {
      if (source.current !== playing || reason.name === "AbortError") return;
      setError(reason.name === "NotAllowedError" ? "请再点一次播放，允许这台设备出声" : "这首歌在这台设备上无法播放");
    });
  }, []);

  const resume = useCallback(() => {
    const track = libraryRef.current.tracks.find(({ id }) => id === source.current?.id) ?? libraryRef.current.tracks[0];
    if (track) play(track);
  }, [play]);

  const select = useCallback((id: string) => {
    const track = libraryRef.current.tracks.find((item) => item.id === id);
    if (track) play(track);
  }, [play]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (source.current && audio && !audio.paused && !audio.ended) audio.pause();
    else resume();
  }, [resume]);

  const advance = useCallback((direction: 1 | -1, ended = false) => {
    const { tracks, mode } = libraryRef.current;
    const track = adjacentMusicTrack(tracks, source.current?.id ?? null, mode, direction, ended);
    if (track) play(track);
    else syncPosition();
  }, [play, syncPosition]);

  const timeUpdate = useCallback(() => {
    const audio = audioRef.current, id = source.current?.id;
    const { tracks, mode } = libraryRef.current;
    if (audio && id && mode !== "repeat" && !audio.paused && !audio.ended && !audio.seeking && !audio.error) {
      const remaining = audio.duration - audio.currentTime;
      if (audio.currentTime > 0 && remaining >= 0 && remaining < 0.5) {
        const next = adjacentMusicTrack(tracks, id, mode, 1, true);
        if (next && next.id !== id) {
          play(next);
          return;
        }
      }
    }
    if (visible.current) syncPosition();
  }, [play, syncPosition]);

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

  const id = current?.id, title = current?.title, artist = current?.artist, cover = current?.cover;
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !id || source.current?.id !== id) return;
    let active = true;
    const actions: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: resume,
      pause: () => audioRef.current?.pause(),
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
  }, [id, title, artist, cover, resume, stop, advance, seek, syncPosition]);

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

  return <MusicContext.Provider value={{ ...library, ready, error, current, position, select, toggle, advance, seek, change, importFiles }}>
    {/* Keep the shared media element outside and ahead of the route subtree. */}
    <audio ref={audioRef} preload="metadata" hidden
      onPlay={syncPosition} onPause={syncPosition} onTimeUpdate={timeUpdate}
      onDurationChange={syncPosition} onRateChange={syncPosition} onSeeked={syncPosition}
      onEnded={() => { if (source.current && audioRef.current?.ended) advance(1, true); }}
      onError={() => { if (source.current) { setError("这首歌在这台设备上无法播放"); syncPosition(); } }} />
    <CloudPlayback audioRef={audioRef} stopLocal={handOff} />
    {children}
  </MusicContext.Provider>;
}
