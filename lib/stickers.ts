"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { uid } from "./model";
import { applyRecognition, isKaomoji, type ExpressionContext, type ExpressionRate, type Recognizable } from "./sticker-contract";
import { blobDataUrl, forRecognition, uniqueStickers, type Candidate } from "./sticker-import";

export type Sticker = Recognizable & { id: string; groupId: string; url?: string; hash?: string; blob?: Blob; still?: Blob; favorite?: boolean; usedAt?: number; error?: string };
export type StickerGroup = { id: string; name: string; echo: boolean };
export type StickerPreferences = { recommendations: boolean; stickerRate: ExpressionRate; kaomojiRate: ExpressionRate; visionConnection: string; visionModel: string };
type Library = {
  catalogConfigured?: boolean;
  groups: StickerGroup[];
  stickers: Sticker[];
  preferences: StickerPreferences;
  favoriteKaomoji: string[];
  customKaomoji: string[];
  messages: Record<string, string>;
};
const EMPTY: Library = {
  catalogConfigured: true, groups: [], stickers: [], favoriteKaomoji: [], customKaomoji: [], messages: {},
  preferences: { recommendations: true, stickerRate: "sometimes", kaomojiRate: "off", visionConnection: "", visionModel: "" },
};
let current = EMPTY;
let initialized = false;
let dbPromise: Promise<IDBDatabase> | undefined;
let loading: Promise<Library> | undefined;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;

function withCatalogDefaults(state: Library): Library {
  if (state.catalogConfigured) return state;
  const legacyDefaults = !state.groups.some((group) => group.echo);
  return {
    ...state,
    catalogConfigured: true,
    ...(legacyDefaults ? {
      groups: state.groups.map((group) => ({ ...group, echo: true })),
      preferences: { ...state.preferences, stickerRate: state.preferences.stickerRate === "off" ? "sometimes" : state.preferences.stickerRate },
    } : {}),
  };
}

function publish(value: Library) {
  // IndexedDB returns fresh Blob wrappers even when only usage or tags changed.
  const previous = new Map(current.stickers.map((item) => [item.id, item]));
  current = { ...value, stickers: value.stickers.map((item) => {
    const old = previous.get(item.id);
    if (!old || !item.hash || old.hash !== item.hash) return item;
    const reuse = (next?: Blob, prior?: Blob) => next && prior && next.size === prior.size && next.type === prior.type ? prior : next;
    return { ...item, blob: reuse(item.blob, old.blob), still: reuse(item.still, old.still) };
  }) };
  initialized = true;
  listeners.forEach((notify) => notify());
}

function open() {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("echo-stickers", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("library");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => { dbPromise = undefined; throw error; });
  return dbPromise;
}

export function readStickers() {
  loading ??= open().then((db) => new Promise<Library>((resolve, reject) => {
    const request = db.transaction("library").objectStore("library").get("state");
    request.onsuccess = () => { const state = withCatalogDefaults(request.result || EMPTY); publish(state); resolve(current); };
    request.onerror = () => reject(request.error);
  })).finally(() => { loading = undefined; });
  return loading;
}

export async function changeStickers(change: (state: Library) => Library) {
  const db = await open();
  return new Promise<Library>((resolve, reject) => {
    const tx = db.transaction("library", "readwrite");
    const store = tx.objectStore("library");
    const request = store.get("state");
    let next: Library;
    request.onsuccess = () => {
      try { next = change(withCatalogDefaults(request.result || EMPTY)); store.put(next, "state"); }
      catch (error) { reject(error); tx.abort(); }
    };
    tx.oncomplete = () => { publish(next); channel?.postMessage("changed"); resolve(current); };
    tx.onabort = () => reject(tx.error || new Error("无法保存表情"));
  });
}

export function useStickers() {
  useEffect(() => {
    if (!channel && typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("echo-stickers");
      channel.onmessage = () => void readStickers().catch(() => {});
    }
    if (!initialized) void readStickers().catch(() => {});
  }, []);
  return useSyncExternalStore(subscribe, () => current, () => EMPTY);
}
function subscribe(notify: () => void) { listeners.add(notify); return () => { listeners.delete(notify); }; }
export const readyStickerLibrary = () => initialized ? Promise.resolve(current) : readStickers().catch(() => current);

