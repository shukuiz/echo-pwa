"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api, ECHO_AUTH_ENABLED } from "./api";
import { uid } from "./model";
import { applyRecognition, isKaomoji, type ExpressionContext, type ExpressionRate, type Recognizable } from "./sticker-contract";
import { blobDataUrl, forRecognition, sha256, uniqueStickers, type Candidate } from "./sticker-import";

import { imageInfo, readImageBytes, readStickerBlob, readStickerState, writeStickerState, type ImageWrite, type StickerMedia } from "./sticker-storage";

export type Sticker = Recognizable & StickerMedia & { groupId: string; url?: string; hash?: string; favorite?: boolean; usedAt?: number; backedUp?: boolean };
type ImportedSticker = Sticker & { blob?: Blob; still?: Blob };
export type StickerGroup = { id: string; name: string; echo: boolean };
export type StickerPreferences = { recommendations: boolean; stickerRate: ExpressionRate; kaomojiRate: ExpressionRate; visionConnection: string; visionModel: string };
type Library = {
  catalogConfigured?: boolean;
  backupInitialized?: boolean;
  deletedBackups?: string[];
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
  current = value;
  initialized = true;
  listeners.forEach((notify) => notify());
}

export function readStickers() {
  loading ??= readStickerState<Library>().then((value) => {
    publish(withCatalogDefaults(value || EMPTY));
    return current;
  }).finally(() => { loading = undefined; });
  return loading;
}

async function updateLibrary(change: (state: Library, save: (images: ImageWrite) => void) => Library, media = false) {
  const next = await writeStickerState((value?: Library) => withCatalogDefaults(value || EMPTY), change, media);
  publish(next);
  channel?.postMessage("changed");
  return current;
}

export const changeStickers = (change: (state: Library) => Library) => updateLibrary(change);

export function deleteSticker(id: string) {
  return updateLibrary((state) => ({
    ...state,
    deletedBackups: [...new Set([...(state.deletedBackups || []), id])],
    stickers: state.stickers.filter((s) => s.id !== id),
  }), true).then((state) => { queueStickerBackups(); return state; });
}

async function incomingImages({ blob, still }: { blob?: Blob; still?: Blob }) {
  if (!blob) return undefined;
  const original = await readImageBytes(blob);
  return { original, still: still && await readImageBytes(still) };
}

function mediaInfo(images: NonNullable<Awaited<ReturnType<typeof incomingImages>>>, previous?: Sticker) {
  return { mediaRevision: (previous?.mediaRevision || 0) + 1, image: imageInfo(images.original), preview: images.still && imageInfo(images.still), error: undefined };
}

export function saveStickerMedia(id: string, images: Omit<ImageWrite, "id">, expected?: Pick<Sticker, "id" | "url" | "hash">) {
  return updateLibrary((state, save) => ({ ...state, stickers: state.stickers.map((item) => {
    if (item.id !== id || (expected && (item.url !== expected.url || item.hash !== expected.hash))) return item;
    save({ id, ...images });
    return { ...item, ...mediaInfo(images, item) };
  }) }), true).then((state) => { queueStickerBackups(); return state; });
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
  return changeStickers((state) => ({ ...state, stickers: state.stickers.map((s) => s.id === id ? change(s) : s) }))
    .then((state) => { queueStickerBackups(); return state; });
}

export async function addStickers(name: string, items: Candidate[]) {
  const groupId = uid();
  const incoming = [];
  for (const { blob, still, ...item } of uniqueStickers(items.filter((item) => item.blob))) {
    const images = await incomingImages({ blob, still });
    if (images) incoming.push({ item, images });
  }
  const state = await updateLibrary((state, save) => {
    const known = state.stickers.filter((s) => s.image);
    const candidates = new Set(uniqueStickers(incoming.map(({ item }) => item), known));
    const stickers = incoming.flatMap(({ item, images }) => {
      if (!candidates.has(item)) return [];
      const existing = state.stickers.find((s) => !s.image &&
        ((item.url && item.url === s.url) || (item.hash && item.hash === s.hash)));
      const id = existing?.id || uid();
      save({ id, ...images });
      return [{ ...item, ...existing, id, groupId: existing?.groupId || groupId,
        name: existing?.name || item.name, tags: existing?.tags || [], ...mediaInfo(images, existing) }];
    });
    if (!stickers.length) throw new Error("这些表情已经在表情包里");
    const repaired = new Set(stickers.map((s) => s.id));
    const groups = stickers.some((s) => s.groupId === groupId) ? [...state.groups, { id: groupId, name, echo: true }] : state.groups;
    return { ...state, groups, stickers: [...state.stickers.filter((s) => !repaired.has(s.id)), ...stickers] };
  }, true);
  queueStickerBackups();
  return state.stickers.at(-1)?.groupId || groupId;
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
  return state.stickers.filter((s) => (s.image || s.backedUp || s.url) && groups.has(s.groupId));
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
    if (!item || item.recognized || !preferences.visionConnection || !preferences.visionModel) return;
    const blob = await readStickerBlob(id, "still") || await readStickerBlob(id);
    if (!blob) return;
    const image = await forRecognition(blob);
    const result = await api.recognizeSticker(preferences.visionConnection, preferences.visionModel, image);
    await editSticker(id, (latest) => latest.recognized ? latest : applyRecognition(latest, result));
  } catch {
    // Keep the item eligible for recognition when it is sent again.
  } finally { recognizing.delete(id); }
}

export const libraryBytes = (state: Library) => state.stickers.reduce((sum, s) => sum + (s.image?.size || 0) + (s.preview?.size || 0), 0) +
  new Blob([JSON.stringify(state)]).size;

