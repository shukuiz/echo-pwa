import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { lehuiApi, type WorldDraft, type WorldSong } from "@/lib/lehui";
import { useMusic } from "@/components/music/MusicProvider";
import { releaseCloudAudio } from "@/lib/cloud-player";
import { watchPageVisibility } from "@/lib/page-visibility";

type MusicStatus = "idle" | "loading" | "song" | "ambience" | "paused";
type Meta = { title: string; artist: string; cover?: string };
type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

// 乐会和「一起听」一样用 <audio> 元素出声：iOS 切后台、锁屏时网页内置的发声方式（WebAudio）会被挂起，
// <audio> 元素可以继续播放，锁屏界面也能显示歌名、暂停和继续。
const silence = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
const sessionActions = ["play", "pause", "stop", "previoustrack", "nexttrack", "seekto", "seekbackward", "seekforward"] as const;

function stereoWav(left: Float32Array, right: Float32Array, rate: number) {
  const frames = left.length, view = new DataView(new ArrayBuffer(44 + frames * 4));
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + frames * 4, true); text(8, "WAVE"); text(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, frames * 4, true);
  for (let i = 0, offset = 44; i < frames; i++, offset += 4) {
    view.setInt16(offset, Math.max(-1, Math.min(1, left[i])) * 0x7fff, true);
    view.setInt16(offset + 2, Math.max(-1, Math.min(1, right[i])) * 0x7fff, true);
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

async function makeAmbience() {
  const rate = 16000, duration = 24;
  const left = new Float32Array(rate * duration), right = new Float32Array(rate * duration);
  const chords = [[130.81, 164.81, 196, 246.94], [110, 130.81, 164.81, 196], [87.31, 130.81, 164.81, 220], [98, 146.83, 196, 246.94]];
  const tau = Math.PI * 2;
  for (let i = 0; i < left.length; i++) {
    const time = i / rate, chord = Math.floor(time / 6), local = time % 6;
    const blend = .5 - .5 * Math.cos(Math.PI * Math.max(0, (local - 4.6) / 1.4));
    let pad = 0, shimmer = 0;
    for (let note = 0; note < 4; note++) {
      const f = Math.round(chords[chord][note] * duration) / duration;
      const next = Math.round(chords[(chord + 1) % 4][note] * duration) / duration;
      const drift = .26 * Math.sin(tau * time / 12 + note);
      pad += ((1 - blend) * Math.sin(tau * f * time + drift) + blend * Math.sin(tau * next * time + drift)) * (note === 0 ? .069 : .039);
      shimmer += ((1 - blend) * Math.sin(tau * f * 2 * time) + blend * Math.sin(tau * next * 2 * time)) * .007;
    }
    left[i] = pad + shimmer * .8;
    right[i] = pad - shimmer * .55;
    if (i % 12000 === 11999) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return stereoWav(left, right, rate);
}

/** iOS 17+：把声音设成「播放」类型，静音键打开时也能听到。 */
function preferPlayback() {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (!session || session.type === "playback") return;
  try { session.type = "playback"; } catch {}
}

function newElement() {
  const element = new Audio();
  element.preload = "auto";
  element.setAttribute("playsinline", "");
  return element;
}

export function useDateAudio() {
  const localMusic = useMusic();
  const [musicVolume, setMusicVolume] = useState(35);
  const [voiceVolume, setVoiceVolume] = useState(75);
  const [status, setStatus] = useState<MusicStatus>("idle");
  const [fallback, setFallback] = useState(false);
  const [song, setSong] = useState<WorldSong | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);
  const [speech, setSpeech] = useState<{ id: string; playing: boolean }>();
  // iPhone 的网页不能单独调 <audio> 的音量，只能用侧边音量键。
  const [volumeLocked, setVolumeLocked] = useState(false);
  const music = useRef<HTMLAudioElement>();
  const voice = useRef<HTMLAudioElement>();
  const musicUrl = useRef<string>();
  const voiceUrl = useRef<string>();
  const ambience = useRef<Promise<Blob>>();
  const meta = useRef<Meta>();
  const ownsSession = useRef(false);
  const musicRequest = useRef<AbortController>();
  const speechRequest = useRef<{ id: string; request: AbortController }>();
  const speechCache = useRef(new Map<string, Blob>());
  const currentMode = useRef<"song" | "ambience">("ambience");
  const volumes = useRef({ music: .35, voice: .75 });
  // 她想不想听：系统在后台把歌停了（来电、别的 App 抢声音），回到前台就接着放；她自己按的暂停不算。
  const wanted = useRef(false);
  // 浏览器拦下了自动播放：提示她点一下播放键。
  const [blocked, setBlocked] = useState(false);

  const syncStatus = useCallback(() => {
    const element = music.current;
    if (!element || !musicUrl.current || element.src !== musicUrl.current) return;
    const playing = !element.paused && !element.ended;
    setStatus(playing ? currentMode.current : "paused");
    if (navigator.mediaSession && ownsSession.current) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, []);

  const musicElement = useCallback(() => {
    if (!music.current) {
      const element = newElement();
      for (const event of ["play", "playing", "pause", "ended", "error"]) element.addEventListener(event, syncStatus);
      music.current = element;
    }
    return music.current;
  }, [syncStatus]);

  const releaseSession = useCallback(() => {
    const session = navigator.mediaSession;
    if (!session || !ownsSession.current) return;
    ownsSession.current = false;
    for (const action of sessionActions) {
      try { session.setActionHandler(action, null); } catch {}
    }
    session.metadata = null;
    session.playbackState = "none";
  }, []);

  const stopVoice = useCallback(() => {
    speechRequest.current?.request.abort();
    speechRequest.current = undefined;
    setSpeech(undefined);
    const element = voice.current, url = voiceUrl.current;
    voiceUrl.current = undefined;
    if (element && element.src === url) {
      element.pause();
      element.removeAttribute("src");
      element.load();
    }
    if (url) URL.revokeObjectURL(url);
  }, []);

  const voiceElement = useCallback(() => {
    if (!voice.current) {
      const element = newElement();
      const finish = () => {
        if (voiceUrl.current && element.src === voiceUrl.current && (element.ended || element.error)) stopVoice();
      };
      element.addEventListener("ended", finish);
      element.addEventListener("error", finish);
      voice.current = element;
    }
    return voice.current;
  }, [stopVoice]);

  const stop = useCallback(() => {
    musicRequest.current?.abort();
    stopVoice();
    const element = music.current, url = musicUrl.current;
    musicUrl.current = undefined;
    if (element && url) {
      element.pause();
      element.removeAttribute("src");
      element.load();
    }
    if (url) URL.revokeObjectURL(url);
    releaseSession();
    wanted.current = false;
    setBlocked(false);
    setStatus("idle");
  }, [releaseSession, stopVoice]);

  useEffect(() => {
    let live = true;
    api.getVoice().then(voice => { if (live) setVoiceReady(!!(voice.enabled && voice.hasKey)); }).catch(() => {});
    const probe = new Audio();
    probe.volume = .5;
    setVolumeLocked(probe.volume !== .5);
    return () => { live = false; stop(); };
  }, [stop]);

  // 回到前台时按真实播放状态刷新按钮；切后台本身不做任何暂停。
  // 如果是系统在后台把歌停了，而她并没有按暂停，就重新放起来。
  useEffect(() => watchPageVisibility(visible => {
    if (!visible) return;
    const element = music.current;
    if (wanted.current && element && musicUrl.current && element.src === musicUrl.current && element.paused) {
      element.play().catch(syncStatus);
    }
    syncStatus();
  }), [syncStatus]);

  useEffect(() => {
    volumes.current.music = musicVolume / 100;
    if (music.current) music.current.volume = musicVolume / 100;
  }, [musicVolume]);

  useEffect(() => {
    volumes.current.voice = voiceVolume / 100;
    if (voice.current) voice.current.volume = voiceVolume / 100;
  }, [voiceVolume]);

  /** 必须在点按里调用：先让两只 <audio> 在手势中出过一次声，之后异步换歌、念台词才不会被拦。 */
  function unlock() {
    preferPlayback();
    for (const element of [musicElement(), voiceElement()]) {
      if (element.getAttribute("src")) continue;
      element.src = silence;
      void element.play().catch(() => {});
    }
  }

  function playMusic(element: HTMLAudioElement) {
    wanted.current = true;
    element.play().then(() => setBlocked(false), (error: unknown) => {
      if ((error as Error)?.name === "NotAllowedError") setBlocked(true);
      syncStatus();
    });
  }

  function resumeMusic() {
    const element = music.current;
    if (!element || !musicUrl.current) return;
    preferPlayback();
    playMusic(element);
  }

  function pauseMusic() {
    wanted.current = false;
    music.current?.pause();
  }

  function claimSession() {
    const session = navigator.mediaSession, info = meta.current;
    if (!session || !info) return;
    ownsSession.current = true;
    if (typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata({
      title: info.title, artist: info.artist, album: "乐会",
      artwork: info.cover ? [{ src: info.cover }] : [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
    });
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler | null>> = {
      play: resumeMusic, pause: pauseMusic,
      stop: null, previoustrack: null, nexttrack: null, seekto: null, seekbackward: null, seekforward: null,
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { session.setActionHandler(action as MediaSessionAction, handler ?? null); } catch {}
    }
  }

  function assign(blob: Blob, info: Meta) {
    const element = musicElement();
    if (musicUrl.current) URL.revokeObjectURL(musicUrl.current);
    const url = URL.createObjectURL(blob);
    musicUrl.current = url;
    meta.current = info;
    element.loop = true;
    element.volume = volumes.current.music;
    element.src = url;
    claimSession();
    playMusic(element);
  }

  async function start(world: WorldDraft, train: boolean) {
    stop();
    releaseCloudAudio();
    if (localMusic.position.playing) localMusic.toggle();
    setSong(world.song);
    setFallback(false);
    unlock();
    const request = new AbortController();
    musicRequest.current = request;
    setStatus("loading");
    let track = world.song;
    try {
      if (!track && train) track = await lehuiApi.trainSong(request.signal);
      if (request.signal.aborted) return;
      setSong(track);
      if (track) {
        const blob = await lehuiApi.track(track.id, request.signal);
        if (request.signal.aborted) return;
        currentMode.current = "song";
        assign(blob, { title: track.name, artist: track.artists || world.name, cover: track.cover });
        return;
      }
    } catch {
      if (request.signal.aborted) return;
    }
    setFallback(!!track || train);
    currentMode.current = "ambience";
    try {
      ambience.current ||= makeAmbience();
      const blob = await ambience.current;
      if (!request.signal.aborted) assign(blob, { title: world.name, artist: "乐会 · 内置氛围音乐" });
    } catch {
      if (!request.signal.aborted) setStatus("paused");
    }
  }

  function toggle(world: WorldDraft, train: boolean) {
    unlock();
    const element = music.current;
    if (status === "loading") {
      musicRequest.current?.abort();
      wanted.current = false;
      setStatus("paused");
    } else if (element && musicUrl.current) {
      if (element.paused || element.ended) resumeMusic();
      else pauseMusic();
    } else {
      void start(world, train);
    }
  }

  async function say(id: string, text: string) {
    const line = text.trim();
    if (!voiceReady || !line) return;
    const alreadyActive = speechRequest.current?.id === id;
    stopVoice();
    if (alreadyActive) return;
    unlock();
    const request = new AbortController();
    speechRequest.current = { id, request };
    setSpeech({ id, playing: false });
    try {
      const cache = speechCache.current;
      const cached = cache.get(line);
      const blob = cached ?? await api.speak(line, request.signal);
      if (request.signal.aborted) return;
      cache.delete(line);
      cache.set(line, blob);
      if (cache.size > 30) cache.delete(cache.keys().next().value!);
      const element = voiceElement(), url = URL.createObjectURL(blob);
      voiceUrl.current = url;
      element.loop = false;
      element.volume = volumes.current.voice;
      element.src = url;
      await element.play();
      if (!request.signal.aborted) setSpeech({ id, playing: true });
    } catch {
      if (!request.signal.aborted) stopVoice();
    }
  }

  return { musicVolume, setMusicVolume, voiceVolume, setVoiceVolume, voiceReady, volumeLocked,
    status, fallback, song, blocked, start, stop, stopVoice, toggle, unlock, say, speech };
}

export type DateAudio = ReturnType<typeof useDateAudio>;
