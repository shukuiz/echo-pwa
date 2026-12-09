"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { GIcon } from "@/components/glass/Wall";
import { useBeauty } from "@/lib/beauty";
import { cloudClock, cloudLyricClock } from "@/lib/cloud-player";
import type { LyricLine } from "@/lib/cloud-music";
import { clampOverlay, exceedsDragThreshold, placeOverlay, playbackLyrics, sungFraction, type Anchor, type Point, type Viewport } from "@/lib/floating-lyrics";
import { LYRIC_COLORS, setDisplayedLyricPosition, updateLyricPreferences, useLyricPreferences } from "@/lib/lyric-preferences";
import { adaptTint, tintProgress } from "@/lib/tint-adapt";

export function useOverlayViewport() {
  const [view, setView] = useState<Viewport>({ x: 0, y: 0, width: 390, height: 844 });
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => setView(viewport?.scale === 1
      ? { x: viewport.offsetLeft, y: viewport.offsetTop, width: viewport.width, height: viewport.height }
      : { x: 0, y: 0, width: innerWidth, height: innerHeight });
    update();
    window.addEventListener("resize", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, []);
  return view;
}

export function VinylProgress({ localProgress }: { localProgress?: number }) {
  const ring = useRef<SVGCircleElement>(null);
  const cloud = localProgress === undefined;
  useEffect(() => {
    if (!cloud) return;
    let frame: number;
    const update = () => {
      const { ms, duration } = cloudClock();
      ring.current?.setAttribute("stroke-dashoffset", String(1 - Math.min(1, duration ? ms / duration : 0)));
      frame = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, [cloud]);
  return <svg className="lyric-progress-ring" viewBox="0 0 52 52" aria-hidden="true">
    <circle cx="26" cy="26" r="24" className="lyric-ring-track" />
    <circle cx="26" cy="26" r="24" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - (localProgress ?? 0)} ref={ring} />
  </svg>;
}

export function FloatingLyrics({ ball, view, lines, instrumental }: {
  ball: Anchor; view: Viewport; lines: LyricLine[]; instrumental: boolean;
}) {
  const router = useRouter();
  const prefs = useLyricPreferences();
  const { b: { desktop: { tint } } } = useBeauty();
  const [active, setActive] = useState(() => ({ lines, index: playbackLyrics(lines, cloudLyricClock().ms).index }));
  const [drag, setDrag] = useState<Point>();
  const [height, setHeight] = useState(52);
  const capsule = useRef<HTMLButtonElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const press = useRef<{ origin: Point; position: Point; moved: boolean }>();
  const suppressClick = useRef(false);
  const width = Math.max(0, Math.min(270, view.width - ball.width - 33));
  const box = { width, height };
  const attached = placeOverlay(ball, box, view);
  const position = drag ?? (!prefs.follow && prefs.point ? clampOverlay(prefs.point, box, view) : attached);

  const index = active.lines === lines ? active.index : playbackLyrics(lines, cloudLyricClock().ms).index;
  const line = lines[index];
  const text = instrumental ? "纯音乐，请欣赏" : line?.text;
  const secondary = line?.translation || lines[index + 1]?.text;
  const surface = adaptTint(tint.color, "dark", tint.strength).surface;
  // On a white wallpaper the dark glass is still at least 94% opaque.
  const lightest = "#" + (surface.match(/\w\w/g) || []).map(channel =>
    Math.round(parseInt(channel, 16) * .94 + 255 * .06).toString(16).padStart(2, "0")).join("");
  const progress = tintProgress(LYRIC_COLORS[prefs.color], lightest);
  const { x, y } = position;
  useEffect(() => {
    if (!text) return;
    setDisplayedLyricPosition({ x, y });
    if (!prefs.follow && !prefs.point) updateLyricPreferences({ point: { x, y } });
  }, [x, y, text, prefs.follow, prefs.point]);

  useEffect(() => {
    const element = capsule.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(() => setHeight(element.offsetHeight));
    resize.observe(element);
    return () => resize.disconnect();
  }, [text]);

  useEffect(() => {
    let frame: number, current = -2;
    let measure: ((end: number) => number) | undefined;
    const sync = () => {
      const { ms, duration } = cloudLyricClock();
      const { index, current: line, next } = playbackLyrics(lines, ms);
      if (index !== current) {
        current = index;
        setActive({ lines, index });
        measure = undefined;
      }
      const node = fill.current;
      if (node && line && node.textContent === line.text) {
        if (line.words && !measure) {
          const canvas = document.createElement("canvas").getContext("2d");
          if (canvas) {
            const style = getComputedStyle(node);
            canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const widths = new Map<number, number>();
            measure = end => {
              if (!widths.has(end)) widths.set(end, canvas.measureText(line.text.slice(0, end)).width);
              return widths.get(end)!;
            };
          }
        }
        const amount = sungFraction(line, next, ms, duration, measure);
        node.style.setProperty("--lyric-sung", `${amount * 100}%`);
      }
    };
    const update = () => { sync(); frame = requestAnimationFrame(update); };
    const visible = () => { if (!document.hidden) sync(); };
    update();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", visible);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", visible);
    };
  }, [lines, prefs.size]);

  if (!text || width < 1) return null;
  return <button type="button" ref={capsule} className={`floating-lyric side-${attached.side}`}
    style={{ left: position.x, top: position.y, width, "--lyric-size": `${prefs.size}px`, "--lyric-ink": progress } as CSSProperties}
    aria-label={prefs.locked ? `歌词已锁定，${text}` : `打开音乐，${text}`}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      suppressClick.current = false;
      if (prefs.follow) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      press.current = { origin: { x: e.clientX, y: e.clientY }, position, moved: false };
    }}
    onPointerMove={e => {
      const p = press.current;
      if (!e.isPrimary || !p) return;
      const next = { x: e.clientX, y: e.clientY };
      if (p.moved || exceedsDragThreshold(p.origin, next)) {
        p.moved = true;
        setDrag(clampOverlay({ x: p.position.x + next.x - p.origin.x, y: p.position.y + next.y - p.origin.y }, box, view));
      }
    }}
    onPointerUp={e => {
      if (!e.isPrimary) return;
      const p = press.current;
      press.current = undefined;
      if (p?.moved) {
        const point = clampOverlay({ x: p.position.x + e.clientX - p.origin.x, y: p.position.y + e.clientY - p.origin.y }, box, view);
        updateLyricPreferences({ point });
        suppressClick.current = true;
      }
      setDrag(undefined);
    }}
    onPointerCancel={() => { press.current = undefined; setDrag(undefined); }}
    onClick={() => { if (!prefs.locked && !suppressClick.current) router.push("/music?view=player"); }}>
    <span className="floating-lyric-title"><span className="floating-lyric-line">
      {text}{!instrumental && <span key={index} ref={fill} aria-hidden="true">{text}</span>}
    </span>{prefs.locked && <GIcon n="lock" s={14} />}</span>
    {!instrumental && secondary && <small>{secondary}</small>}
  </button>;
}
