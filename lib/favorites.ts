// 收藏本数据层：后端 /api/favorites 为准；连不上后端（本地开发 / 离线）时退回 localStorage，和 lib/store 的离线兜底一致
import { api, type FavoritePage, ApiError, ECHO_AUTH_ENABLED, type Favorite, type FavoriteMsg } from "./api";
import { favoriteVoiceKey, loadVoiceClip, removeVoiceClip } from "./chat-voice";
import { putBlob } from "./idb";
import { stripTr } from "./echo-actions";
import { seedFavorites } from "./mock";

const LOCAL_KEY = "echo-favorites-v1";

export type { Favorite, FavoriteMsg };
export type FavSource = "cloud" | "local";

const offline = (e: unknown) => e instanceof ApiError && e.status === 0;
const uid = () => "fav" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

function readLocal(): Favorite[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return seedFavorites;
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function writeLocal(list: Favorite[]) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
}

function localPage(query: string, cursor: string) {
  const q = query.toLowerCase();
  const rows = readLocal().filter(f => !q || [f.title, f.note, ...f.messages.map(m => m.text)].some(text => text?.toLowerCase().includes(q)));
  const offset = Number(cursor) || 0;
  return { favorites: rows.slice(offset, offset + 24), total: rows.length, nextCursor: offset + 24 < rows.length ? String(offset + 24) : null };
}

export async function listFavorites(query = "", cursor = ""): Promise<FavoritePage & { source: FavSource }> {
  try {
    const page = await api.getFavoritePage(query, cursor);
    return { ...page, total: page.total ?? page.favorites.length, nextCursor: page.nextCursor ?? null, source: "cloud" };
  } catch (e) {
    if (!ECHO_AUTH_ENABLED && offline(e)) return { ...localPage(query, cursor), source: "local" };
    throw e;
  }
}

/** 收藏一条或多条消息（多条 = 一个收藏条目） */
export async function addFavorite(rows: (FavoriteMsg & { clipKey?: string })[], title?: string) {
  const sorted = rows.filter(row => row.text.trim()).sort((a, b) => a.at - b.at);
  if (sorted.length > 200) throw new Error("一次最多收藏 200 条，可以分两次存");
  const messages = sorted.map(({ clipKey, ...message }) => message);
  const clips = await Promise.all(sorted.map(row => row.clipKey ? loadVoiceClip(row.clipKey) : undefined));
  const label = title || stripTr(messages[0]?.text ?? "").replace(/\s+/g, " ").slice(0, 60);
  let item: Favorite;
  let source: FavSource = "cloud";
  try {
    item = await api.addFavorite({ messages, title: label, source: "chat" });
    void api.getFavoritePage().catch(() => {});
  } catch (e) {
    if (ECHO_AUTH_ENABLED || !offline(e)) throw e;
    source = "local";
    item = { id: uid(), title: label, note: "", source: "chat", messages, createdAt: Date.now() };
    writeLocal([item, ...readLocal()]);
  }
  const copies = await Promise.allSettled(item.messages.map((m, i) =>
    m.voice && clips[i] ? putBlob(favoriteVoiceKey(item.id, i), clips[i]!.blob) : undefined));
  return { item, source, copyFailed: copies.some(copy => copy.status === "rejected") };
}

export async function removeFavorite(item: Favorite, source: FavSource) {
  if (source === "local") writeLocal(readLocal().filter(f => f.id !== item.id));
  else {
    await api.deleteFavorite(item.id);
    void api.getFavoritePage().catch(() => {});
  }
  await Promise.all(item.messages.map((m, i) => m.voice && removeVoiceClip(favoriteVoiceKey(item.id, i))));
}

export async function renameFavorite(id: string, title: string, source: FavSource) {
  if (source === "local") { writeLocal(readLocal().map((f) => (f.id === id ? { ...f, title } : f))); return; }
  await api.updateFavorite(id, { title });
  void api.getFavoritePage().catch(() => {});
}
