import { cleanVoiceText } from "../voice-worldbook";
import type { TextConnection } from "./api";
import type { Progress, Story, TimerSetting } from "./model";
import type { MixRow, MixStyle } from "./random";

export type VoiceWorldbook = { name: string; text: string };
export type SavedMix = { id: string; style: MixStyle; rows: MixRow[] };
export type ErbianSettings = {
  connection: TextConnection;
  voiceId: string;
  timer: TimerSetting;
  tell: boolean;
  bookend: boolean;
  worldbookEnabled: boolean;
  chatTone: boolean;
  callTone: boolean;
};

export const DEFAULT_SETTINGS: ErbianSettings = {
  connection: { mode: "chat" }, voiceId: "", timer: "off", tell: false,
  bookend: true, worldbookEnabled: true, chatTone: false, callTone: false,
};

type Store = "stories" | "audio" | "settings" | "materials";
const stores: Store[] = ["stories", "audio", "settings", "materials"];
let database: Promise<IDBDatabase> | undefined;

function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("echo-erbian", 1);
    request.onupgradeneeded = () => stores.forEach(name => request.result.createObjectStore(name));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = () => { database = undefined; reject(request.error); };
  });
  return database;
}

async function transaction<T>(
  names: Store[], mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(names, mode);
    tx.onabort = () => reject(tx.error ?? new Error("没有存到这台设备"));
    tx.oncomplete = () => resolve(result?.result as T);
    const result = work(tx);
  });
}

function read<T>(store: Store, key: string) {
  return transaction<T | undefined>([store], "readonly", tx => tx.objectStore(store).get(key));
}
function write(store: Store, key: string, value: unknown) {
  return transaction([store], "readwrite", tx => tx.objectStore(store).put(value, key)).then(() => {});
}
function remove(store: Store, key: string) {
  return transaction([store], "readwrite", tx => tx.objectStore(store).delete(key)).then(() => {});
}

export const getStory = (id: string) => read<Story>("stories", id);
export const saveStory = (story: Story) => write("stories", story.id, story);
export const deleteStory = (id: string) => remove("stories", id);

export function patchStory(id: string, patch: Partial<Pick<Story, "progress" | "favorite">>) {
  return transaction(["stories"], "readwrite", tx => {
    const store = tx.objectStore("stories");
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, ...patch }, id);
    };
  });
}
export const listStories = async () => (
  await transaction<Story[]>(["stories"], "readonly", tx => tx.objectStore("stories").getAll())
).sort((a, b) => b.updatedAt - a.updatedAt);

export const getAudio = (key: string) => read<Blob>("audio", key);
export const putAudio = (key: string, blob: Blob) => write("audio", key, blob);
export const clearAudio = () => transaction(["audio"], "readwrite", tx => tx.objectStore("audio").clear());
export async function audioBytes() {
  const blobs = await transaction<Blob[]>(["audio"], "readonly", tx => tx.objectStore("audio").getAll());
  return blobs.reduce((sum, blob) => sum + blob.size, 0);
}

export const getMixes = () => transaction<SavedMix[]>(["materials"], "readonly", tx => tx.objectStore("materials").getAll());
export const saveMix = (mix: SavedMix) => write("materials", mix.id, mix);
export const deleteMix = (id: string) => remove("materials", id);

export const getErbianSettings = async () => ({ ...DEFAULT_SETTINGS, ...await read<ErbianSettings>("settings", "preferences") });
export function saveErbianSettings(value: ErbianSettings) {
  return transaction(["settings"], "readwrite", tx => {
    const store = tx.objectStore("settings");
    store.put(value, "preferences");
    if (!value.tell) store.delete("listening-note");
  });
}
export const getWorldbook = () => read<VoiceWorldbook>("settings", "worldbook");
export const saveWorldbook = (value: VoiceWorldbook | undefined) => value ? write("settings", "worldbook", value) : remove("settings", "worldbook");

export async function storyListeningNote() {
  try {
    if (typeof indexedDB === "undefined") return undefined;
    const { tell } = await getErbianSettings();
    if (!tell) return undefined;
    const note = await read<{ title: string; at: number } | string>("settings", "listening-note");
    return typeof note === "string" ? { title: note, at: 0 } : note;
  } catch { return undefined; }
}

export function acknowledgeStoryNote(note: { title: string; at: number }) {
  return transaction(["settings"], "readwrite", tx => {
    const store = tx.objectStore("settings");
    const request = store.get("listening-note");
    request.onsuccess = () => {
      const current = request.result;
      if (current === note.title || (current?.at === note.at && current?.title === note.title)) store.delete("listening-note");
    };
  });
}

export function markStoryComplete(id: string, title: string, progress: Progress) {
  return transaction(["stories", "settings"], "readwrite", tx => {
    const stories = tx.objectStore("stories");
    const settings = tx.objectStore("settings");
    const story = stories.get(id);
    story.onsuccess = () => {
      if (!story.result) return;
      stories.put({ ...story.result, progress }, id);
      const preferences = settings.get("preferences");
      preferences.onsuccess = () => {
        if (preferences.result?.tell) {
          const clean = cleanVoiceText(title).replace(/[《》\r\n]/g, "").trim().slice(0, 120);
          settings.put({ title: clean, at: progress.at }, "listening-note");
        }
      };
    };
  });
}

