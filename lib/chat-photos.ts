import { downscale, getBlob, putBlob } from "./idb";
import { blobDataUrl } from "./album";

export const chatPhotoKey = (id: string, index: number) => `chat-photo:${id}:${index}`;
export async function keepChatPhotos(id: string, photos: readonly string[]) {
  await Promise.all(photos.map(async (src, index) => {
    const blob = await fetch(src).then(response => response.blob());
    await putBlob(chatPhotoKey(id, index), await downscale(blob, 360, 0.85));
  }));
}

export async function loadChatPhoto(id: string, index: number) {
  const blob = await getBlob(chatPhotoKey(id, index));
  return blob ? blobDataUrl(blob) : undefined;
}
