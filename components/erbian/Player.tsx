"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { GIcon } from "@/components/glass/Wall";
import { useMusic } from "@/components/music/MusicProvider";
import { SILENCE } from "@/lib/background-audio";
import { synthesize } from "@/lib/erbian/api";
import { getAudio, putAudio } from "@/lib/erbian/db";
import type { Progress, ReadingSegment, Story, TimerSetting } from "@/lib/erbian/model";
import { zipStore } from "@/lib/zip";
import "./player.css";

type Voice = { label: string; key: string; id?: string };
type Props = {
  story: Story;
  segments: ReadingSegment[];
  voice: Voice;
  character: string;
  avatar: string;
  timer: TimerSetting;
  onTimer: (value: TimerSetting) => void;
  onClose: () => void;
  onFavorite: () => void;
  onProgress: (progress: Progress) => void;
};
type Job = { controller: AbortController; audio: Promise<Blob> };
type Position = { time: number; duration: number };

let primedAudio: HTMLAudioElement | undefined;

/** Reuse the element activated by the confirmation tap for all of this story's clips. */
export function primeErbianAudio() {
  const audio = new Audio(SILENCE);
  primedAudio = audio;
  void audio.play().then(() => {
    if (audio.src === SILENCE) audio.pause();
  }).catch(() => {});
}

