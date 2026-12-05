import { zipEntries } from "./zip";

const imageExt = /\.(?:apng|avif|gif|heic|heif|jpe?g|png|webp|bmp|ico)(?:$|[?#])/i;
const MAX_IMAGE = 16 * 1024 * 1024;
export type Candidate = { name: string; url?: string; blob?: Blob; still?: Blob; hash?: string; error?: string };
type Source = { name: string; url?: string; blob?: Blob };

export function extractImageLinks(input: string, format = ""): string[] {
  const links = new Set<string>();
  const scan = (text: string, all = false) => {
    const decoded = text.replace(/&amp;/gi, "&").replace(/&#(?:38|x26);/gi, "&").replace(/[,;](?=https?:\/\/)/gi, " ");
    for (const match of decoded.matchAll(/https?:\/\/[^\s<>"'`\[\]]+/gi)) {
      let raw = match[0].replace(/[,.;，。]+$/u, "");
      while (raw.endsWith(")") && raw.split(")").length > raw.split("(").length) raw = raw.slice(0, -1);
      try {
        const url = new URL(raw);
        if (url.username || url.password) continue;
        if (!all && !imageExt.test(raw) && !/(?:image|img|cdn|media|gif|sticker)/i.test(url.hostname + url.pathname)) continue;
        url.hash = "";
        links.add(url.href);
      } catch {}
    }
  };
  if (format === "json" || /^\s*[[{]/.test(input)) {
    try {
      const stack: unknown[] = [JSON.parse(input)];
      while (stack.length) {
        const value = stack.pop();
        if (typeof value === "string") scan(value, /^\s*https?:\/\/\S+\s*$/.test(value));
        else if (value && typeof value === "object") {
          const children = Object.values(value);
          for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
        }
      }
      return [...links];
    } catch { /* Pasted or malformed JSON can still contain a URL. */ }
  }
  if (format === "html" || format === "htm" || /<(img|a)\b/i.test(input)) {
    for (const tag of input.matchAll(/<(img|a)\b[^>]*>/gi)) {
      const key = tag[1].toLowerCase() === "img" ? "src" : "href";
      const value = new RegExp(`(?:^|\\s)${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag[0]);
      if (value) scan((value[1] || value[2] || value[3]).replace(/^\/\//, "https://"), true);
    }
  }
  scan(input, /^\s*https?:\/\/\S+\s*$/.test(input));
  return [...links];
}

export function stickerName(path: string) {
  let name = path.split(/[?#]/)[0].split("/").pop() || "";
  try { name = decodeURIComponent(name); } catch {}
  name = name.replace(/\.[a-z\d]{2,5}$/i, "").replace(/[_-]+/g, " ").trim();
  return /^(?:(?:img|image|dsc|pxl|screenshot|giphy|tenor|sticker|photo)\s*\d*|[\da-f]{12,}|\d+)$/i.test(name) ? "" : name.slice(0, 50);
}

export const linkSources = (text: string, format?: string) => extractImageLinks(text, format).map((url) => ({ url, name: stickerName(url) }));

export async function fileSources(file: File): Promise<Source[]> {
  if (/\.zip$/i.test(file.name)) {
    const entries = await zipEntries(file, (name) => imageExt.test(name));
    return entries.filter(({ blob }) => blob.size > 0).map(({ name, blob }) => ({ name: stickerName(name), blob }));
  }
  if (file.type.startsWith("image/") || imageExt.test(file.name)) return [{ name: stickerName(file.name), blob: file }];
  if (file.size > 4 * 1024 * 1024) throw new Error("链接清单太大");
  return linkSources(await file.text(), file.name.split(".").pop()?.toLowerCase());
}

export async function sha256(raw: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await raw.arrayBuffer()));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function uniqueStickers<T extends { url?: string; hash?: string }>(items: T[], known: readonly { url?: string; hash?: string }[] = []): T[] {
  const urls = new Set(known.map((item) => item.url).filter(Boolean));
  const hashes = new Set(known.map((item) => item.hash).filter(Boolean));
  return items.filter((item) => {
    const duplicate = (item.url && urls.has(item.url)) || (item.hash && hashes.has(item.hash));
    if (duplicate) return false;
    if (item.url) urls.add(item.url);
    if (item.hash) hashes.add(item.hash);
    return true;
  });
}

async function resizeBlob(blob: Blob, white = false, maxSize = 512) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error("无法解码图片"));
      timeout = setTimeout(fail, 8000);
      image.onload = () => resolve();
      image.onerror = fail;
      image.src = url;
    });
    return await resized(image, white, maxSize);
  } finally {
    clearTimeout(timeout);
    image.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

async function resized(image: HTMLImageElement, white = false, maxSize = 512) {
  const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法压缩图片");
  if (white) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("无法压缩图片")), white ? "image/jpeg" : "image/webp", 0.9));
}

export async function prepareStickerImage(blob: Blob) {
  if (!blob.size || blob.size > MAX_IMAGE) throw new Error("图片太大或为空");
  const header = new TextDecoder().decode(await blob.slice(0, 6).arrayBuffer());
  const gif = header === "GIF87a" || header === "GIF89a";
  if (/svg|html/i.test(blob.type)) throw new Error("图片格式不支持");
  const original = gif ? blob.slice(0, blob.size, "image/gif") : blob;
  const still = await resizeBlob(original);
  return gif ? { blob: original, still } : { blob: still };
}

export async function downloadSticker(url: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
    if (!response.ok || Number(response.headers.get("content-length")) > MAX_IMAGE) throw new Error("加载失败");
    return await response.blob();
  } finally {
    clearTimeout(timeout);
  }
}

export async function prepareCandidates(sources: Source[], known: readonly { url?: string; hash?: string; image?: unknown }[]) {
  const queue = uniqueStickers(sources, known.filter((item) => item.image));
  const result: Candidate[] = [];
  for (let i = 0; i < queue.length; i += 3) {
    result.push(...await Promise.all(queue.slice(i, i + 3).map(async (source) => {
      const { name, url } = source;
      try {
        const raw = source.blob || await downloadSticker(url!).catch(() => downloadSticker(url!));
        const image = await prepareStickerImage(raw);
        const hash = await sha256(raw);
        return { name, url, ...image, hash };
      } catch { return { name, url, error: "加载失败" }; }
    })));
  }
  return uniqueStickers(result, known.filter((item) => item.image));
}

export function blobDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function forRecognition(blob: Blob) {
  return blobDataUrl(await resizeBlob(blob, true));
}


/** Canvas uses the default image (the first frame for GIF) for animated sources. */
export async function stickerImageForChat(blob: Blob) {
  const still = await resizeBlob(blob, false, 384);
  if (still.size > 420_000) return undefined;
  return blobDataUrl(still);
}
