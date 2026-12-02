import { musicText } from "./music-data";

type Tags = { title?: string; artist?: string; cover?: Blob };
const TAG_LIMIT = 12 * 1024 * 1024;
const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const u32 = (b: Uint8Array, i: number) => b[i] * 0x1000000 + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const syncsafe = (b: Uint8Array, i: number) => ((b[i] & 127) << 21) | ((b[i + 1] & 127) << 14) | ((b[i + 2] & 127) << 7) | (b[i + 3] & 127);
const bytes = async (file: Blob, start: number, end: number) => new Uint8Array(await file.slice(start, end).arrayBuffer());

function tagText(value: Uint8Array, encoding = 3) {
  if (encoding === 0) {
    // ID3v1/v2 的 ISO-8859-1 文本经常实际用本地编码写入；优先保留合法 UTF-8。
    try { return musicText(new TextDecoder("utf-8", { fatal: true }).decode(value).split("\0")[0]); } catch {}
  }
  const label = ["iso-8859-1", value[0] === 0xfe && value[1] === 0xff ? "utf-16be" : "utf-16le", "utf-16be", "utf-8"][encoding];
  return label ? musicText(new TextDecoder(label).decode(value).split("\0")[0]) : "";
}

function deUnsync(value: Uint8Array) {
  const out = new Uint8Array(value.length);
  let end = 0;
  for (let i = 0; i < value.length; i++) {
    out[end++] = value[i];
    if (value[i] === 255 && value[i + 1] === 0) i++;
  }
  return out.subarray(0, end);
}

function picture(value: Uint8Array, old: boolean) {
  const encoding = value[0];
  let mimeEnd = old ? 4 : value.indexOf(0, 1);
  if (mimeEnd < 0 || mimeEnd > 64 || mimeEnd + 2 >= value.length) return;
  let mime = ascii(value.subarray(1, mimeEnd)).toLowerCase();
  if (old) { mime = mime === "jpg" ? "image/jpeg" : `image/${mime}`; mimeEnd--; }
  if (mime === "image/jpg") mime = "image/jpeg";
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) return;
  const kind = value[mimeEnd + 1], start = mimeEnd + 2;
  const step = encoding === 1 || encoding === 2 ? 2 : 1;
  for (let i = start; i + step < value.length; i += step) {
    if (value[i] === 0 && (step === 1 || value[i + 1] === 0)) {
      return { cover: new Blob([value.subarray(i + step)], { type: mime }), front: kind === 3 };
    }
  }
}

async function id3(file: Blob, header: Uint8Array): Promise<Tags> {
  const tags: Tags = {};
  const version = header[3], flags = header[5], length = syncsafe(header, 6);
  if (ascii(header.subarray(0, 3)) === "ID3" && version >= 2 && version <= 4 && length <= TAG_LIMIT &&
    length <= file.size - 10 && !(version === 2 && flags & 0x40)) {
    const raw = await bytes(file, 10, 10 + length);
    const data = version < 4 && flags & 0x80 ? deUnsync(raw) : raw;
    const legacy = version === 2, headerSize = legacy ? 6 : 10;
    let offset = 0, front = false;
    if (flags & 0x40 && version > 2 && data.length >= 4) offset = version === 3 ? 4 + u32(data, 0) : syncsafe(data, 0);
    while (offset + headerSize <= data.length && data[offset]) {
      const name = ascii(data.subarray(offset, offset + (legacy ? 3 : 4)));
      const start = offset + (legacy ? 3 : 4);
      const size = legacy ? u32(data, start - 1) & 0xffffff : version === 4 ? syncsafe(data, start) : u32(data, start);
      const frameFlags = legacy ? 0 : data[offset + 9];
      offset += headerSize;
      if (!size || offset + size > data.length) break;
      let value = data.subarray(offset, offset + size);
      offset += size;
      if (version === 3 && frameFlags & 0xc0 || version === 4 && frameFlags & 0x0c) continue;
      if (version === 4 && (flags & 0x80 || frameFlags & 0x02)) value = deUnsync(value);
      const groupBytes = Number(version === 3 ? !!(frameFlags & 0x20) : !!(frameFlags & 0x40));
      value = value.subarray(groupBytes + (version === 4 && frameFlags & 1 ? 4 : 0));
      if (name === "TIT2" || name === "TT2") tags.title ||= tagText(value.subarray(1), value[0]);
      if (name === "TPE1" || name === "TP1") tags.artist ||= tagText(value.subarray(1), value[0]);
      if ((name === "APIC" || name === "PIC") && !front) {
        const art = picture(value, legacy);
        if (art) { tags.cover = art.cover; front = art.front; }
      }
    }
  }
  if ((!tags.title || !tags.artist) && file.size >= 128) {
    const tail = await bytes(file, file.size - 128, file.size);
    if (ascii(tail.subarray(0, 3)) === "TAG") {
      tags.title ||= tagText(tail.subarray(3, 33), 0);
      tags.artist ||= tagText(tail.subarray(33, 63), 0);
    }
  }
  return tags;
}

