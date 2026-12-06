// Reads deduplicated within one open of the app only. Nothing is persisted, and HTTP / service worker caches
// never store these private JSON responses, so a cold start always shows data fresh from the server.
// - Identical concurrent requests share one fetch.
// - A result is reused for REUSE_MS (default 5s), which absorbs the store, widgets and the page all
//   requesting the same endpoint at once. After that it is gone: no stale copies are shown.
// - Writes invalidate the related reads immediately (see jsonFetch in lib/api.ts).
const VERSION = "0.32.0";
const LIMIT = 40;
export const REUSE_MS = 5_000;
type Snapshot = { at: number; value: unknown };
const snapshots = new Map<string, Snapshot>();
const inFlight = new Map<string, Promise<unknown>>();
let session = 0;
const keyOf = (path: string) => VERSION + ":" + path;

function fresh(key: string, maxAge: number) {
  const hit = snapshots.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at < maxAge) return hit;
  snapshots.delete(key);
  return undefined;
}

/** A result read in the last few seconds of this open, if any. Never an older copy. */
export function peekRead<T>(path: string) {
  return fresh(keyOf(path), REUSE_MS)?.value as T | undefined;
}

/**
 * Join an in-flight request or reuse a result younger than `maxAge`; otherwise fetch.
 * `maxAge: 0` still joins an in-flight request but never reuses a finished one.
 */
export function refreshRead<T>(path: string, fetcher: () => Promise<T>, maxAge = REUSE_MS, accept?: (result: T) => void): Promise<T> {
  const key = keyOf(path);
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const hit = maxAge > 0 ? fresh(key, maxAge) : undefined;
  if (hit) return Promise.resolve(hit.value as T);
  const epoch = session;
  const work = fetcher().then(result => {
    if (epoch !== session) throw new DOMException("登录状态已变化", "AbortError");
    if (inFlight.get(key) !== work) return refreshRead(path, fetcher, 0, accept);
    accept?.(result);
    snapshots.delete(key);
    snapshots.set(key, { at: Date.now(), value: result });
    if (snapshots.size > LIMIT) snapshots.delete(snapshots.keys().next().value!);
    return result;
  }).finally(() => {
    if (inFlight.get(key) === work) inFlight.delete(key);
  });
  inFlight.set(key, work);
  return work;
}

export function invalidateReads(prefix: string) {
  for (const key of snapshots.keys()) if (key.startsWith(keyOf(prefix))) snapshots.delete(key);
  for (const key of inFlight.keys()) if (key.startsWith(keyOf(prefix))) inFlight.delete(key);
}

const resetListeners = new Set<() => void>();
/** 登录状态变化时要一起清掉的内存数据（比如聊天记录增量合并用的那份） */
export function onReadsReset(fn: () => void) {
  resetListeners.add(fn);
  return () => { resetListeners.delete(fn); };
}

export function resetReads() {
  session++;
  snapshots.clear();
  inFlight.clear();
  resetListeners.forEach(fn => fn());
}

export function resetSessionReads() {
  resetReads();
  try { localStorage.setItem("echo-read-session", String(Date.now())); } catch {}
}

if (typeof window !== "undefined") window.addEventListener("storage", event => {
  if (event.key === "echo-read-session") resetReads();
});