export async function clearErbian() {
  await transaction(stores, "readwrite", tx => stores.forEach(name => tx.objectStore(name).clear()));
}

export type Backup = {
  format: "erbian-1";
  stories: (Omit<Story, "paragraphs"> & { paragraphs: string[] })[];
  materials: SavedMix[];
  settings: Omit<ErbianSettings, "connection" | "chatTone" | "callTone">;
  worldbook?: VoiceWorldbook;
};

export async function exportErbian(includeWorldbook: boolean) {
  const [stories, materials, prefs, worldbook] = await Promise.all([
    listStories(), getMixes(), getErbianSettings(), includeWorldbook ? getWorldbook() : undefined,
  ]);
  const { connection: _connection, chatTone: _chatTone, callTone: _callTone, ...settings } = prefs;
  const data: Backup = {
    format: "erbian-1", materials, settings, worldbook,
    stories: stories.map(({ paragraphs, ...story }) => ({
      ...story, title: cleanVoiceText(story.title), paragraphs: paragraphs.map(part => cleanVoiceText(part.clean)),
    })),
  };
  return new File([JSON.stringify(data)], "耳边备份.json", { type: "application/json" });
}

const validId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,100}$/.test(id);
const isText = (value: unknown): value is string => typeof value === "string";
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isTimer = (value: unknown): value is TimerSetting => value === "off" || value === "end" || (isTime(value) && value >= 1 && value <= 180);

export async function importErbian(file: File, prefs: ErbianSettings) {
  if (file.size > 24 * 1024 * 1024) throw new Error("备份文件太大");
  const data: Backup = JSON.parse(await file.text());
  if (data?.format !== "erbian-1" || !Array.isArray(data.stories) || !Array.isArray(data.materials)) {
    throw new Error("请选择耳边导出的备份文件");
  }
  const stories: Story[] = data.stories.map(row => {
    if (!validId(row?.id) || !isText(row.title) || !Array.isArray(row.paragraphs) || !row.paragraphs.every(isText) ||
        !["import", "written", "mixed"].includes(row.source) || !isTime(row.createdAt) || !isTime(row.updatedAt)) {
      throw new Error("备份中的故事格式有误");
    }
    const paragraphs = row.paragraphs.map(value => {
      const clean = cleanVoiceText(value);
      return { clean, spoken: clean, needsTone: true };
    }).filter(part => part.clean.trim());
    if (!paragraphs.length) throw new Error("备份中有一篇故事没有正文");
    const p = row.progress;
    const progress = p && Number.isInteger(p.index) && isTime(p.index) && isTime(p.time) && isTime(p.at) ?
      { index: p.index, time: p.time, at: p.at, finished: p.finished === true } : undefined;
    return { id: row.id, title: cleanVoiceText(row.title), paragraphs, source: row.source,
      bookended: row.bookended === true, createdAt: row.createdAt, updatedAt: row.updatedAt, favorite: row.favorite === true, draft: row.draft === true, progress };
  });
  const materials: SavedMix[] = data.materials.map(mix => {
    if (!validId(mix?.id) || !["温馨童话", "番茄"].includes(mix.style) || !Array.isArray(mix.rows) ||
        !mix.rows.every(row => isText(row?.label) && isText(row?.value) && typeof row?.locked === "boolean")) {
      throw new Error("备份中的素材格式有误");
    }
    return { id: mix.id, style: mix.style, rows: mix.rows.map(({ label, value, locked }) => ({ label, value, locked })) };
  });
  const preferences = data.settings;
  const settings: ErbianSettings = {
    ...prefs,
    voiceId: isText(preferences?.voiceId) ? preferences.voiceId.slice(0, 120) : prefs.voiceId,
    timer: isTimer(preferences?.timer) ? preferences.timer : prefs.timer,
    tell: typeof preferences?.tell === "boolean" ? preferences.tell : prefs.tell,
    bookend: typeof preferences?.bookend === "boolean" ? preferences.bookend : prefs.bookend,
    worldbookEnabled: typeof preferences?.worldbookEnabled === "boolean" ? preferences.worldbookEnabled : prefs.worldbookEnabled,
  };
  const worldbook = data.worldbook;
  if (worldbook && (!isText(worldbook.name) || !isText(worldbook.text) || worldbook.text.length > 100_000)) {
    throw new Error("备份中的语音世界书格式有误");
  }
  await transaction(["stories", "materials", "settings"], "readwrite", tx => {
    const store = tx.objectStore("stories");
    stories.forEach(story => {
      const old = store.get(story.id);
      old.onsuccess = () => {
        if (!old.result || old.result.updatedAt < story.updatedAt) store.put(story, story.id);
      };
    });
    materials.forEach(mix => tx.objectStore("materials").put(mix, mix.id));
    const options = tx.objectStore("settings");
    options.put(settings, "preferences");
    if (!settings.tell) options.delete("listening-note");
    if (worldbook) options.put({ name: worldbook.name, text: worldbook.text }, "worldbook");
  });
  return settings;
}
