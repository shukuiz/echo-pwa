// 世界书导入：认 JSON（SillyTavern 世界书 / 角色卡里的 character_book）、PNG 角色卡、TXT、MD、DOCX，自动读标题
// 解析都在手机上做，存进文件柜的是统一格式：{ title, format, entries: [{ title, keys, content, constant, enabled }] }
import type { WorldbookEntry } from "./api";

export type ParsedBook = { title: string; author?: string; format: string; entries: WorldbookEntry[]; sectioned?: true; note?: string };

const baseName = (name: string) => name.replace(/\.[^.]+$/, "").trim() || "世界书";
const ext = (name: string) => (name.split(".").pop() || "").toLowerCase();
const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\r\n/g, "\n").trim() : "");
const asKeys = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,，]/) : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 30);

// ---------- JSON ----------
function fromEntriesLike(list: unknown[]): WorldbookEntry[] {
  return list.map((raw) => {
    const e = (raw || {}) as Record<string, unknown>;
    return {
      title: clean(e.comment) || clean(e.name) || clean(e.title) || "",
      keys: asKeys(e.keys ?? e.key),
      content: clean(e.content ?? e.text ?? e.value),
      constant: e.constant === true,
      enabled: e.enabled !== false && e.disable !== true,
    };
  }).filter((e) => e.content);
}

export function parseJSONBook(text: string, fileName: string): ParsedBook {
  const j = JSON.parse(text);
  // 角色卡（V2 / V3）：data.character_book
  const card = j?.data && (j.spec || j.data.name) ? j.data : null;
  const book = card?.character_book || j?.character_book || j;
  const rawEntries = Array.isArray(book?.entries) ? book.entries : book?.entries && typeof book.entries === "object" ? Object.values(book.entries) : Array.isArray(j) ? j : null;
  const author = clean(book?.author ?? book?.creator ?? card?.creator ?? j?.author).slice(0, 80);
  if (rawEntries) {
    const entries = fromEntriesLike(rawEntries);
    if (entries.length) return { title: clean(book?.name) || clean(card?.name) || baseName(fileName), format: card ? "角色卡 JSON" : "JSON", entries, ...(author ? { author } : {}) };
  }
  if (card) return fromCard(card, fileName, "角色卡 JSON");
  // 随便什么对象：每个字段一条
  if (j && typeof j === "object") {
    const entries = Object.entries(j).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => ({ title: k, keys: [], content: clean(v), constant: true, enabled: true }));
    if (entries.length) return { title: clean(j.name) || clean(j.title) || baseName(fileName), format: "JSON", entries, ...(author ? { author } : {}) };
  }
  throw new Error("这个 JSON 里没找到世界书条目");
}

/** 角色卡没带世界书：把人设几段当成常驻条目 */
function fromCard(card: Record<string, unknown>, fileName: string, format: string): ParsedBook {
  const book = card.character_book as Record<string, unknown> | undefined;
  const raw = book && Array.isArray(book.entries) ? book.entries : book?.entries && typeof book.entries === "object" ? Object.values(book.entries as object) : [];
  const entries = fromEntriesLike(raw as unknown[]);
  const author = clean(book?.author ?? card.creator ?? card.author).slice(0, 80);
  if (entries.length) return { title: clean(book?.name) || clean(card.name) || baseName(fileName), format, entries, ...(author ? { author } : {}) };
  const fields: [string, string][] = [["描述", "description"], ["性格", "personality"], ["场景", "scenario"]];
  const out = fields.map(([t, k]) => ({ title: t, keys: [], content: clean(card[k]), constant: true, enabled: true })).filter((e) => e.content);
  if (!out.length) throw new Error("这张角色卡里没有世界书，也没有人设文字");
  return { title: clean(card.name) || baseName(fileName), format, entries: out, ...(author ? { author } : {}), note: "这张卡没带世界书，导入的是它的人设文字" };
}

