// Session-local snapshots. HTTP and service worker caches never store these private JSON responses.
const VERSION = "0.23.0";
const LIMIT = 40;
const snapshots = new Map<string, unknown>();
const inFlight = new Map<string, Promise<unknown>>();
let session = 0;
const keyOf = (path: string) => VERSION + ":" + path;

export function peekRead<T>(path: string) {
  return snapshots.get(keyOf(path)) as T | undefined;
}

export function refreshRead<T>(path: string, fetcher: () => Promise<T>): Promise<T> {
  const key = keyOf(path);
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const epoch = session;
  const work = fetcher().then(result => {
    if (epoch !== session) throw new DOMException("登录状态已变化", "AbortError");
    if (inFlight.get(key) !== work) return refreshRead(path, fetcher);
    snapshots.delete(key);
    snapshots.set(key, result);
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

export function resetReads() {
  session++;
  snapshots.clear();
  inFlight.clear();
}

export function resetSessionReads() {
  resetReads();
  try { localStorage.setItem("echo-read-session", String(Date.now())); } catch {}
}

if (typeof window !== "undefined") window.addEventListener("storage", event => {
  if (event.key === "echo-read-session") resetReads();
});