export function editSticker(id: string, change: (item: Sticker) => Sticker) {
  return changeStickers((state) => ({ ...state, stickers: state.stickers.map((s) => s.id === id ? change(s) : s) }));
}

export function addStickers(name: string, items: Candidate[]) {
  const groupId = uid();
  return changeStickers((state) => {
    const failed = new Map(state.stickers.filter((s) => s.url && !s.blob).map((s) => [s.url, s]));
    const stickers = uniqueStickers(items.filter((item) => item.blob), state.stickers.filter((s) => s.blob)).map((item) => {
      const existing = failed.get(item.url);
      return existing
        ? { ...existing, ...item, name: existing.name || item.name, error: undefined }
        : { ...item, id: uid(), groupId, tags: [] };
    });
    if (!stickers.length) throw new Error("这些表情已经在表情包里");
    const repaired = new Set(stickers.map((s) => s.id));
    const groups = stickers.some((s) => s.groupId === groupId) ? [...state.groups, { id: groupId, name, echo: true }] : state.groups;
    return { ...state, groups, stickers: [...state.stickers.filter((s) => !repaired.has(s.id)), ...stickers] };
  }).then((state) => state.stickers.at(-1)?.groupId || groupId);
}

export function rememberStickerMessage(messageId: string, stickerId: string) {
  return changeStickers((state) => ({
    ...state, messages: { ...state.messages, [messageId]: stickerId },
    stickers: state.stickers.map((s) => s.id === stickerId ? { ...s, usedAt: Date.now() } : s),
  }));
}

export function forgetStickerMessage(messageId: string) {
  if (!current.messages[messageId]) return Promise.resolve();
  return changeStickers((state) => {
    const messages = { ...state.messages };
    delete messages[messageId];
    return { ...state, messages };
  });
}

export function echoStickerSet(state: Library) {
  const groups = new Set(state.groups.filter((g) => g.echo).map((g) => g.id));
  return state.stickers.filter((s) => s.blob && groups.has(s.groupId));
}

export function stickerLabel(item: Sticker | undefined, fallback = "未命名表情") {
  return item?.name?.replace(/[\[\]\p{Cc}]/gu, " ").trim().slice(0, 50) || fallback;
}

export function expressionContext(state: Library): ExpressionContext {
  return {
    stickers: echoStickerSet(state).slice(0, 40).map((item, index) => ({
      id: item.id,
      name: stickerLabel(item, `表情 ${index + 1}`),
      tags: (item.tags || []).slice(0, 3).map((tag) => tag.slice(0, 24)),
    })),
    stickerRate: state.preferences.stickerRate,
    kaomojiRate: state.preferences.kaomojiRate,
    favoriteKaomoji: state.favoriteKaomoji,
  };
}

const recognizing = new Set<string>();
export async function recognizeOnSend(id: string) {
  if (recognizing.has(id)) return;
  recognizing.add(id);
  try {
    const { stickers, preferences } = await readStickers();
    const item = stickers.find((s) => s.id === id);
    if (!item?.blob || item.recognized || !preferences.visionConnection || !preferences.visionModel) return;
    const image = await forRecognition(item.still || item.blob);
    const result = await api.recognizeSticker(preferences.visionConnection, preferences.visionModel, image);
    await editSticker(id, (latest) => latest.recognized ? latest : applyRecognition(latest, result));
  } catch {
    // Keep the item eligible for recognition when it is sent again.
  } finally { recognizing.delete(id); }
}

export const libraryBytes = (state: Library) => state.stickers.reduce((sum, s) => sum + (s.blob?.size || 0) + (s.still?.size || 0), 0) +
  new Blob([JSON.stringify(state)]).size;

export async function exportStickers(state: Library) {
  const stickers = await Promise.all(state.stickers.map(async ({ blob, still, ...values }) => ({
    ...values, image: blob && await blobDataUrl(blob), preview: still && await blobDataUrl(still),
  })));
  return new Blob([JSON.stringify({ format: "echo-stickers", version: 1, catalogConfigured: true, groups: state.groups, stickers, preferences: state.preferences, favoriteKaomoji: state.favoriteKaomoji, customKaomoji: state.customKaomoji })], { type: "application/json" });
}

function decodeImage(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 23_000_000) throw new Error("表情文件损坏");
  const matched = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([a-z0-9+/=]+)$/i.exec(value);
  if (!matched) throw new Error("表情文件里的图片格式不支持");
  return new Blob([Uint8Array.from(atob(matched[2]), (c) => c.charCodeAt(0))], { type: matched[1] });
}