// ---------- PNG 角色卡：tEXt / iTXt 块里的 chara / ccv3（base64 JSON） ----------
export async function parsePNGCard(buf: ArrayBuffer, fileName: string): Promise<ParsedBook> {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  if (dv.getUint32(0) !== 0x89504e47) throw new Error("不是 PNG 图片");
  let off = 8;
  const found: Record<string, string> = {};
  const latin1 = new TextDecoder("latin1");
  const utf8 = new TextDecoder();
  while (off + 8 < u8.length) {
    const len = dv.getUint32(off);
    const type = latin1.decode(u8.subarray(off + 4, off + 8));
    const data = u8.subarray(off + 8, off + 8 + len);
    if (type === "tEXt" || type === "iTXt") {
      const z = data.indexOf(0);
      const key = latin1.decode(data.subarray(0, z)).toLowerCase();
      let value: Uint8Array = data.subarray(z + 1);
      if (type === "iTXt") {
        // 压缩标志、压缩方式、语言、翻译关键词，各以 0 结尾
        const compressed = value[0] === 1;
        let p = 2;
        for (let k = 0; k < 2; k++) { while (p < value.length && value[p] !== 0) p++; p++; }
        value = value.subarray(p);
        if (compressed) value = new Uint8Array(await new Response(new Blob([value]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
      }
      if (key === "chara" || key === "ccv3") found[key] = (type === "iTXt" ? utf8 : latin1).decode(value);
    }
    if (type === "IEND") break;
    off += 12 + len;
  }
  const b64 = found.ccv3 || found.chara;
  if (!b64) throw new Error("这张 PNG 里没有角色卡数据");
  let json: string;
  try {
    const bin = atob(b64.trim());
    json = utf8.decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    json = b64;
  }
  const j = JSON.parse(json);
  const card = j?.data && typeof j.data === "object" ? j.data : j;
  const out = fromCard(card, fileName, "PNG 角色卡");
  return out;
}

// ---------- 文本类：TXT / MD / DOCX 都变成「标题 + 段落」再分条 ----------
type Block = { heading?: string; level?: number; text: string; standalone?: boolean };
const AUTHOR_NOTE = /^(?:食用(?:指南|说明)|使用说明|阅读须知|作者(?:属性|说明|的话|声明|备注|前言)|免责声明|(?:更新|修订)(?:日志|记录|说明)|版权声明|转载声明|禁(?:止)?\s*(?:二改|二传|转载)|仅供自用)(?:$|[\s：:（(、，,/／]|二改|二传)/;
const FORMATTED_HEADING = /^(?:【([^】]+)】|\*\*(.+?)\*\*|__(.+?)__)[：:]?$/;
const unwrapHeading = (text: string) => text.replace(FORMATTED_HEADING, (_, a, b, c) => a || b || c).trim();
const isAuthorNote = (title: string) => title === "禁" || AUTHOR_NOTE.test(unwrapHeading(title.replace(/^【禁】\s*/, "禁")));
const shortHeading = (text: string) => text.length <= 48 && !/[。！？.!?]$/.test(text);

function textBlock(line: string): Block {
  const text = line.trim();
  const markdown = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/.exec(text);
  if (markdown) return { heading: unwrapHeading(markdown[2]), level: markdown[1].length, text: "" };
  const title = FORMATTED_HEADING.test(text) && unwrapHeading(text);
  if (title && shortHeading(title)) return { heading: title, level: 2, text: "" };
  // 单行声明保留原文，后面的正文另起一条。
  if (isAuthorNote(text) && (/[:：]\s*\S/.test(text) || /^(?:【禁】|禁(?:止)?\s*(?:二改|二传|转载))/.test(text))) {
    return { heading: text.split(/[:：]/, 1)[0].slice(0, 48), level: 2, text, standalone: true };
  }
  const label = /^【([^】]+)】\s*[：:]?\s*[^：:\s]/.exec(text)?.[1];
  if (label && isAuthorNote(label)) return { heading: label, level: 2, text, standalone: true };
  if (isAuthorNote(text) && shortHeading(text)) return { heading: text, level: 2, text: "" };
  return { text: line };
}

function blocksToBook(blocks: Block[], fileName: string, format: string): ParsedBook {
  let title = "";
  const first = blocks.find((b) => b.heading || b.text.trim());
  if (first?.heading && first.level === 1 && !isAuthorNote(first.heading) && blocks.filter((b) => b.level === 1).length === 1) {
    title = first.heading;
    blocks = blocks.slice(blocks.indexOf(first) + 1);
  }
  const entries: WorldbookEntry[] = [];
  let heading = "";
  let lines: string[] = [];
  let authorLevel: number | undefined;
  const hasHeadings = blocks.some((b) => b.heading && !b.standalone);
  const flush = () => {
    const authorNote = authorLevel !== undefined;
    const content = lines.join("\n").trim() || (authorNote && heading ? heading : "");
    if (content) entries.push({ title: heading, keys: [], content, constant: true, enabled: !authorNote, ...(authorNote ? { authorNote } : {}) });
    lines = [];
    heading = "";
  };
  for (const b of blocks) {
    if (b.standalone) {
      flush();
      entries.push({ title: b.heading || "作者说明", keys: [], content: b.text, constant: true, enabled: false, authorNote: true });
    } else if (b.heading) {
      flush();
      const level = b.level ?? 2;
      if (authorLevel !== undefined && level <= authorLevel) authorLevel = undefined;
      if (isAuthorNote(b.heading)) authorLevel = level;
      heading = b.heading;
    } else if (!hasHeadings && !b.text.trim()) {
      flush();
    } else {
      lines.push(b.text);
    }
  }
  flush();
  if (!entries.length) throw new Error("文件里没有文字");
  return { title: title || baseName(fileName), format, entries, sectioned: true };
}

export function parseText(text: string, fileName: string, format = "TXT"): ParsedBook {
  const lines = text.split(/\r\n?|\n/);
  const author = lines.slice(0, 16).map((line) => /^\s*(?:作者|author|by)\s*[:：]\s*([^\n]+)$/i.exec(line)?.[1]).find(Boolean)?.trim().slice(0, 80);
  const book = blocksToBook(lines.map(textBlock), fileName, format);
  return author ? { ...book, author } : book;
}

export function parseMarkdown(text: string, fileName: string): ParsedBook {
  return parseText(text, fileName, "MD");
}

/** DOCX = zip；读 word/document.xml，标题样式（Heading / 标题）分条 */
export async function parseDocx(buf: ArrayBuffer, fileName: string): Promise<ParsedBook> {
  const xml = await unzipEntry(buf, "word/document.xml");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const blocks: Block[] = [];
  for (const p of Array.from(doc.getElementsByTagNameNS(W, "p"))) {
    const children = Array.from(p.getElementsByTagNameNS(W, "*"));
    const text = children.map((node) => {
      if (node.localName === "t") return node.textContent || "";
      if (node.localName === "br" || node.localName === "cr") return "\n";
      return node.localName === "tab" ? "\t" : "";
    }).join("");
    const style = p.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") || "";
    const styled = /^(?:heading|标题|title)\s*(\d)?$/i.exec(style);
    const outline = p.getElementsByTagNameNS(W, "outlineLvl")[0]?.getAttributeNS(W, "val");
    const level = styled ? Number(styled[1] || 1) : outline && /^[0-8]$/.test(outline) ? Number(outline) + 1 : 0;
    const title = text.trim();
    if (title && level) {
      blocks.push({ heading: title, level, text: "" });
      continue;
    }
    const runs = Array.from(p.getElementsByTagNameNS(W, "r")).filter((r) => r.textContent?.trim());
    for (const line of text.split("\n")) {
      const block = textBlock(line);
      const bold = !block.heading && line === text && title && shortHeading(title) && runs.length && runs.every((r) => {
        const mark = r.getElementsByTagNameNS(W, "b")[0];
        return mark && !/^(?:0|false|off)$/i.test(mark.getAttributeNS(W, "val") || "");
      });
      blocks.push(bold ? { heading: title, level: 2, text: "" } : block);
    }
  }
  return blocksToBook(blocks, fileName, "DOCX");
}

async function unzipEntry(buf: ArrayBuffer, want: string): Promise<string> {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66_000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("这个 DOCX 打不开");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    if (name === want) {
      const lnl = dv.getUint16(local + 26, true), lxl = dv.getUint16(local + 28, true);
      const data = u8.subarray(local + 30 + lnl + lxl, local + 30 + lnl + lxl + csize);
      if (method === 0) return dec.decode(data);
      if (method === 8) return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      throw new Error("这个 DOCX 的压缩方式不认识");
    }
    p += 46 + nlen + xlen + clen;
  }
  throw new Error("这个 DOCX 里没有正文");
}

/** 认格式 → 解析 */
export async function parseWorldbookFile(file: File): Promise<ParsedBook> {
  const e = ext(file.name);
  if (e === "png" || file.type === "image/png") return parsePNGCard(await file.arrayBuffer(), file.name);
  if (e === "docx") return parseDocx(await file.arrayBuffer(), file.name);
  const text = await file.text();
  if (e === "json" || /^\s*[[{]/.test(text)) {
    try { return parseJSONBook(text, file.name); } catch (err) { if (e === "json") throw err; }
  }
  if (e === "md" || e === "markdown") return parseMarkdown(text, file.name);
  return parseText(text, file.name, e ? e.toUpperCase() : "TXT");
}
