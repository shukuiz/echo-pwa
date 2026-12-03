import { lineAt, type LyricLine } from "./cloud-music";

export const LONG_PRESS_MS = 500;
export const DRAG_THRESHOLD = 6;
export type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type Anchor = Point & Size;
export type Viewport = Anchor;

export const exceedsDragThreshold = (start: Point, point: Point) =>
  Math.hypot(point.x - start.x, point.y - start.y) >= DRAG_THRESHOLD;

export function pressAction(start: Point, point: Point, elapsed: number, moved = false, longPressed = false) {
  if (longPressed) return "consumed";
  if (moved || exceedsDragThreshold(start, point)) return "drag";
  return elapsed >= LONG_PRESS_MS ? "long" : "tap";
}

const gap = 9, margin = 10;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function clampOverlay(point: Point, size: Size, view: Viewport): Point {
  return {
    x: clamp(point.x, view.x + margin, view.x + view.width - size.width - margin),
    y: clamp(point.y, view.y + margin, view.y + view.height - size.height - margin),
  };
}

export function placeOverlay(ball: Anchor, size: Size, view: Viewport) {
  const left = ball.x - gap - size.width;
  const right = ball.x + ball.width + gap;
  const sideY = ball.y + (ball.height - size.height) / 2;
  const fitsLeft = left >= view.x + margin;
  const fitsRight = right + size.width <= view.x + view.width - margin;
  const preferLeft = ball.x + ball.width / 2 >= view.x + view.width / 2;
  if (fitsLeft && (preferLeft || !fitsRight)) return { ...clampOverlay({ x: left, y: sideY }, size, view), side: "left" };
  if (fitsRight) return { ...clampOverlay({ x: right, y: sideY }, size, view), side: "right" };
  const above = ball.y - gap - size.height;
  if (above >= view.y + margin) return { ...clampOverlay({ x: ball.x, y: above }, size, view), side: "above" };
  return { ...clampOverlay({ x: ball.x, y: ball.y + ball.height + gap }, size, view), side: "below" };
}

export function sungFraction(line: LyricLine, next: LyricLine | undefined, ms: number, trackDuration: number, measure?: (end: number) => number) {
  const fraction = (from: number, to: number) => clamp((ms - from) / Math.max(1, to - from), 0, 1);
  if (!line.words?.length) return fraction(line.ms, next?.ms ?? (trackDuration > line.ms ? trackDuration : line.ms + 4000));
  const width = measure || (end => end);
  let previous = 0;
  for (const word of line.words) {
    if (ms < word.ms + word.duration) {
      return (width(previous) + (width(word.end) - width(previous)) * fraction(word.ms, word.ms + word.duration)) / (width(line.text.length) || 1);
    }
    previous = word.end;
  }
  return 1;
}

export function playbackLyrics(lines: LyricLine[], ms: number) {
  const index = lineAt(lines, ms);
  return { index, current: lines[index], next: lines[index + 1] };
}
