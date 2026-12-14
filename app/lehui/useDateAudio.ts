import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { lehuiApi, type WorldDraft, type WorldSong } from "@/lib/lehui";
import { useMusic } from "@/components/music/MusicProvider";
import { releaseCloudAudio } from "@/lib/cloud-player";
import { watchPageVisibility } from "@/lib/page-visibility";

type MusicStatus = "idle" | "loading" | "song" | "ambience" | "paused";
type Meta = { title: string; artist: string; cover?: string };
type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

type Channel = "music" | "voice";
type VolumeLevels = Record<Channel, number>;
type Output = { native: HTMLAudioElement; graph?: { element: HTMLAudioElement; gain: GainNode } };
const volumeKey = "echo-lehui-volume-v1";
const defaultLevels: VolumeLevels = { music: 35, voice: 75 };
const mediaEvents = ["play", "playing", "pause", "ended", "error"];

function normalizedVolume(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value))) : fallback;
}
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

export function useDateAudio(nextTrack?: () => void) {
  const advance = useRef(nextTrack);
  advance.current = nextTrack;
  const onSpoken = useRef<() => void>();
  const [failedId, fail] = useState<string>();
  const localMusic = useMusic();
  const [levels, setLevels] = useState(defaultLevels);
  const volumes = useRef(defaultLevels);
  const [status, setStatus] = useState<MusicStatus>("idle");
  const [fallback, setFallback] = useState(false);
  const [song, setSong] = useState<WorldSong | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceConfig, setVoiceConfig] = useState({ enabled: false, hasKey: false });
  const [voiceConfigError, setVoiceConfigError] = useState(false);
  const [voiceConfigLoaded, setVoiceConfigLoaded] = useState(false);
  const [speech, setSpeech] = useState<{ id: string; playing: boolean }>();
  const context = useRef<AudioContext>();
  const outputs = useRef<Partial<Record<Channel, Output>>>({});
  const visible = useRef(true);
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
    onSpoken.current = undefined;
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

  const observeMusic = useCallback((element: HTMLAudioElement) => {
    for (const event of mediaEvents) element.addEventListener(event, syncStatus);
    element.addEventListener("ended", () => {
      if (wanted.current && music.current === element && element.src === musicUrl.current && element.ended)
        advance.current?.();
    });
  }, [syncStatus]);

  function observeVoice(element: HTMLAudioElement) {
    const finish = () => {
      if (voice.current === element && voiceUrl.current && element.src === voiceUrl.current &&
          (element.ended || element.error || element.paused)) {
        const next = element.ended && onSpoken.current;
        if (element.error) fail(speechRequest.current?.id);
        stopVoice();
        if (next) next();
      }
    };
    for (const event of ["ended", "error", "pause"]) element.addEventListener(event, finish);
  }

  function writeVolume(channel: Channel, value: number) {
    const output = outputs.current[channel];
    if (!output) return;
    output.native.volume = value / 100;
    if (output.graph) output.graph.gain.gain.value = value / 100;
  }

  function setVolume(channel: Channel, value: number) {
    const level = normalizedVolume(value, volumes.current[channel]);
    const next = { ...volumes.current, [channel]: level };
    volumes.current = next;
    writeVolume(channel, level);
    setLevels(next);
    try { localStorage.setItem(volumeKey, JSON.stringify(next)); } catch {}
  }

  const playMusic = useCallback((element: HTMLAudioElement, previous?: HTMLAudioElement) => {
    const url = musicUrl.current;
    wanted.current = true;
    element.play().then(() => {
      if (url !== musicUrl.current || element !== music.current || !wanted.current) return;
      previous?.pause();
      setBlocked(false);
    }, (error: unknown) => {
      if (url !== musicUrl.current || element !== music.current || !wanted.current) return;
      if (previous) {
        music.current = previous;
        if (previous.paused) {
          void previous.play().then(() => setBlocked(false), () => { syncStatus(); setBlocked(true); });
        } else setBlocked(false);
        syncStatus();
        return;
      }
      if ((error as Error)?.name === "NotAllowedError") setBlocked(true);
      syncStatus();
    });
  }, [syncStatus]);

  // WebKit can suspend AudioContext at lock screen. Keep a preloaded native element
  // for the same track and hand off at its current time before the page goes away.
  const routeMusic = useCallback(() => {
    const output = outputs.current.music;
    const from = music.current;
    if (!output || !from || !musicUrl.current) return;
    const next = (visible.current && context.current?.state === "running" && output.graph?.element) || output.native;
    if (from !== next) {
      if (next.paused) next.currentTime = from.currentTime;
      music.current = next;
      if (wanted.current) playMusic(next, from);
      else from.pause();
    } else if (wanted.current && from.paused) playMusic(from);
    syncStatus();
  }, [playMusic, syncStatus]);

  const stopMusic = useCallback(() => {
    musicRequest.current?.abort();
    const url = musicUrl.current;
    musicUrl.current = undefined;
    const output = outputs.current.music;
    for (const element of [output?.native, output?.graph?.element]) {
      if (!element || !url) continue;
      element.pause();
      element.removeAttribute("src");
      element.load();
    }
    music.current = undefined;
    if (url) URL.revokeObjectURL(url);
    releaseSession();
    wanted.current = false;
    setBlocked(false);
    setStatus("idle");
  }, [releaseSession]);
  const stop = stopVoice;
  function mix(channel:Channel,amount:number,duration:number){
    const value=Math.max(0,Math.min(1,amount/100));
    const output=outputs.current[channel],graph=context.current;
    if(!output)return;
    output.native.volume=value;
    volumes.current={...volumes.current,[channel]:value*100};
    if(output.graph&&graph){
      const level=output.graph.gain.gain;
      level.cancelScheduledValues(graph.currentTime);
      level.setValueAtTime(level.value,graph.currentTime);
      level.linearRampToValueAtTime(value,graph.currentTime+duration);
    }
  }

  useEffect(() => {
    let live = true;
    api.getVoice().then(voice => { if (live) { setVoiceConfigLoaded(true); setVoiceConfigError(false); setVoiceConfig({ enabled: voice.enabled, hasKey: voice.hasKey }); setVoiceReady(!!(voice.enabled && voice.hasKey)); } }).catch(() => { if (live) { setVoiceConfigLoaded(true); setVoiceConfigError(true); } });
    try {
      const saved = JSON.parse(localStorage.getItem(volumeKey) ?? "null");
      const levels = {
        music: normalizedVolume(saved?.music, defaultLevels.music),
        voice: normalizedVolume(saved?.voice, defaultLevels.voice),
      };
      volumes.current = levels;
      setLevels(levels);
    } catch {}
    return () => {
      live = false;
      stopMusic();
      stopVoice();
      const graph = context.current;
      if (graph) {
        graph.removeEventListener("statechange", routeMusic);
        void graph.close().catch(() => {});
      }
      context.current = undefined;
      outputs.current = {};
    };
  }, [routeMusic, stopMusic, stopVoice]);

  useEffect(() => watchPageVisibility(isVisible => {
    visible.current = isVisible;
    routeMusic();
    const graph = context.current;
    if (isVisible && graph && graph.state !== "running") void graph.resume().catch(() => {});
  }), [routeMusic]);

  /** 在用户手势内启动 AudioContext，并预先解锁备用的原生播放器。 */
  function unlock() {
    preferPlayback();
    if (!context.current && typeof AudioContext !== "undefined") {
      try {
        context.current = new AudioContext();
        context.current.addEventListener("statechange", routeMusic);
      } catch {}
    }
    const graph = context.current;
    if (graph && graph.state !== "running") void graph.resume().catch(() => {});
    for (const channel of ["music", "voice"] as const) {
      let output = outputs.current[channel];
      if (!output) {
        const observe = channel === "music" ? observeMusic : observeVoice;
        const native = newElement();
        observe(native);
        output = { native };
        outputs.current[channel] = output;
        if (graph) {
          const element = newElement();
          element.crossOrigin = "anonymous";
          let gain: GainNode | undefined;
          try {
            gain = graph.createGain();
            gain.connect(graph.destination);
            graph.createMediaElementSource(element).connect(gain);
            output.graph = { element, gain };
            observe(element);
          } catch { gain?.disconnect(); }
        }
        writeVolume(channel, volumes.current[channel]);
      }
      for (const element of [output.native, output.graph?.element]) {
        if (!element || element.getAttribute("src")) continue;
        element.src = silence;
        void element.play().catch(() => {});
      }
    }
  }

  function resumeMusic() {
    const element = music.current;
    if (!element || !musicUrl.current) return;
    preferPlayback();
    playMusic(element);
  }

  function pauseMusic() {
    wanted.current = false;
    const output = outputs.current.music;
    output?.native.pause();
    output?.graph?.element.pause();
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
    const output = outputs.current.music;
    if (!output) return;
    if (musicUrl.current) URL.revokeObjectURL(musicUrl.current);
    // The existing track endpoint downloads NetEase audio server-side. Only a readable
    // Blob from that proxy or from the local ambience generator enters the audio graph.
    const url = URL.createObjectURL(blob);
    musicUrl.current = url;
    meta.current = info;
    for (const element of [output.native, output.graph?.element]) {
      if (!element) continue;
      element.loop = !advance.current;
      element.src = url;
    }
    const adjusted = visible.current && context.current?.state === "running" && output.graph?.element;
    music.current = adjusted || output.native;
    claimSession();
    playMusic(music.current, adjusted ? output.native : undefined);
  }

  async function start(world: WorldDraft, train: boolean, builtin?:(signal:AbortSignal)=>Promise<Blob>) {
    stopMusic();
    if (!builtin) stopVoice();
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
      if (request.signal.aborted) return "stopped";
      setSong(track);
      if (track) {
        const blob = await lehuiApi.track(track.id, request.signal);
        if (request.signal.aborted) return;
        currentMode.current = "song";
        assign(blob, { title: track.name, artist: track.artists || world.name, cover: track.cover });
        return;
      }
    } catch {
      if (request.signal.aborted) return "stopped";
    }
    setFallback(!!track || train);
    currentMode.current = "ambience";
    try {
      const blob = builtin?await builtin(request.signal).catch(makeAmbience):await (ambience.current ||= makeAmbience());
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

  async function say(id: string, text: string, next?: () => void): Promise<"played" | "stopped" | "unavailable" | "failed" | "blocked"> {
    const line = text.trim();
    if (!voiceReady || !line) return "unavailable";
    fail(undefined);
    const alreadyActive = speechRequest.current?.id === id;
    stopVoice();
    if (alreadyActive) return "stopped";
    unlock();
    const output = outputs.current.voice;
    if (!output) return "unavailable";
    const request = new AbortController();
    onSpoken.current = next;
    speechRequest.current = { id, request };
    setSpeech({ id, playing: false });
    try {
      const cache = speechCache.current;
      const cached = cache.get(line);
      const blob = cached ?? await api.speak(line, request.signal);
      if (request.signal.aborted) return "stopped";
      cache.delete(line);
      cache.set(line, blob);
      if (cache.size > 30) cache.delete(cache.keys().next().value!);
      const adjusted = visible.current && context.current?.state === "running" && output.graph?.element;
      const element = adjusted || output.native;
      const url = URL.createObjectURL(blob);
      voiceUrl.current = url;
      voice.current = element;
      element.src = url;
      try {
        await element.play();
      } catch (error) {
        if (!adjusted || request.signal.aborted) throw error;
        adjusted.removeAttribute("src");
        adjusted.load();
        voice.current = output.native;
        output.native.src = url;
        try { await output.native.play(); } catch {
          if (request.signal.aborted) return "stopped";
          fail(id);
          stopVoice();
          return "blocked";
        }
      }
      if (!request.signal.aborted) setSpeech({ id, playing: true });
      return "played";
    } catch (error) {
      if (request.signal.aborted) return "stopped";
      fail(id);
      stopVoice();
      return (error as { name?: string })?.name === "NotAllowedError" ? "blocked" : "failed";
    }
  }

  return {
    musicVolume: levels.music, setMusicVolume: (value: number) => setVolume("music", value),
    voiceVolume: levels.voice, setVoiceVolume: (value: number) => setVolume("voice", value),
    voiceReady, voiceConfig, voiceConfigError, voiceConfigLoaded, status, fallback, song, blocked, start, stop, stopVoice, stopMusic, resumeMusic, pauseMusic, mix, toggle, unlock, say, speech, failedId,
  };
}

export type DateAudio = ReturnType<typeof useDateAudio>;
