import type { Repeat } from "./cloud-music";

export function queueCandidates(length: number, index: number, queuedNext: number, mode: Repeat, delta: 1 | -1, ended: boolean, fm: boolean, random = Math.random) {
  if (!length || index < 0 || index >= length) return [];
  const priority = delta === 1 ? Math.min(queuedNext, length - index - 1) : 0;
  const next = Array.from({ length: Math.max(0, priority) }, (_, i) => index + i + 1);
  const rest = Array.from({ length }, (_, i) => (index + delta * (i + 1) + length) % length)
    .filter(i => i !== index && !(priority > 0 && i > index && i <= index + priority) && (!fm || delta < 0 || i > index));
  if (!priority && ended && mode === "单曲循环") return [index, ...rest];
  if (mode === "随机播放" && !fm) {
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
  }
  return [...next, ...rest, ...(!fm && !rest.length && !next.length ? [index] : [])];
}

export function streamExpiresAt(fetchedAt: number, expiresIn?: number) {
  return fetchedAt + (typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 60_000);
}

export function streamFresh(expiresAt: number, now: number, minimumRemaining = 5000) {
  return expiresAt - now > minimumRemaining;
}
