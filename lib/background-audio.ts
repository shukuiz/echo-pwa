const STORAGE_KEY = "echo-background-continuous-v1";
export const SILENCE = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";

let companion: HTMLAudioElement | null = null;
let enabled = true;
let musicPlaying = false;
let stopTimer: ReturnType<typeof setTimeout> | undefined;
let sessionForMusic = false;
const audioSession = () => (navigator as Navigator & { audioSession?: { type: string } }).audioSession;

export function bindBackgroundAudio(element: HTMLAudioElement) {
  companion = element;
  try { enabled = localStorage.getItem(STORAGE_KEY) !== "0"; } catch {}
  element.src = SILENCE;
  element.loop = true;
  return () => {
    pauseBackgroundAudio();
    companion = null;
  };
}

export function setBackgroundContinuous(enabledNow: boolean) {
  enabled = enabledNow;
  try { localStorage.setItem(STORAGE_KEY, enabledNow ? "1" : "0"); } catch {}
  syncCompanion();
  window.dispatchEvent(new Event("echo-background-audio-setting"));
}

export function playBackgroundAudio() {
  musicPlaying = true;
  const session = audioSession();
  if (session?.type === "auto") {
    try { session.type = "playback"; sessionForMusic = true; } catch {}
  }
  syncCompanion();
}

export function primeBackgroundAudio() {
  const element = companion;
  if (!enabled || musicPlaying || !element || !navigator.userActivation?.isActive) return;
  void element.play().then(() => { if (!musicPlaying) element.pause(); }).catch(() => {});
}

export function pauseBackgroundAudio() {
  musicPlaying = false;
  syncCompanion();
  const session = audioSession();
  if (sessionForMusic && session?.type === "playback") {
    try { session.type = "auto"; } catch {}
    sessionForMusic = false;
  }
}

export function beginRecordingAudioSession() {
  const session = audioSession();
  const previous = session?.type;
  if (!session || !previous) return () => {};
  try { session.type = "play-and-record"; } catch {}
  return () => {
    if (session.type === "play-and-record") {
      try { session.type = sessionForMusic && !musicPlaying ? "auto" : previous; } catch {}
      if (!musicPlaying) sessionForMusic = false;
    }
  };
}

export function bridgeBackgroundAudio() {
  clearTimeout(stopTimer);
  stopTimer = setTimeout(pauseBackgroundAudio, 12_000);
}

function syncCompanion() {
  clearTimeout(stopTimer);
  if (enabled && musicPlaying && companion) {
    void companion.play().catch(() => {});
  } else {
    companion?.pause();
  }
}
