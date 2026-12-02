"use client";
// 悬浮球的样式设置：只存在这台手机上（localStorage），自己的图放 IndexedDB
import { useEffect, useState } from "react";

export type BallStyle = "glass" | "snow" | "vinyl" | "custom";
export type BallSettings = {
  enabled: boolean;
  style: BallStyle;
  /** 0.3–1 */
  opacity: number;
  /** 直径，px */
  size: number;
  /** 不碰它 3 秒就变淡到 40% */
  autoFade: boolean;
  /** 位置：贴左还是贴右，上下用屏幕高度的比例 */
  side: "left" | "right";
  y: number;
  /** 自己的图（PNG / GIF）在 IndexedDB 里的 key，换图时换 key，旧图的缓存就失效了 */
  customKey: string;
};

export const BALL_KEY = "echo-ball-v1";
export const DEFAULT_BALL: BallSettings = { enabled: true, style: "glass", opacity: 0.9, size: 46, autoFade: true, side: "right", y: 0.738, customKey: "" };

const listeners = new Set<() => void>();

export function loadBall(): BallSettings {
  if (typeof localStorage === "undefined") return DEFAULT_BALL;
  try {
    const s = JSON.parse(localStorage.getItem(BALL_KEY) || "{}");
    const out = { ...DEFAULT_BALL, ...s };
    out.opacity = Math.min(1, Math.max(0.3, Number(out.opacity) || DEFAULT_BALL.opacity));
    out.size = Math.min(72, Math.max(40, Number(out.size) || DEFAULT_BALL.size));
    out.y = Math.min(0.9, Math.max(0.1, Number(out.y) || DEFAULT_BALL.y));
    if (!["glass", "snow", "vinyl", "custom"].includes(out.style)) out.style = "glass";
    if (out.style === "custom" && !out.customKey) out.style = "glass";
    return out;
  } catch {
    return DEFAULT_BALL;
  }
}

export function saveBall(patch: Partial<BallSettings>) {
  const next = { ...loadBall(), ...patch };
  try { localStorage.setItem(BALL_KEY, JSON.stringify(next)); } catch {}
  listeners.forEach((f) => f());
  return next;
}

export function useBall(): BallSettings {
  const [b, setB] = useState<BallSettings>(DEFAULT_BALL);
  useEffect(() => {
    const on = () => setB(loadBall());
    on();
    listeners.add(on);
    window.addEventListener("storage", on);
    return () => { listeners.delete(on); window.removeEventListener("storage", on); };
  }, []);
  return b;
}
