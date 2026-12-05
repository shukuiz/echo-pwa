import type { AlbumItem } from "./api";

const MAX_BYTES = 3 * 1024 * 1024;
export const blobDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export async function resizeAlbumUpload(file: File) {
  const src = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.floor(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.floor(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("图片处理失败");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.78, 0.64, 0.45, 0.28]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= MAX_BYTES) return blobDataUrl(blob);
    }
    throw new Error("图片仍超过 3MB，请试试另一张");
  } finally {
    URL.revokeObjectURL(src);
    canvas.width = canvas.height = 1;
  }
}

export async function loadPhonePhoto(src: string, title: string, signal?: AbortSignal) {
  const res = await fetch(src, { signal });
  if (!res.ok) throw new Error("图片暂时不可用");
  const blob = await res.blob();
  const ext = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png";
  return new File([blob], `${title.replace(/[/\\]/g, "-") || "相册图片"}.${ext}`, { type: blob.type });
}

export async function savePhonePhotos(files: File[]) {
  if (navigator.canShare?.({ files })) {
    await navigator.share({ files });
    return;
  }
  files.forEach(downloadPhonePhoto);
}

export function downloadPhonePhoto(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function albumSource(item: AlbumItem) {
  const date = new Date(item.at).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
  if (item.source === "lehui") return ["乐会", item.title, date].filter(Boolean).join(" · ");
  if (item.source === "chat-shot") return ["聊天截图", date, item.chat && `${item.chat.count} 条`].filter(Boolean).join(" · ");
  return `${item.who === "mine" ? "我加的图" : "祂存的"} · ${date}`;
}

export function albumDay(at: number, now = new Date()) {
  const date = new Date(at);
  if (date.toDateString() === now.toDateString()) return "今天";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return date.toLocaleDateString("zh-CN", { ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), month: "long", day: "numeric" });
}
