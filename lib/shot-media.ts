import { albumFileUrl } from "./api";
import { blobDataUrl } from "./album";
import { loadChatPhoto } from "./chat-photos";
import { readyStickerLibrary } from "./stickers";
import { parseStickerMarkers, stickerKey } from "./sticker-contract";
import { readStickerBlob } from "./sticker-storage";
import { mailApi, type Letter } from "./mail";
import type { Msg } from "./model";

export type ShotMedia = {
  images: string[];
  cover?: string;
  expression: { text: string; sticker?: string; name?: string };
  letters: Record<string, Letter | null>;
};

export async function shotImage(src?: string, limit = 0): Promise<string | undefined> {
  if (!src) return;
  try {
    const url = src.startsWith("data:") ? src : await blobDataUrl(await fetch(src, {
      signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(5500) : undefined,
    }).then(res => {
      if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) throw new Error("图片不可用");
      return res.blob();
    }));
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = limit ? Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight)) : 1;
    if (ratio === 1 && !/^data:image\/(gif|svg\+xml)/.test(url)) return url;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const still = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 1;
    return still;
  } catch { return undefined; }
}

export async function prepareShotMedia(messages: readonly Msg[]) {
  const library = await readyStickerLibrary();
  const stickers = new Map<string, Promise<string | undefined>>();
  const letters = new Map<string, Promise<Letter | null>>();
  const result = new Map<string, ShotMedia>();
  // Keep IDB and image decoding bounded when the selection covers an entire window.
  for (const message of messages) {
    const parsed = message.role === "echo" ? parseStickerMarkers(message.text) : { text: message.text, name: "" };
    const marker = message.expression || parsed.name;
    const localId = message.sticker === false ? undefined : library.messages[message.id] || message.stickerLabel?.id;
    const item = localId ? library.stickers.find(s => s.id === localId)
      : marker ? library.stickers.find(s => s.id === marker || stickerKey(s.name) === stickerKey(marker)) : undefined;
    let sticker: string | undefined;
    if (item || localId) {
      const id = item?.id || localId!;
      if (!stickers.has(id)) stickers.set(id, (async () => {
        const blob = await readStickerBlob(id, "still").catch(() => undefined) || await readStickerBlob(id).catch(() => undefined);
        return shotImage(blob ? await blobDataUrl(blob) : item?.url, 240);
      })());
      sticker = await stickers.get(id);
    }
    const name = item?.name || message.stickerLabel?.name || marker || (message.sticker ? "未命名表情" : undefined);
    const sources = message.images || await Promise.all(Array.from({ length: message.imageCount ?? 0 }, (_, i) => loadChatPhoto(message.id, i)));
    const picture = message.album?.picture;
    const images = (await Promise.all((picture ? [albumFileUrl(picture.id), ...sources] : sources).map(src => shotImage(src, 280))))
      .filter((src): src is string => !!src);
    const refs: ShotMedia["letters"] = {};
    for (const id of message.letterIds || []) {
      if (!letters.has(id)) letters.set(id, mailApi.get(id).catch(() => null));
      refs[id] = await letters.get(id) ?? null;
    }
    const cover = message.card?.type === "song" ? await shotImage(message.card.cover, 200) : undefined;
    result.set(message.id, { images, cover, expression: { text: parsed.text, name, sticker }, letters: refs });
  }
  return result;
}
