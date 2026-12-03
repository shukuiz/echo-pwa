export const fileExtension = (name: string) => /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
const documentTypes = new Set(["txt", "md", "markdown", "docx", "doc", "csv", "json", "log", "yml", "yaml", "html", "htm", "xml", "srt", "vtt", "js", "jsx", "ts", "tsx", "py", "sh", "css"]);
const imageTypes = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp", "svg", "ico", "heic", "heif"]);

export function fileCardKind(name: string) {
  const ext = fileExtension(name);
  if (ext === "zip") return { ext, preview: undefined, label: "ZIP 压缩包" } as const;
  if (ext === "m4a") return { ext, preview: "audio", label: "M4A 音频" } as const;
  if (ext === "pdf") return { ext, preview: "pdf", label: "PDF 文档" } as const;
  if (imageTypes.has(ext)) return { ext, preview: "image", label: (ext === "jpeg" ? "JPG" : ext.toUpperCase()) + " 图片" } as const;
  return { ext, preview: documentTypes.has(ext) ? "text" as const : undefined, label: ext ? ext.toUpperCase() + " 文件" : "文件" };
}

export function fileNameParts(name: string) {
  const extension = /\.[^.\/]+$/.exec(name)?.[0] ?? "";
  const stem = Array.from(extension ? name.slice(0, -extension.length) : name);
  const tail = stem.length > 10 ? stem.splice(-4).join("") : "";
  return { head: stem.join(""), tail: tail + extension };
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 ** 2).toFixed(1) + " MB";
}

export async function collectDownload(stream: ReadableStream<Uint8Array>, signal: AbortSignal, progress: (bytes: number) => void, type: string) {
  signal.throwIfAborted();
  const reader = stream.getReader();
  const chunks: ArrayBuffer[] = [];
  let bytes = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) return new Blob(chunks, { type });
      chunks.push(new Uint8Array(value).buffer);
      bytes += value.byteLength;
      progress(bytes);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
