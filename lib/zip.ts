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

const UTF8_FLAG = 0x0800;
const encoder = new TextEncoder();

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return crc >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

type ZipEntry = { name: string; text: string } | { name: string; bytes: Uint8Array };

export function zipStore(files: readonly ZipEntry[]): ArrayBuffer {
  const entries = files.map(file => {
    const path = encoder.encode(file.name);
    const data = "text" in file ? encoder.encode(file.text) : file.bytes;
    return { path, data, crc: crc32(data) };
  });
  const centralOffset = entries.reduce((size, { path, data }) => size + 30 + path.length + data.length, 0);
  const centralSize = entries.reduce((size, { path }) => size + 46 + path.length, 0);
  const buffer = new ArrayBuffer(centralOffset + centralSize + 22);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const u16 = (offset: number, value: number) => view.setUint16(offset, value, true);
  const u32 = (offset: number, value: number) => view.setUint32(offset, value, true);

  let local = 0;
  let central = centralOffset;
  for (const { path, data, crc } of entries) {
    // Local file header，压缩方法与时间字段使用缓冲区默认的零。
    u32(local, 0x04034b50);
    u16(local + 4, 20);
    u16(local + 6, UTF8_FLAG);
    u16(local + 12, 0x0021); // DOS 日期 1980-01-01
    u32(local + 14, crc);
    u32(local + 18, data.length);
    u32(local + 22, data.length);
    u16(local + 26, path.length);
    bytes.set(path, local + 30);
    bytes.set(data, local + 30 + path.length);

    // Central directory file header。
    u32(central, 0x02014b50);
    u16(central + 4, 20);
    u16(central + 6, 20);
    u16(central + 8, UTF8_FLAG);
    u16(central + 14, 0x0021);
    u32(central + 16, crc);
    u32(central + 20, data.length);
    u32(central + 24, data.length);
    u16(central + 28, path.length);
    u32(central + 42, local);
    bytes.set(path, central + 46);

    local += 30 + path.length + data.length;
    central += 46 + path.length;
  }

  // End of central directory，单磁盘、无归档注释。
  u32(central, 0x06054b50);
  u16(central + 8, entries.length);
  u16(central + 10, entries.length);
  u32(central + 12, centralSize);
  u32(central + 16, centralOffset);
  return buffer;
}
