import { SILENCE } from "./background-audio";

const musicLevel = 0.2;
let music: HTMLAudioElement | undefined;
let fallbackSource: (() => string | undefined) | undefined;
let context: AudioContext | undefined;
let graph: { audio: HTMLAudioElement; gain: GainNode } | undefined;
let ducking = false;
let restore: (() => void) | undefined;

export function bindVoiceMix(audio: HTMLAudioElement, fallback: () => string | undefined) {
  music = audio;
  fallbackSource = fallback;
  return () => {
    restore?.();
    music = undefined;
    fallbackSource = undefined;
  };
}

function needsGraph() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function primeVoiceMix() {
  if (!needsGraph()) return;
  const Context = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return;
  try {
    context ??= new Context();
    if (!graph) {
      const audio = new Audio();
      audio.crossOrigin = "anonymous";
      audio.setAttribute("playsinline", "");
      const gain = context.createGain();
      gain.gain.value = 0;
      context.createMediaElementSource(audio).connect(gain);
      gain.connect(context.destination);
      graph = { audio, gain };
      // 在点击语音条时解锁副本，缓存读取或语音生成结束后还能启动它。
      audio.src = SILENCE;
      void audio.play().catch(() => {});
    }
    if (context.state !== "running") void context.resume().catch(() => {});
  } catch {}
}

export function duckMusicForVoice() {
  const native = music;
  if (!native) return () => {};
  const initialVolume = native.volume;
  if (!needsGraph()) {
    native.volume = initialVolume * musicLevel;
    return () => { native.volume = initialVolume; };
  }
  const output = graph, ctx = context;
  if (!output || !ctx || ducking) return () => {};
  ducking = true;
  const { audio, gain } = output;
  let source = "", requested = "", usingGraph = false, originalMute = false;

  // 原生元素一直提供进度和锁屏播放。只有副本已在发声时才静音原生输出。
  function returnToNative() {
    gain.gain.value = 0;
    if (usingGraph) native!.muted = originalMute;
    usingGraph = false;
  }
  function stopCopy() {
    returnToNative();
    if (!requested) return;
    requested = "";
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  function playCopy(url: string) {
    const clock = native!, audioContext = ctx!;
    requested = url;
    audio.src = url;
    audio.onloadedmetadata = () => {
      if (requested === url && clock.src === source && clock.currentTime > 0) audio.currentTime = clock.currentTime;
    };
    void audio.play().catch(() => tryFallback(url));
    function tryFallback(failed: string) {
      if (!ducking || requested !== failed || clock.src !== source) return;
      const fallback = fallbackSource?.();
      if (fallback && failed === source) playCopy(fallback);
      else stopCopy();
    }
    audio.onerror = () => tryFallback(url);
    audio.onplaying = () => {
      if (!ducking || requested !== url || clock.src !== source || clock.paused || audio.paused || audio.seeking ||
          audio.currentSrc !== audio.src || document.hidden || audioContext.state !== "running") return;
      if (Math.abs(audio.currentTime - clock.currentTime) > 0.15) {
        audio.currentTime = clock.currentTime;
        return;
      }
      if (!usingGraph) originalMute = clock.muted;
      clock.muted = true;
      usingGraph = true;
      gain.gain.value = originalMute ? 0 : initialVolume * musicLevel;
    };
    audio.onseeked = audio.onplaying;
  }
  function sync() {
    if (document.hidden || ctx!.state !== "running" || native!.paused || native!.ended) {
      stopCopy();
      source = "";
      return;
    }
    if (native!.src !== source && native!.src) {
      stopCopy();
      source = native!.src;
      playCopy(source);
    } else if (requested && audio.readyState && Math.abs(audio.currentTime - native!.currentTime) > 0.25) {
      returnToNative();
      audio.currentTime = native!.currentTime;
    }
    if (requested) audio.playbackRate = native!.playbackRate;
  }
  audio.onwaiting = audio.onended = returnToNative;
  const events = ["playing", "pause", "seeked", "emptied", "ratechange", "timeupdate"];
  for (const event of events) native.addEventListener(event, sync);
  document.addEventListener("visibilitychange", sync);
  ctx.addEventListener("statechange", sync);
  sync();
  restore = () => {
    ducking = false;
    restore = undefined;
    for (const event of events) native.removeEventListener(event, sync);
    document.removeEventListener("visibilitychange", sync);
    ctx.removeEventListener("statechange", sync);
    audio.onloadedmetadata = audio.onplaying = audio.onseeked = audio.onerror = audio.onwaiting = audio.onended = null;
    stopCopy();
  };
  return restore;
}