function boxHeader(data: Uint8Array, start: number, available: number) {
  if (data.length - start < 8) return;
  const name = ascii(data.subarray(start + 4, start + 8));
  const size32 = u32(data, start);
  const header = size32 === 1 ? 16 : 8;
  if (data.length - start < header) return;
  const length = size32 === 1 ? u32(data, start + 8) * 0x100000000 + u32(data, start + 12) : size32 || available;
  if (!Number.isSafeInteger(length) || length < header || length > available) return;
  return { name, header, length };
}

function* boxes(data: Uint8Array, start: number, end: number) {
  while (start + 8 <= end) {
    const box = boxHeader(data, start, end - start);
    if (!box) break;
    yield { name: box.name, start: start + box.header, end: start + box.length };
    start += box.length;
  }
}

function mp4Tags(data: Uint8Array): Tags {
  const tags: Tags = {};
  let albumArtist = "";
  function scan(start: number, end: number, depth: number) {
    for (const atom of boxes(data, start, end)) {
      if ((atom.name === "udta" || atom.name === "meta") && depth < 4) {
        // ISO meta 有 4 字节版本/旗标，QuickTime 的老格式可以直接从子 atom 开始。
        const direct = atom.name === "meta" && !!boxHeader(data, atom.start, atom.end - atom.start)
          && u32(data, atom.start) !== 0;
        scan(atom.start + (atom.name === "meta" && !direct ? 4 : 0), atom.end, depth + 1);
      }
      if (atom.name !== "ilst") continue;
      for (const item of boxes(data, atom.start, atom.end)) {
        for (const field of boxes(data, item.start, item.end)) {
          if (field.name !== "data" || field.end - field.start <= 8) continue;
          const value = data.subarray(field.start + 8, field.end);
          const kind = u32(data, field.start) & 0xffffff;
          if (item.name === "©nam") tags.title ||= tagText(value, kind === 2 ? 2 : 3);
          if (item.name === "©ART") tags.artist ||= tagText(value, kind === 2 ? 2 : 3);
          if (item.name === "aART") albumArtist ||= tagText(value, kind === 2 ? 2 : 3);
          if (item.name === "covr" && (kind === 13 || kind === 14)) {
            tags.cover ||= new Blob([value], { type: kind === 13 ? "image/jpeg" : "image/png" });
          }
        }
      }
    }
  }
  scan(0, data.length, 0);
  if (!tags.artist && albumArtist) tags.artist = albumArtist;
  return tags;
}

async function mp4(file: Blob) {
  for (let offset = 0, count = 0; offset + 8 <= file.size && count < 256; count++) {
    const box = boxHeader(await bytes(file, offset, offset + 16), 0, file.size - offset);
    if (!box) break;
    if (box.name === "moov" && box.length <= TAG_LIMIT) {
      return mp4Tags(await bytes(file, offset + box.header, offset + box.length));
    }
    offset += box.length;
  }
  return {};
}

const FORMATS = {
  mp3: ["audio/mpeg", "audio/mp3"],
  m4a: ["audio/mp4", "audio/x-m4a"],
  aac: ["audio/aac", "audio/aacp", "audio/x-aac"],
  wav: ["audio/wav", "audio/wave", "audio/x-wav", "audio/vnd.wave"],
  flac: ["audio/flac", "audio/x-flac"],
} as const;

export function musicFileType(file: Pick<File, "name" | "type">, canPlay: (type: string) => boolean) {
  const suffix = file.name.toLowerCase().split(".").pop();
  const mime = file.type.toLowerCase().split(";")[0];
  const format = (Object.keys(FORMATS) as (keyof typeof FORMATS)[]).find((key) => key === suffix)
    ?? (Object.keys(FORMATS) as (keyof typeof FORMATS)[]).find((key) => (FORMATS[key] as readonly string[]).includes(mime));
  if (!format) return;
  const types: readonly string[] = FORMATS[format];
  const type = types.find(canPlay);
  if (type) return { format, type };
}

export async function readMusicTags(file: Blob, format: keyof typeof FORMATS): Promise<Tags> {
  if (format === "m4a") return mp4(file);
  const header = await bytes(file, 0, 10);
  if (header.length === 10 && (format === "mp3" || ascii(header.subarray(0, 3)) === "ID3")) return id3(file, header);
  return {};
}