export async function erbianAudioKey(voice: Pick<Voice, "id" | "key">, text: string) {
  const bytes = new TextEncoder().encode(JSON.stringify(["erbian-audio-v1", voice.key, voice.id ?? "", text]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function durationLabel(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function timerLabel(timer: TimerSetting) {
  if (timer === "off") return "计时器";
  if (timer === "end") return "读完这篇";
  return `${timer} 分钟`;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const TIMERS: TimerSetting[] = ["off", 15, 30, 45, 60, "end"];
const ACTIONS: MediaSessionAction[] = ["play", "pause", "stop", "previoustrack", "nexttrack", "seekbackward", "seekforward", "seekto"];

function TransportIcon({ kind }: { kind: "play" | "pause" | "previous" | "next" }) {
  const paths = {
    play: "M8 4.5 20 12 8 19.5Z",
    pause: "M7 4.5a2 2 0 0 1 2 2v11a2 2 0 0 1-4 0v-11a2 2 0 0 1 2-2ZM17 4.5a2 2 0 0 1 2 2v11a2 2 0 0 1-4 0v-11a2 2 0 0 1 2-2Z",
    previous: "M3 6h2v12H3Zm3 6 7-5v10Zm7 0 8-5v10Z",
    next: "M19 6h2v12h-2ZM3 7l8 5-8 5Zm8 0 7 5-7 5Z",
  };
  return <svg aria-hidden="true" width={kind === "pause" || kind === "play" ? 29 : 19} height={kind === "pause" || kind === "play" ? 29 : 19}
    viewBox="0 0 24 24" fill="currentColor"><path d={paths[kind]} /></svg>;
}

export function ErbianPlayer({ story, segments, voice, character, avatar, timer, onTimer, onClose, onFavorite, onProgress }: Props) {
  const { pauseForStory } = useMusic();
  const { id: voiceId, key: voiceKey } = voice;
  const initial = useRef({
    index: story.progress?.finished ? 0 : Math.min(Math.max(0, story.progress?.index ?? 0), Math.max(0, segments.length - 1)),
    time: story.progress?.finished ? 0 : story.progress?.time ?? 0,
  });
  const [index, setIndex] = useState(initial.current.index);
  const [position, setPosition] = useState<Position>({ time: initial.current.time, duration: 0 });
  const [actualPlaying, setActualPlaying] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const [error, setError] = useState("");
  const [needsRetry, setNeedsRetry] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [panel, setPanel] = useState<"more" | "speed" | "timer" | "save" | null>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const [fileError, setFileError] = useState("");
  const [saving, setSaving] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const url = useRef("");
  const sequence = useRef(0);
  const desired = useRef(true);
  const finished = useRef(false);
  const head = useRef(initial.current);
  const pendingSeek = useRef<number | null>(null);
  const jobs = useRef(new Map<number, Job>());
  const failures = useRef(new Map<number, unknown>());
  const prepared = useRef(new Map<number, Blob>());
  const unreadable = useRef(new Set<number>());
  const mediaOwner = useRef(false);
  const restoreAudioSession = useRef<() => void>();
  const mediaActions = useRef<Partial<Record<MediaSessionAction, MediaSessionActionHandler>>>({});
  const rate = useRef(1);
  const deadline = useRef<number>();
  const activeParagraph = useRef<HTMLParagraphElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const lastSaved = useRef("");
  const savedAt = useRef(0);
  const played = useRef(false);
  const callbacks = useRef({ onProgress });
  callbacks.current = { onProgress };

  const saveProgress = useCallback((force = false) => {
    if (!played.current) return;
    const at = Date.now();
    const progress = { ...head.current, at, finished: finished.current };
    const stamp = `${progress.index}:${Math.floor(progress.time)}:${progress.finished}`;
    if (lastSaved.current === stamp || (!force && at - savedAt.current < 3000)) return;
    lastSaved.current = stamp;
    savedAt.current = at;
    callbacks.current.onProgress(progress);
  }, []);

  const releaseMedia = useCallback(() => {
    if (!mediaOwner.current) return;
    mediaOwner.current = false;
    restoreAudioSession.current?.();
    restoreAudioSession.current = undefined;
    const session = navigator.mediaSession;
    if (!session) return;
    for (const action of ACTIONS) {
      try { session.setActionHandler(action, null); } catch {}
    }
    session.metadata = null;
    session.playbackState = "none";
    try { session.setPositionState(); } catch {}
  }, []);

  const claimMedia = useCallback(() => {
    if (mediaOwner.current) return;
    pauseForStory();
    mediaOwner.current = true;
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    const previous = audioSession?.type;
    if (audioSession && previous && previous !== "playback") {
      try {
        audioSession.type = "playback";
        restoreAudioSession.current = () => {
          if (audioSession.type === "playback") audioSession.type = previous;
        };
      } catch {}
    }
    const session = navigator.mediaSession;
    if (!session) return;
    if (typeof MediaMetadata !== "undefined") {
      session.metadata = new MediaMetadata({ title: story.title, artist: character, album: "耳边" });
    }
    session.playbackState = "paused";
    for (const action of ACTIONS) {
      try { session.setActionHandler(action, detail => mediaActions.current[action]?.(detail)); } catch {}
    }
  }, [character, pauseForStory, story.title]);

  const readSegment = useCallback((at: number) => {
    const ready = prepared.current.get(at);
    if (ready) return Promise.resolve(ready);
    if (failures.current.has(at)) return Promise.reject(failures.current.get(at));
    const pending = jobs.current.get(at);
    if (pending && !pending.controller.signal.aborted) return pending.audio;
    const controller = new AbortController();
    const spoken = segments[at].spoken;
    const task = async () => {
      const key = await erbianAudioKey({ key: voiceKey, id: voiceId }, spoken);
      controller.signal.throwIfAborted();
      let clip = unreadable.current.has(at) ? undefined : await getAudio(key);
      controller.signal.throwIfAborted();
      if (!clip) {
        clip = await synthesize(spoken, voiceId, controller.signal);
        controller.signal.throwIfAborted();
        // Keep the audio playable if the device has no storage space left.
        await putAudio(key, clip).catch(() => {});
        unreadable.current.delete(at);
      }
      controller.signal.throwIfAborted();
      prepared.current.set(at, clip);
      return clip;
    };
    const audio = task().catch(reason => {
      if (!controller.signal.aborted) failures.current.set(at, reason);
      throw reason;
    }).finally(() => {
      if (jobs.current.get(at)?.controller === controller) jobs.current.delete(at);
    });
    jobs.current.set(at, { controller, audio });
    return audio;
  }, [segments, voiceId, voiceKey]);

  const abortJobs = useCallback((keep?: number) => {
    for (const [at, job] of jobs.current) {
      if (at !== keep) {
        job.controller.abort();
        jobs.current.delete(at);
      }
    }
  }, []);

  const pause = useCallback(() => {
    desired.current = false;
    audioRef.current?.pause();
    setActualPlaying(false);
    saveProgress(true);
  }, [saveProgress]);

  const tryPlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !url.current || !desired.current) return;
    if (deadline.current && Date.now() >= deadline.current) {
      deadline.current = undefined;
      pause();
      return;
    }
    claimMedia();
    const request = sequence.current;
    void audio.play().catch((reason: unknown) => {
      if (sequence.current !== request || !desired.current) return;
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      desired.current = false;
      setActualPlaying(false);
      setError("点一下播放，允许设备出声");
    });
  }, [claimMedia, pause]);

  const loadAt = useCallback(async (at: number, time: number, play: boolean) => {
    const audio = audioRef.current;
    if (!audio || !segments[at]) return;
    const request = ++sequence.current;
    abortJobs(at);
    for (const ready of prepared.current.keys()) {
      if (Math.abs(ready - at) > 1) prepared.current.delete(ready);
    }
    audio.pause();
    audio.removeAttribute("src");
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = "";
    desired.current = play;
    finished.current = false;
    head.current = { index: at, time };
    setIndex(at);
    setPosition({ time, duration: 0 });
    setActualPlaying(false);
    setError("");
    setNeedsRetry(false);
    setPreparing(true);
    try {
      const clip = await readSegment(at);
      if (request !== sequence.current) return;
      url.current = URL.createObjectURL(clip);
      pendingSeek.current = time;
      audio.src = url.current;
      audio.playbackRate = rate.current;
      setPreparing(false);
      tryPlay();
    } catch (reason) {
      if (request !== sequence.current) return;
      setPreparing(false);
      setNeedsRetry(true);
      setError(reason instanceof Error && reason.message ? reason.message.replace(/echo 后端/gi, "语音服务") : "这一段没有准备好");
    }
  }, [abortJobs, readSegment, segments, tryPlay]);

  const cancelPreparation = useCallback(() => {
    ++sequence.current;
    desired.current = false;
    abortJobs();
    setPreparing(false);
    setNeedsRetry(!url.current);
  }, [abortJobs]);

  function resume() {
    setError("");
    desired.current = true;
    if (finished.current) void loadAt(0, 0, true);
    else if (!url.current) {
      claimMedia();
      void loadAt(head.current.index, head.current.time, true);
    } else tryPlay();
  }

  function retry() {
    const { index: at, time } = head.current;
    failures.current.delete(at);
    claimMedia();
    void loadAt(at, time, true);
  }

  function jump(delta: number) {
    const at = head.current.index + delta;
    if (at < 0 || at >= segments.length) return;
    claimMedia();
    void loadAt(at, 0, true);
  }

  function seek(time: number) {
    const audio = audioRef.current;
    if (!audio || !url.current || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.min(audio.duration, Math.max(0, time));
  }

  const skipSeconds = (offset: number) => seek((audioRef.current?.currentTime ?? 0) + offset);

  mediaActions.current = {
    play: () => { if (needsRetry) retry(); else resume(); }, pause, stop: () => { pause(); cancelPreparation(); },
    previoustrack: () => jump(-1), nexttrack: () => jump(1),
    seekbackward: event => skipSeconds(-(event.seekOffset ?? 15)),
    seekforward: event => skipSeconds(event.seekOffset ?? 15),
    seekto: event => { if (event.seekTime !== undefined) seek(event.seekTime); },
  };

  useEffect(() => {
    const playbackSequence = sequence;
    const audio = primedAudio ?? new Audio();
    primedAudio = undefined;
    audio.preload = "auto";
    audioRef.current = audio;
    claimMedia();

    const sync = () => {
      if (!url.current || !audio.readyState) return;
      if (desired.current && deadline.current && Date.now() >= deadline.current) {
        deadline.current = undefined;
        pause();
        abortJobs();
      }
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      const time = audio.currentTime;
      head.current = { index: head.current.index, time };
      setPosition({ time, duration });
      saveProgress();
      const session = navigator.mediaSession;
      if (!session || !mediaOwner.current) return;
      session.playbackState = audio.paused || audio.ended ? "paused" : "playing";
      try {
        if (duration > 0) session.setPositionState({ duration, playbackRate: audio.playbackRate, position: Math.min(time, duration) });
        else session.setPositionState();
      } catch {}
    };
    const metadata = () => {
      if (pendingSeek.current !== null && url.current) {
        const duration = Number.isFinite(audio.duration) ? audio.duration : pendingSeek.current;
        audio.currentTime = Math.min(pendingSeek.current, duration > 0 ? Math.max(0, duration - 0.05) : 0);
        pendingSeek.current = null;
      }
      sync();
    };
    const playing = () => {
      if (!url.current || !desired.current) return;
      played.current = true;
      setActualPlaying(true);
      sync();
      const next = head.current.index + 1;
      if (next < segments.length) void readSegment(next).catch(() => {});
    };
    const paused = () => { setActualPlaying(false); sync(); };
    const ended = () => {
      if (!url.current || !audio.ended || !desired.current) return;
      const next = head.current.index + 1;
      if (next < segments.length) {
        void loadAt(next, 0, true);
      } else {
        finished.current = true;
        pause();
      }
    };
    const failed = () => {
      if (!url.current || !audio.error) return;
      if (audio.error.code === MediaError.MEDIA_ERR_DECODE || audio.error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
        prepared.current.delete(head.current.index);
        unreadable.current.add(head.current.index);
      }
      pause();
      setNeedsRetry(true);
      setError("这一段音频暂时播不了");
    };
    const musicStarts = () => {
      if (!mediaOwner.current) return;
      pause();
      if (!url.current) cancelPreparation();
      else abortJobs();
      releaseMedia();
    };
    const listeners = {
      loadedmetadata: metadata, timeupdate: sync, seeked: sync, ratechange: sync,
      playing, pause: paused, ended, error: failed,
    };
    Object.entries(listeners).forEach(([name, listener]) => audio.addEventListener(name, listener));
    window.addEventListener("erbian:music-start", musicStarts);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    function flush() { saveProgress(true); }
    void loadAt(initial.current.index, initial.current.time, true);
    return () => {
      ++playbackSequence.current;
      abortJobs();
      saveProgress(true);
      Object.entries(listeners).forEach(([name, listener]) => audio.removeEventListener(name, listener));
      window.removeEventListener("erbian:music-start", musicStarts);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = "";
      releaseMedia();
    };
  }, [abortJobs, cancelPreparation, claimMedia, loadAt, pause, readSegment, releaseMedia, saveProgress, segments.length]);

  useEffect(() => {
    if (typeof timer !== "number") {
      deadline.current = undefined;
      return;
    }
    deadline.current = Date.now() + timer * 60_000;
    const id = setTimeout(() => {
      if (!deadline.current) return;
      deadline.current = undefined;
      pause();
      if (!url.current) cancelPreparation();
      else abortJobs();
    }, timer * 60_000);
    return () => clearTimeout(id);
  }, [abortJobs, cancelPreparation, pause, timer]);

  useEffect(() => {
    const current = activeParagraph.current;
    const scroller = transcript.current;
    if (!current || !scroller) return;
    const previous = current.previousElementSibling as HTMLElement | null;
    const target = Math.max(previous?.offsetTop ?? 0, current.offsetTop - scroller.clientHeight * 0.20);
    scroller.scrollTo({ top: Math.max(0, target - 24), behavior: "instant" });
  }, [index]);

  function changeSpeed(next: number) {
    rate.current = next;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
    setPanel(null);
  }

  async function showSave() {
    setFileError("");
    setFiles(null);
    setPanel("save");
    const stem = story.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().slice(0, 80) || "耳边";
    try {
      const cached: File[] = [];
      for (const [at, segment] of segments.entries()) {
        const clip = prepared.current.get(at) ?? await getAudio(await erbianAudioKey(voice, segment.spoken));
        if (clip) {
          const suffix = segments.length > 1 ? `-${String(at + 1).padStart(2, "0")}` : "";
          cached.push(new File([clip], `${stem}${suffix}.mp3`, { type: "audio/mpeg" }));
        }
      }
      setFiles(cached);
    } catch {
      setFileError("没能读取已准备的音频");
      setFiles([]);
    }
  }

  async function saveFiles() {
    if (!files?.length || saving) return;
    setSaving(true);
    try {
      if (navigator.share && navigator.canShare?.({ files })) {
        try {
          await navigator.share({ files });
          setPanel(null);
          return;
        } catch (reason) {
          if (reason instanceof DOMException && reason.name === "AbortError") return;
        }
      }
      const file = files.length === 1 ? files[0] : new File([
        zipStore(await Promise.all(files.map(async part => ({ name: part.name, bytes: new Uint8Array(await part.arrayBuffer()) })))),
      ], "耳边音频.zip", { type: "application/zip" });
      const href = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = href;
      link.download = file.name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30_000);
      setPanel(null);
    } catch {
      setFileError("没能保存音频，请再试一次");
    } finally {
      setSaving(false);
    }
  }

  return <section className="erbian-player" aria-label="播放页">
    <div className="erbian-player__page">
      <header className="erbian-player__nav">
        <button type="button" onClick={onClose} aria-label="关闭播放页"><GIcon n="chev" s={23} /></button>
        <span>第 {index + 1} 段 / 共 {segments.length} 段</span>
        <button type="button" onClick={() => setPanel("more")} aria-label="播放选项"><GIcon n="more" s={21} /></button>
      </header>
      <div className="erbian-player__title">
        <span className="erbian-player__avatar" aria-label={character}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {avatar ? <img src={avatar} alt="" /> : Array.from(character || "祂")[0]}
        </span>
        <h1>{story.title}</h1>
      </div>
      <div className="erbian-player__transcript" ref={transcript} aria-label="故事正文" tabIndex={0}>
        {segments.map((segment, at) => <p
          key={at}
          aria-current={at === index ? "true" : undefined}
          ref={at === index ? activeParagraph : undefined}
        >{segment.clean}</p>)}
      </div>
      <footer className="erbian-player__controls">
        {preparing && <div className="erbian-player__status">
          <span role="status">正在准备第 {index + 1} 段</span>
          <button type="button" onClick={cancelPreparation}>取消</button>
        </div>}
        {error && <div className="erbian-player__status">
          <span role="status">{error}</span>
          {needsRetry && <button type="button" onClick={retry}>重试本段</button>}
          {needsRetry && index < segments.length - 1 && <button type="button" onClick={() => jump(1)}>跳过</button>}
        </div>}
        <input className="erbian-player__seek" type="range" min={0} max={position.duration || 1} step={0.01}
          value={Math.min(position.time, position.duration)} aria-label="本段播放进度" disabled={!position.duration}
          style={{ "--played": `${position.duration > 0 ? position.time / position.duration * 100 : 0}%` } as CSSProperties}
          onChange={event => seek(Number(event.target.value))} />
        <div className="erbian-player__time">
          <span>{durationLabel(position.time)}</span>
          <span>−{durationLabel(Math.max(0, position.duration - position.time))}</span>
        </div>
        <div className="erbian-player__transport">
          <button type="button" disabled={index === 0} onClick={() => jump(-1)} aria-label="上一段"><TransportIcon kind="previous" /></button>
          <button type="button" disabled={!position.duration} onClick={() => skipSeconds(-15)} aria-label="后退 15 秒">−15</button>
          <button className="erbian-player__play" type="button" disabled={preparing}
            aria-label={actualPlaying ? "暂停" : "播放"} onClick={actualPlaying ? pause : needsRetry ? retry : resume}>
            <TransportIcon kind={actualPlaying ? "pause" : "play"} />
          </button>
          <button type="button" disabled={!position.duration} onClick={() => skipSeconds(15)} aria-label="快进 15 秒">+15</button>
          <button type="button" disabled={index === segments.length - 1} onClick={() => jump(1)} aria-label="下一段"><TransportIcon kind="next" /></button>
        </div>
        <div className="erbian-player__tools">
          <button type="button" onClick={() => setPanel("speed")} aria-label={`语速 ${speed} 倍`}>{speed === 1 ? "1.0" : speed}×</button>
          <button type="button" onClick={() => setPanel("timer")}><GIcon n="clock" s={15} />{timerLabel(timer)}</button>
          <button type="button" onClick={onFavorite} aria-pressed={story.favorite}>
            <GIcon n="heart" s={16} className={story.favorite ? "erbian-player__hearted" : ""} />{story.favorite ? "已收藏" : "收藏"}
          </button>
          <button type="button" onClick={() => void showSave()}><GIcon n="upload" s={15} />保存到手机</button>
        </div>
      </footer>
      {panel && <div className="erbian-player__overlay">
        <button className="erbian-player__scrim" type="button" tabIndex={-1} onClick={() => setPanel(null)} aria-label="关闭面板" />
        <div className="erbian-player__sheet" role="dialog" aria-modal="true" aria-label={{ more: "播放选项", speed: "语速", timer: "计时器", save: "保存到手机" }[panel]}
          onKeyDown={event => { if (event.key === "Escape") setPanel(null); }}>
          <header>
            <h2>{{ more: "播放选项", speed: "语速", timer: "计时器", save: "保存到手机" }[panel]}</h2>
            <button type="button" onClick={() => setPanel(null)} aria-label="关闭面板" autoFocus><GIcon n="close" s={19} /></button>
          </header>
          {panel === "more" && <>
            <p>{voice.label}</p>
            <button className="erbian-player__option" type="button" onClick={() => setPanel("speed")}>语速<GIcon n="right" s={16} /></button>
            <button className="erbian-player__option" type="button" onClick={() => setPanel("timer")}>计时器<GIcon n="right" s={16} /></button>
            <button className="erbian-player__option" type="button" onClick={() => void showSave()}>保存到手机<GIcon n="right" s={16} /></button>
          </>}
          {panel === "speed" && SPEEDS.map(value => <button type="button" className="erbian-player__option" key={value} onClick={() => changeSpeed(value)}>
            {value === 1 ? "1.0" : value}×{value === speed && <GIcon n="check" s={19} />}
          </button>)}
          {panel === "timer" && TIMERS.map(value => <button type="button" className="erbian-player__option" key={value}
            onClick={() => { onTimer(value); setPanel(null); }}>
            {value === "off" ? "关闭" : timerLabel(value)}{value === timer && <GIcon n="check" s={19} />}
          </button>)}
          {panel === "save" && <>
            {fileError ? <p role="status">{fileError}</p> : <p role="status">{files ? `已准备 ${files.length} 段 / 共 ${segments.length} 段` : "正在读取本机音频"}</p>}
            <button className="erbian-player__option" type="button" onClick={() => void saveFiles()} disabled={!files?.length || saving}>保存已准备的音频<GIcon n="upload" s={17} /></button>
          </>}
        </div>
      </div>}
    </div>
  </section>;
}
