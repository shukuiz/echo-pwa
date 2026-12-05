export type ImageVariant = "original" | "still";
export type ImageInfo = { size: number; type: string };
export type ImageBytes = { bytes: ArrayBuffer; type: string };
export type StickerMedia = { id: string; image?: ImageInfo; preview?: ImageInfo; mediaRevision?: number; error?: string };
type LegacyMedia = StickerMedia & { blob?: Blob; still?: Blob };
type State = { stickers: StickerMedia[] };
type LegacyState = { stickers: LegacyMedia[] };

export const imageKey = (id: string, variant: ImageVariant) => [id, variant];
export const imageInfo = ({ bytes, type }: ImageBytes): ImageInfo => ({ size: bytes.byteLength, type });

export async function readImageBytes(blob: Blob): Promise<ImageBytes> {
  const bytes = await blob.arrayBuffer();
  if (!bytes.byteLength) throw new Error("图片是空的");
  return { bytes, type: blob.type };
}

function transactionDone(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("无法保存表情"));
  });
}

function resultOf<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readState(db: IDBDatabase) {
  return resultOf(db.transaction("library").objectStore("library").get("state"));
}

export async function migrateStickerMedia(
  item: LegacyMedia,
  save: (variant: ImageVariant, image: ImageBytes) => Promise<void>,
  readStaged?: (variant: ImageVariant) => Promise<ImageInfo | undefined>,
) {
  const { blob, still, ...metadata } = item;
  const convert = async (variant: ImageVariant, source?: Blob) => {
    if (!source) return undefined;
    const data = await readImageBytes(source).catch(() => undefined);
    if (!data) return readStaged?.(variant);
    await save(variant, data);
    return imageInfo(data);
  };
  const image = await convert("original", blob);
  const preview = await convert("still", still);
  return { ...metadata, image, preview, error: image ? undefined : "加载失败" };
}

async function migrateDatabase(db: IDBDatabase) {
  const legacy: (LegacyState & { byteStorage?: boolean }) | undefined = await readState(db);
  if (!legacy || legacy.byteStorage) return;
  // Blob conversion is asynchronous on Safari. Stage bytes in separate transactions
  // and leave the original snapshot intact until every recoverable image is saved.
  const stickers: StickerMedia[] = [];
  for (const item of legacy.stickers) {
    stickers.push(await migrateStickerMedia(item, async (variant, data) => {
      const tx = db.transaction(["library", "images"], "readwrite");
      const done = transactionDone(tx);
      // The key also serializes competing upgrades from other tabs. A later
      // migration must not overwrite bytes already repaired by a running tab.
      const store = tx.objectStore("images");
      const key = imageKey(item.id, variant);
      const state = tx.objectStore("library").get("state");
      state.onsuccess = () => {
        if (state.result?.byteStorage) return;
        const existing = store.getKey(key);
        existing.onsuccess = () => { if (!existing.result) store.put(data, key); };
      };
      await done;
    }, async (variant) => {
      const staged = await readBytes(db, item.id, variant);
      return staged && imageInfo(staged);
    }));
  }
  const tx = db.transaction("library", "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore("library");
  const state = store.get("state");
  state.onsuccess = () => {
    if (!state.result?.byteStorage) store.put({ ...legacy, stickers, byteStorage: true }, "state");
  };
  await done;
}

let opened: Promise<IDBDatabase> | undefined;

function open() {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("echo-stickers", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("library")) db.createObjectStore("library");
      db.createObjectStore("images");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).then(async (db) => {
    const close = () => { db.close(); opened = undefined; };
    db.onversionchange = db.onclose = close;
    try {
      await migrateDatabase(db);
      return db;
    } catch (error) {
      close();
      throw error;
    }
  }).catch((error) => { opened = undefined; throw error; });
  return opened;
}

export async function readStickerState<T>() {
  return await readState(await open()) as T | undefined;
}

function readBytes(db: IDBDatabase, id: string, variant: ImageVariant): Promise<ImageBytes | undefined> {
  return resultOf(db.transaction("images").objectStore("images").get(imageKey(id, variant)));
}

export async function readStickerBlob(id: string, variant: ImageVariant = "original") {
  const data = await readBytes(await open(), id, variant);
  return data?.bytes.byteLength ? new Blob([data.bytes], { type: data.type }) : undefined;
}

export type ImageWrite = { id: string; original: ImageBytes; still?: ImageBytes };

export async function writeStickerState<T extends State>(
  defaults: (state?: T) => T,
  change: (state: T, save: (images: ImageWrite) => void) => T,
  media = false,
) {
  const db = await open();
  const tx = db.transaction(media ? ["library", "images"] : ["library"], "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore("library");
  const request = store.get("state");
  let next: T;
  let failure: unknown;
  request.onsuccess = () => {
    try {
      const previous = defaults(request.result);
      const images = media ? tx.objectStore("images") : undefined;
      next = change(previous, ({ id, original, still }) => {
        if (!images) throw new Error("图片需要单独保存");
        images.put(original, imageKey(id, "original"));
        if (still) images.put(still, imageKey(id, "still"));
        else images.delete(imageKey(id, "still"));
      });
      if (images) {
        const retained = new Set(next.stickers.map(({ id }) => id));
        for (const { id } of previous.stickers) {
          if (retained.has(id)) continue;
          images.delete(imageKey(id, "original"));
          images.delete(imageKey(id, "still"));
        }
      }
      store.put({ ...next, byteStorage: true }, "state");
    } catch (error) {
      failure = error;
      tx.abort();
    }
  };
  await done.catch((error) => { throw failure ?? error; });
  return next!;
}

export async function recoverStickerImage(
  readLocal: () => Promise<Blob | undefined>,
  download: () => Promise<Blob | undefined>,
  readBackup: () => Promise<Blob | undefined>,
  display: (image: Blob) => Promise<boolean>,
  active: () => boolean,
) {
  for (const load of [readLocal, download, readBackup]) {
    if (!active()) return false;
    const image = await load().catch(() => undefined);
    if (active() && image && await display(image)) return true;
  }
  return false;
}
