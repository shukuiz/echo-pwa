"use client";

import { useSyncExternalStore } from "react";
import type { Point } from "./floating-lyrics";

export const LYRIC_COLORS = { 红: "#e8757c", 蓝: "#8eb6f5", 粉: "#e7a1bc", 绿: "#78c9a1" };
type Settings = { enabled: boolean; color: keyof typeof LYRIC_COLORS; size: number; locked: boolean; follow: boolean; point?: Point };
const initial: Settings = { enabled: true, color: "粉", size: 15, locked: false, follow: true };
const key = "echo-floating-lyrics-v1";
const listeners = new Set<() => void>();
let current: Settings | undefined;
let displayedPosition: Point | undefined;

export function setDisplayedLyricPosition(point: Point) { displayedPosition = point; }

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "{}");
    const { x, y } = saved.point || {};
    return {
      enabled: saved.enabled !== false, locked: saved.locked === true, follow: saved.follow !== false,
      color: Object.hasOwn(LYRIC_COLORS, saved.color) ? saved.color : initial.color,
      size: Number.isFinite(saved.size) ? Math.max(12, Math.min(23, saved.size)) : initial.size,
      ...(Number.isFinite(x) && Number.isFinite(y) ? { point: { x, y } } : {}),
    } as Settings;
  } catch { return initial; }
}
function snapshot() { return current ??= restore(); }
function changed() { listeners.forEach(fn => fn()); }
function sync(event: StorageEvent) {
  if (event.key === key || event.key === null) { current = restore(); changed(); }
}
function subscribe(fn: () => void) {
  if (!listeners.size) window.addEventListener("storage", sync);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size) window.removeEventListener("storage", sync);
  };
}
export function useLyricPreferences() { return useSyncExternalStore(subscribe, snapshot, () => initial); }
export function updateLyricPreferences(patch: Partial<Settings>) {
  const prev = snapshot();
  current = { ...prev, ...(patch.follow === false && !prev.point ? { point: displayedPosition } : {}), ...patch };
  try { localStorage.setItem(key, JSON.stringify(current)); } catch {}
  changed();
}
