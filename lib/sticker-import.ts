import { stickerMetadata, type MetadataFields, type StickerMetadata } from "./sticker-metadata";
import { zipEntries } from "./zip";

const imageExt = /\.(?:apng|avif|gif|heic|heif|jpe?g|png|webp|bmp|ico)(?:$|[?#])/i;
const MAX_IMAGE = 16 * 1024 * 1024;
export type Candidate = StickerMetadata & { url?: string; blob?: Blob; still?: Blob; hash?: string; error?: string };
type Source = StickerMetadata & { url?: string; blob?: Blob };
const manifestExt = /\.(?:json|txt|md|markdown|csv|html?)$/i;

export function extractImageLinks(input: string, format = ""): string[] {
  const links = new Set<string>();
  const scan = (text: string, all = false) => {
    const decoded = text.replace(/&amp;/gi, "&").replace(/&#(?:38|x26);/gi, "&").replace(/[,;](?=https?:\/\/)/gi, " ");
    for (const match of decoded.matchAll(/https?:\/\/[^\s<>"'`\[\]|]+/gi)) {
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

function filenameMetadata(path: string) {
  let name = path.split(/[?#]/)[0].split("/").pop() || "";
  try { name = decodeURIComponent(name); } catch {}
  return stickerMetadata({}, name.replace(imageExt, ""));
}

export const stickerName = (path: string) => filenameMetadata(path).name;

export function decodeStickerImage(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 23_000_000) throw new Error("表情文件损坏");
  const matched = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([a-z0-9+/=]+)$/i.exec(value);
  if (!matched) throw new Error("表情文件里的图片格式不支持");
  return new Blob([Uint8Array.from(atob(matched[2]), (c) => c.charCodeAt(0))], { type: matched[1] });
}

function sourceUrl(path: string) {
  return /^https?:\/\//i.test(path) ? extractImageLinks(path)[0] : undefined;
}

type ManifestItem = { path: string; fields: MetadataFields };
const isReference = (value: string) => /^(?:https?:\/\/|data:image\/)/i.test(value) || imageExt.test(value);

function manifestItems(text: string, format = ""): ManifestItem[] {
  const found: ManifestItem[] = [];
  function add(path: string, fields: MetadataFields) {
    if (isReference(path)) found.push({ path, fields });
  }
  function walk(value: unknown, key = "", depth = 0) {
    if (depth > 24 || found.length >= 1500) return;
    if (typeof value === "string") {
      if (isReference(key)) add(key, { name: value });
      else if (isReference(value)) add(value, key ? { name: key } : {});
      return;
    }
    if (Array.isArray(value)) {
      const [first, second, tags] = value;
      if (value.length <= 3 && typeof first === "string" && typeof second === "string" && isReference(first) !== isReference(second)) {
        const [path, name] = isReference(first) ? [first, second] : [second, first];
        add(path, { name, tags });
      } else if (isReference(key) && value.every((item) => typeof item === "string")) add(key, { tags: value });
      else for (const child of value) walk(child, "", depth + 1);
      return;
    }
    if (!value || typeof value !== "object") {
      if (isReference(key)) add(key, {});
      return;
    }
    const item = value as MetadataFields;
    const path = [item.url, item.src, item.path, item.filename, item.fileName, item.file, item.imageUrl, item.image, item.uri, key]
      .find((entry): entry is string => typeof entry === "string" && isReference(entry));
    if (path) add(path, { ...item, name: item.name ?? item.label ?? item.title ?? (key && !isReference(key) ? key : undefined) });
    else for (const [label, child] of Object.entries(item)) walk(child, label, depth + 1);
  }

  if (format === "json" || /^\s*[[{]/.test(text)) {
    try { walk(JSON.parse(text)); return found; } catch { /* Loose text can still contain image links. */ }
  }
  const csv = format === "csv" || /^\s*(?:name|url|path|filename),/i.test(text);
  const lines = text.split(/\r?\n/);
  if (csv) {
    const columns = (line: string) => Array.from(line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g), (m) => (m[1]?.replace(/""/g, '"') ?? m[2]).trim());
    const header = columns(lines[0]).map((name) => name.toLowerCase());
    if (header.some((name) => ["url", "src", "file", "filename", "path", "image"].includes(name))) {
      for (const line of lines.slice(1)) walk(Object.fromEntries(columns(line).map((value, index) => [header[index], value])));
      return found;
    }
  }
  for (const line of lines) {
    const markdown = /!?\[([^\]]*)\]\((https?:\/\/[^\s)]+|[^\s)]+\.[a-z]{3,5})\)/gi;
    for (const [, label, path] of line.matchAll(markdown)) add(path, { name: label });
    if (line.includes("<") || markdown.test(line)) continue;
    const links = extractImageLinks(line);
    if (links.length === 1) {
      const raw = line.match(/https?:\/\/[^\s<>"'|]+/i)?.[0];
      if (raw) add(links[0], { name: line.replace(raw, "").replace(/^[\s,;:：|]+|[\s,;:：|]+$/gu, "") || undefined });
    }
    const relative = /^\s*(.+?\.[a-z]{3,5})\s*[:：=\t]\s*(.+)$/i.exec(line);
    if (relative && !/^https?:/i.test(relative[1])) add(relative[1], { name: relative[2] });
  }
  if (/<(?:img|a)\b/i.test(text)) {
    for (const match of text.matchAll(/<img\b[^>]*>|<a\b[^>]*>[\s\S]*?<\/a>/gi)) {
      const tag = match[0].split(">")[0];
      const attr = (key: string) => new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find(Boolean);
      const path = attr("src") || attr("href");
      if (path) add(path.replace(/^\/\//, "https://"), {
        name: attr("alt") || attr("title") || match[0].replace(/<[^>]*>/g, "").trim() || undefined,
        tags: attr("data-tags"),
      });
    }
  }
  return found;
}

function withMetadata(base: StickerMetadata, fields: MetadataFields) {
  const meta = stickerMetadata(fields, "", typeof fields.name === "string");
  return { ...base, ...meta, name: meta.name || base.name,
    tags: [...new Set([...base.tags, ...meta.tags])].slice(0, 12),
    manualName: meta.manualName || base.manualName, manualTags: meta.manualTags || base.manualTags };
}

export function linkSources(text: string, format?: string): Source[] {
  const urls = new Map<string, Source>();
  const embedded: Source[] = [];
  for (const { path, fields } of manifestItems(text, format)) {
    const url = sourceUrl(path);
    if (url) urls.set(url, { url, ...withMetadata(urls.get(url) || filenameMetadata(url), fields) });
    else if (path.startsWith("data:image/")) {
      const blob = decodeStickerImage(path);
      if (blob) embedded.push({ blob, ...withMetadata({ name: "", tags: [] }, fields) });
    }
  }
  for (const url of extractImageLinks(text, format)) {
    if (!urls.has(url)) urls.set(url, { url, ...filenameMetadata(url) });
  }
  return [...urls.values(), ...embedded];
}

async function folderSources(entries: { name: string; blob: Blob }[]) {
  const local = new Map(entries.filter(({ name, blob }) => imageExt.test(name) && blob.size > 0)
    .map(({ name, blob }): [string, Source] => [name, { ...filenameMetadata(name), blob }]));
  const linked: Source[] = [];
  for (const { name, blob } of entries) {
    if (!manifestExt.test(name)) continue;
    if (blob.size > 4 * 1024 * 1024) throw new Error("链接清单太大");
    const text = await blob.text();
    const format = name.split(".").pop()?.toLowerCase();
    const folder = name.slice(0, name.lastIndexOf("/") + 1);
    for (const { path, fields } of manifestItems(text, format)) {
      const relative = path.replace(/^\.\//, "").replaceAll("\\", "/");
      const key = local.has(folder + relative) ? folder + relative : relative;
      const image = local.get(key);
      if (image) local.set(key, { ...image, ...withMetadata(image, fields) });
    }
    linked.push(...linkSources(text, format));
  }
  return [...local.values(), ...linked];
}

export async function filesSources(files: File[]): Promise<Source[]> {
  const loose = [];
  const sources = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const entries = await zipEntries(file, (name) => imageExt.test(name) || manifestExt.test(name));
      sources.push(...await folderSources(entries));
    } else {
      const path = file.webkitRelativePath || file.name;
      if (file.type.startsWith("image/") && !imageExt.test(path)) sources.push({ ...filenameMetadata(path), blob: file });
      else if (imageExt.test(path) || manifestExt.test(path)) loose.push({ name: path, blob: file });
      else if (file.size <= 4 * 1024 * 1024) sources.push(...linkSources(await file.text()));
    }
  }
  return [...sources, ...await folderSources(loose)];
}

export const fileSources = (file: File) => filesSources([file]);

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

async function resizeBlob(blob: Blob, white = false, maxSize = 512, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const image = new Image();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error("无法解码图片"));
      abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      timeout = setTimeout(fail, 8000);
      image.onload = () => resolve();
      image.onerror = fail;
      image.src = url;
    });
    return await resized(image, white, maxSize);
  } finally {
    clearTimeout(timeout);
    if (abort) signal?.removeEventListener("abort", abort);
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

export async function prepareStickerImage(blob: Blob, signal?: AbortSignal) {
  if (!blob.size || blob.size > MAX_IMAGE) throw new Error("图片太大或为空");
  const header = new TextDecoder().decode(await blob.slice(0, 6).arrayBuffer());
  const gif = header === "GIF87a" || header === "GIF89a";
  if (/svg|html/i.test(blob.type)) throw new Error("图片格式不支持");
  const original = gif ? blob.slice(0, blob.size, "image/gif") : blob;
  const still = await resizeBlob(original, false, 512, signal);
  return gif ? { blob: original, still } : { blob: still };
}

export async function downloadSticker(url: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 9000);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
    if (!response.ok || Number(response.headers.get("content-length")) > MAX_IMAGE) throw new Error("加载失败");
    const blob = await response.blob();
    if (blob.size > MAX_IMAGE) throw new Error("图片太大");
    return blob;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export async function prepareCandidates(sources: Source[], known: readonly { url?: string; hash?: string; image?: unknown; error?: string }[]) {
  const queue = uniqueStickers(sources, known.filter((item) => item.image && !item.error));
  const result: Candidate[] = [];
  for (let i = 0; i < queue.length; i += 3) {
    result.push(...await Promise.all(queue.slice(i, i + 3).map(async (source) => {
      const { blob, url, ...metadata } = source;
      try {
        const raw = blob || await downloadSticker(url!).catch(() => downloadSticker(url!));
        const image = await prepareStickerImage(raw);
        const hash = await sha256(raw);
        return { ...metadata, url, ...image, hash };
      } catch { return { ...metadata, url, error: "加载失败" }; }
    })));
  }
  return uniqueStickers(result, known.filter((item) => item.image && !item.error));
}

export function blobDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function forRecognition(blob: Blob, signal?: AbortSignal) {
  return blobDataUrl(await resizeBlob(blob, true, 512, signal));
}
