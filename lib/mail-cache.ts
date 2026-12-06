// 读过的信存一份在本机：内存 + IndexedDB（不走 SW，SW 规定接口一律不缓存）
// 正文写好后就不会再变，只有「已读 / 收藏 / 寄送状态」会变，这些由列表摘要覆盖
"use client";

const DB = "echo-mail";
const STORE = "letters";
const LIMIT = 200;
const memory = new Map<string, unknown>();
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no indexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(db => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export function peekCached<T>(id: string): T | undefined {
  return memory.get(id) as T | undefined;
}

export async function readCached<T>(id: string): Promise<T | undefined> {
  if (memory.has(id)) return memory.get(id) as T;
  try {
    const hit = await run("readonly", s => s.get(id)) as { value: T } | undefined;
    if (hit?.value) memory.set(id, hit.value);
    return hit?.value;
  } catch { return undefined; }
}

export function writeCached(id: string, value: unknown) {
  memory.set(id, value);
  void run("readwrite", s => s.put({ value, at: Date.now() }, id)).then(trim).catch(() => {});
}

export function dropCached(id: string) {
  memory.delete(id);
  void run("readwrite", s => s.delete(id)).catch(() => {});
}

/** 本机只留最近 LIMIT 封，免得越攒越多 */
async function trim() {
  const count = await run("readonly", s => s.count());
  if (count <= LIMIT) return;
  const rows = await run("readonly", s => s.getAll()) as { at: number }[];
  const keys = await run("readonly", s => s.getAllKeys());
  const old = keys.map((key, i) => [key, rows[i]?.at || 0] as const).sort((a, b) => a[1] - b[1]).slice(0, count - LIMIT);
  for (const [key] of old) await run("readwrite", s => s.delete(key));
}
