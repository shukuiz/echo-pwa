import { api } from "@/lib/api";
import { fileCardKind } from "@/lib/file-card";
import { putBlob } from "@/lib/idb";
import type { ChatFile } from "@/lib/model";
import { fileBlobKey, fileKey, keepFileText } from "@/lib/chat-files";

/** 把选中的图片压到长边 ≤1280、JPEG 0.78，返回 dataURL；手机大图直接发会卡、也容易超限 */
export function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("image"));
      img.onload = () => {
        const max = 1280;
        let { width, height } = img;
        if (width > max || height > max) {
          const r = Math.min(max / width, max / height);
          width = Math.round(width * r);
          height = Math.round(height * r);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("ctx"));
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}
const fileToBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onerror = () => reject(new Error("read"));
  r.onload = () => resolve(String(r.result || ""));
  r.readAsDataURL(f);
});

export type PendingFile = ChatFile & { original: File };

export async function prepareChatFile(f: File, toast: (message: string) => void): Promise<PendingFile> {
  if (f.size > 64 * 1024 * 1024) throw new Error(`${f.name} 超过 64 MB`);
  const { preview } = fileCardKind(f.name);
  let attachment: PendingFile = { name: f.name, chars: 0, text: "", bytes: f.size, original: f };
  if ((preview === "text" || preview === "pdf") && f.size <= 3 * 1024 * 1024) {
    try {
      const out = await api.extractFile(f.name, f.type, await fileToBase64(f));
      attachment = { ...attachment, name: out.name, chars: out.chars, text: out.text };
      if (out.truncated) toast(`${f.name} 太长，只读了前 20 万字`);
    } catch (err) {
      if (preview === "text") {
        throw new Error((err as Error).message || `${f.name} 读不了`);
      }
    }
  }
  return attachment;
}

export function keepChatAttachments(id: string, files: PendingFile[], toast: (message: string) => void) {
  files.forEach((file, index) => {
    const key = fileKey(id, index);
    void keepFileText(key, file.text);
    void putBlob(fileBlobKey(key), file.original).catch(() => toast(`「${file.name}」原文件没能保存在这台设备`));
  });
}
