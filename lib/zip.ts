// Read the ZIP central directory so both ordinary and data-descriptor archives work.
export async function zipEntries(file: Blob, accept: (name: string) => boolean, limit = 128 * 1024 * 1024) {
  if (file.size > limit) throw new Error("压缩包太大");
  const bytes = await file.arrayBuffer();
  const view = new DataView(bytes);
  const entries: { name: string; blob: Blob }[] = [];
  let end = bytes.byteLength - 22;
  for (; end >= Math.max(0, bytes.byteLength - 65557); end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.byteLength) break;
  }
  if (end < Math.max(0, bytes.byteLength - 65557)) throw new Error("无法读取 ZIP");
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  let total = 0;
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new Error("ZIP 目录损坏");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.slice(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (name.startsWith("__MACOSX/") || !accept(name)) continue;
    total += size;
    if (total > limit || entries.length >= 1500) throw new Error("压缩包解开后太大");
    if (flags & 1 || local + 30 > end || view.getUint32(local, true) !== 0x04034b50) throw new Error("ZIP 已加密或损坏");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compressed > end) throw new Error("ZIP 文件数据损坏");
    const payload = new Blob([bytes.slice(start, start + compressed)]);
    if (method === 0 && payload.size === size) { entries.push({ name, blob: payload }); continue; }
    if (method !== 8) throw new Error("ZIP 压缩格式不支持");
    const reader = payload.stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat)).getReader();
    const chunks: Uint8Array[] = [];
    let actual = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        actual += value.byteLength;
        if (actual > size) throw new Error("ZIP 文件大小异常");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (actual !== size) throw new Error("ZIP 文件数据损坏");
    entries.push({ name, blob: new Blob(chunks) });
  }
  return entries;
}
