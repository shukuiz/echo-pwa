export const DRAG_THRESHOLD = 7;
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function swipeIntent(dx: number, dy: number) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_THRESHOLD) return "tap";
  return Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
}

export function snapRecord(position: number, velocity: number, step: number, count: number) {
  const coast = clamp(velocity * 128 / step, -0.85, 0.85);
  return clamp(Math.round(position - coast), 0, Math.max(0, count - 1));
}

export function draggedPosition(origin: number, dx: number, step: number, count: number) {
  const position = origin - dx / step;
  const edge = clamp(position, 0, count - 1);
  return edge + clamp((position - edge) * 0.24, -0.35, 0.35);
}

export function opensRecord(intent: ReturnType<typeof swipeIntent>, clickCount: number) {
  return clickCount === 0 || intent === "tap";
}
