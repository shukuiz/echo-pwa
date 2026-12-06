export const DRAG_THRESHOLD = 7;
const SETTLE_MS = 300;
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export type SwipeIntent = "tap" | "horizontal" | "vertical";

export function swipeIntent(dx: number, dy: number, previous: SwipeIntent = "tap"): SwipeIntent {
  if (previous === "horizontal") return previous;
  const x = Math.abs(dx), y = Math.abs(dy);
  if (x >= DRAG_THRESHOLD && x >= y) return "horizontal";
  return y >= DRAG_THRESHOLD ? "vertical" : previous;
}

export function snapRecord(position: number, velocity: number, step: number, count: number, origin = position) {
  const max = Math.max(0, count - 1);
  const coast = clamp(velocity * 160 / step, -.9, .9);
  let target = Math.round(position - coast);
  if (Math.abs(velocity) >= .5) {
    const start = clamp(Math.round(origin), 0, max);
    target = velocity < 0 ? Math.max(target, start + 1) : Math.min(target, start - 1);
  }
  return clamp(target, 0, max);
}

export function draggedPosition(origin: number, dx: number, step: number, count: number) {
  if (!count) return 0;
  // Invert the resistance at an interrupted edge bounce, so dx=0 stays where it was painted.
  const resting = clamp(origin, 0, count - 1);
  const position = resting + (origin - resting) / .24 - dx / step;
  const edge = clamp(position, 0, count - 1);
  return edge + clamp((position - edge) * 0.24, -0.35, 0.35);
}

export function settlePosition(from: number, target: number, elapsed: number) {
  const progress = clamp(elapsed / SETTLE_MS, 0, 1);
  return target + (from - target) * (1 - progress) ** 3;
}

export function releaseVelocity(velocity: number, sinceMove: number) {
  return sinceMove >= 145 ? 0 : velocity * clamp((145 - sinceMove) / 80, 0, 1);
}

export function opensRecord(intent: SwipeIntent, clickCount: number) {
  return clickCount === 0 || intent === "tap";
}