export async function exportStickers(state: Library) {
  const stickers = [];
  for (const { image: _image, preview: _preview, ...values } of state.stickers) {
    const blob = await readStickerBlob(values.id);
    const still = await readStickerBlob(values.id, "still");
    stickers.push({ ...values, image: blob && await blobDataUrl(blob), preview: still && await blobDataUrl(still) });
  }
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
  const stickers: ImportedSticker[] = value.stickers.map((s: Record<string, unknown>) => {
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
  const incoming = [];
  for (const { blob, still, ...item } of uniqueStickers(stickers)) {
    incoming.push({ item, images: await incomingImages({ blob, still }) });
  }
  await updateLibrary((state, save) => {
    const updated = [...state.stickers];
    const savedGroups = new Map(state.groups.map((g) => [g.id, g]));
    for (const group of groups) savedGroups.set(group.id, group);
    for (const { item, images } of incoming) {
      const index = updated.findIndex((s) => s.id === item.id || (item.hash && s.hash === item.hash) || (item.url && s.url === item.url));
      const existing = updated[index];
      const id = existing?.id || item.id;
      if (images) save({ id, ...images });
      const restored = { ...item, id, ...(images ? mediaInfo(images, existing) : { mediaRevision: existing?.mediaRevision, image: existing?.image, preview: existing?.preview, error: existing?.image ? undefined : item.error }) };
      if (index < 0) updated.push(restored);
      else updated[index] = restored;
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
  }, true);
  queueStickerBackups();
}

type BackupEntry = { group: StickerGroup; sticker: Sticker; original: string; still?: string };
let catalogRequest: Promise<BackupEntry[]> | undefined;
let catalogExpires = 0;

function backupCatalog() {
  if (!catalogRequest || Date.now() >= catalogExpires) {
    catalogExpires = Date.now() + 15_000;
    catalogRequest = api.stickerBackupCatalog<BackupEntry>().then(({ entries }) => entries);
  }
  return catalogRequest;
}

export async function readStickerBackup(item: Pick<Sticker, "id" | "hash">) {
  if (!ECHO_AUTH_ENABLED) return undefined;
  const entries = await backupCatalog();
  const entry = entries.find(({ sticker }) => sticker.id === item.id) ||
    (item.hash && entries.find(({ sticker }) => sticker.hash === item.hash));
  if (!entry) return undefined;
  const blob = await api.readStickerBackupImage(entry.original);
  const still = entry.still ? await api.readStickerBackupImage(entry.still).catch(() => undefined) : undefined;
  return { blob, still };
}

function backupMetadata(item: Sticker) {
  const { id, groupId, name, tags, url, hash, suggestedGroup } = item;
  return {
    id, groupId, name, tags, url, hash, suggestedGroup,
    manualName: Boolean(item.manualName), manualTags: Boolean(item.manualTags),
    recognized: Boolean(item.recognized), favorite: Boolean(item.favorite),
  };
}

const backedUp = new Map<string, string>();
let syncing = false;
let syncAgain = false;

async function syncStickerBackups() {
  const entries = await backupCatalog();
  const uploaded = new Set(entries.flatMap(({ original, still }) => still ? [original, still] : [original]));
  const remote = new Map(entries.map((entry) => [entry.sticker.id, entry]));
  let state = await readyStickerLibrary();
  if (!state.backupInitialized) {
    state = await changeStickers((latest) => {
      if (latest.backupInitialized) return latest;
      if (latest.stickers.length || latest.deletedBackups?.length) return { ...latest, backupInitialized: true };
      const groups = new Map(latest.groups.map((group) => [group.id, group]));
      for (const { group } of entries) if (!groups.has(group.id)) groups.set(group.id, group);
      return { ...latest, backupInitialized: true, groups: [...groups.values()],
        stickers: entries.map(({ sticker }) => ({ ...sticker, backedUp: true })) };
    });
  }
  for (const id of state.deletedBackups || []) {
    if (!current.stickers.some((item) => item.id === id)) {
      await api.deleteStickerBackup(id);
      catalogExpires = 0;
      backedUp.delete(id);
    }
    await changeStickers((latest) => ({ ...latest, deletedBackups: latest.deletedBackups?.filter((key) => key !== id) }));
  }
  for (const item of state.stickers) {
    if (!item.image) continue;
    const group = state.groups.find(({ id }) => id === item.groupId);
    if (!group) continue;
    const sticker = backupMetadata(item);
    const signature = JSON.stringify({ group, sticker, mediaRevision: item.mediaRevision });
    if (backedUp.get(item.id) === signature) continue;
    try {
      const upload = async (blob: Blob | undefined) => {
        if (!blob) return undefined;
        const hash = await sha256(blob);
        if (!uploaded.has(hash)) {
          await api.saveStickerBackupImage(hash, blob);
          uploaded.add(hash);
        }
        return hash;
      };
      const original = await upload(await readStickerBlob(item.id));
      if (!original) continue;
      const still = await upload(await readStickerBlob(item.id, "still"));
      const newEntry = { group, sticker, original, still };
      const prior = remote.get(item.id);
      if (!prior || JSON.stringify({ ...prior, sticker: backupMetadata(prior.sticker) }) !== JSON.stringify(newEntry)) {
        if (!current.stickers.some(({ id }) => id === item.id)) continue;
        await api.saveStickerBackup(item.id, newEntry);
        catalogExpires = 0;
      }
      backedUp.set(item.id, signature);
    } catch {
      // Leave this image eligible when reconnecting or reopening the app.
    }
  }
}

export function queueStickerBackups() {
  if (!ECHO_AUTH_ENABLED) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  void syncStickerBackups().catch(() => {}).finally(() => {
    syncing = false;
    if (syncAgain) { syncAgain = false; queueStickerBackups(); }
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
