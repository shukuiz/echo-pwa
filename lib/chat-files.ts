import { getBlob, putBlob } from "./idb";

/** 发附件时把抽出来的文字存一份在本机，刷新后还能点开看 */
export async function keepFileText(key: string, text: string) {
  if (!text) return;
  try {
    await putBlob(key, new Blob([text], { type: "text/plain;charset=utf-8" }));
  } catch {}
}

export async function loadFileText(key: string): Promise<string> {
  try {
    const blob = await getBlob(key);
    return blob ? await blob.text() : "";
  } catch {
    return "";
  }
}

export const fileKey = (msgId: string, i: number) => `file:${msgId}:${i}`;

export const fileBlobKey = (key: string) => key + ":original";