export async function restoreStickers(file: File) {
  if (file.size > 160 * 1024 * 1024) throw new Error("表情包文件太大");
  const value = JSON.parse(await file.text());
  if (value?.format !== "echo-stickers" || value.version !== 1 || !Array.isArray(value.groups) || !Array.isArray(value.stickers)) {
    throw new Error("请选择由 Echo 导出的表情包文件");
  }
  const groups: StickerGroup[] = [];
  const groupIds = new Set<string>();
  for (const group of value.groups) {
    if (typeof group?.id !== "string" || !/^[a-z0-9]{1,40}$/i.test(group.id) || typeof group.name !== "string" || groupIds.has(group.id)) throw new Error("分组数据损坏");
    groupIds.add(group.id);
    groups.push({ id: group.id, name: group.name.trim().slice(0, 50) || "新表情包", echo: group.echo === true });
  }
  const stickers: Sticker[] = value.stickers.map((s: Record<string, unknown>) => {
    const groupId = s?.groupId;
    if (typeof groupId !== "string" || !groupIds.has(groupId) || typeof s.name !== "string" || !Array.isArray(s.tags)) throw new Error("表情数据损坏");
    const blob = decodeImage(s.image);
    return {
      id: typeof s.id === "string" && /^[a-z0-9]{1,40}$/i.test(s.id) ? s.id : uid(), groupId, name: s.name.slice(0, 50), tags: s.tags.filter((t): t is string => typeof t === "string").slice(0, 12).map((t) => t.slice(0, 40)),
      url: typeof s.url === "string" && /^https?:\/\//i.test(s.url) ? s.url.slice(0, 2048) : undefined,
      hash: typeof s.hash === "string" && /^[a-f0-9]{64}$/i.test(s.hash) ? s.hash : undefined,
      blob, still: decodeImage(s.preview), error: blob ? undefined : "加载失败",
      favorite: s.favorite === true, manualName: s.manualName === true, manualTags: s.manualTags === true, recognized: s.recognized === true,
      suggestedGroup: typeof s.suggestedGroup === "string" ? s.suggestedGroup.slice(0, 40) : undefined,
      usedAt: typeof s.usedAt === "number" && Number.isFinite(s.usedAt) ? s.usedAt : undefined,
    };
  });
  const faces = (list: unknown): string[] => Array.isArray(list) ? list.filter((s): s is string => typeof s === "string" && isKaomoji(s)).slice(0, 500) : [];
  await changeStickers((state) => {
    const updated = [...state.stickers];
    const savedGroups = new Map(state.groups.map((g) => [g.id, g]));
    for (const group of groups) savedGroups.set(group.id, group);
    for (const item of uniqueStickers(stickers)) {
      const index = updated.findIndex((s) => s.id === item.id || (item.hash && s.hash === item.hash) || (item.url && s.url === item.url));
      if (index < 0) updated.push(item);
      else {
        const existing = updated[index];
        updated[index] = { ...item, id: existing.id, blob: item.blob || existing.blob, still: item.still || existing.still, error: item.blob || existing.blob ? undefined : item.error };
      }
    }
    const preferences = { ...state.preferences };
    if (typeof value.preferences?.recommendations === "boolean") preferences.recommendations = value.preferences.recommendations;
    for (const rate of ["stickerRate", "kaomojiRate"] as const) {
      const setting = value.preferences?.[rate];
      if (setting === "off" || setting === "sometimes" || setting === "often") preferences[rate] = setting;
    }
    for (const field of ["visionConnection", "visionModel"] as const) {
      if (typeof value.preferences?.[field] === "string") preferences[field] = value.preferences[field].slice(0, 200);
    }
    const restored = withCatalogDefaults({ ...state, groups, preferences, catalogConfigured: value.catalogConfigured === true });
    for (const group of restored.groups) savedGroups.set(group.id, group);
    return {
      ...state, stickers: updated, groups: [...savedGroups.values()], preferences: restored.preferences,
      favoriteKaomoji: [...new Set([...state.favoriteKaomoji, ...faces(value.favoriteKaomoji)])],
      customKaomoji: [...new Set([...state.customKaomoji, ...faces(value.customKaomoji)])],
    };
  });
}

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
