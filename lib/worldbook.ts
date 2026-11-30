// 世界书导入：认 JSON（SillyTavern 世界书 / 角色卡里的 character_book）、PNG 角色卡、TXT、MD、DOCX，自动读标题
// 解析都在手机上做，存进文件柜的是统一格式：{ title, format, entries: [{ title, keys, content, constant, enabled }] }
import type { WorldbookEntry } from "./api";

export type ParsedBook = { title: string; format: string; entries: WorldbookEntry[]; note?: string };

const baseName = (name: string) => name.replace(/\.[^.]+$/, "").trim() || "世界书";
const ext = (name: string) => (name.split(".").pop() || "").toLowerCase();
const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\r\n/g, "\n").trim() : "");
const asKeys = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,，]/) : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 30);

/** 短的设定全部常驻；长的按条目标题当关键词，聊到才带（省 tokens），之后可以在世界书 app 里改 */
function autoConstant(entries: WorldbookEntry[]): WorldbookEntry[] {
  const chars = entries.reduce((s, e) => s + e.content.length, 0);
  if (chars <= 4000) return entries.map((e) => ({ ...e, constant: true }));
  return entries.map((e) => (e.keys.length || !e.title ? { ...e, constant: !e.title && !e.keys.length } : { ...e, keys: [e.title] }));
}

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
  if (rawEntries) {
    const entries = fromEntriesLike(rawEntries);
    if (entries.length) return { title: clean(book?.name) || clean(card?.name) || baseName(fileName), format: card ? "角色卡 JSON" : "JSON", entries };
  }
  if (card) return fromCard(card, fileName, "角色卡 JSON");
  // 随便什么对象：每个字段一条
  if (j && typeof j === "object") {
    const entries = Object.entries(j).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => ({ title: k, keys: [], content: clean(v), constant: true, enabled: true }));
    if (entries.length) return { title: clean(j.name) || clean(j.title) || baseName(fileName), format: "JSON", entries };
  }
  throw new Error("这个 JSON 里没找到世界书条目");
}

/** 角色卡没带世界书：把人设几段当成常驻条目 */
function fromCard(card: Record<string, unknown>, fileName: string, format: string): ParsedBook {
  const book = card.character_book as Record<string, unknown> | undefined;
  const raw = book && Array.isArray(book.entries) ? book.entries : book?.entries && typeof book.entries === "object" ? Object.values(book.entries as object) : [];
  const entries = fromEntriesLike(raw as unknown[]);
  if (entries.length) return { title: clean(book?.name) || clean(card.name) || baseName(fileName), format, entries };
  const fields: [string, string][] = [["描述", "description"], ["性格", "personality"], ["场景", "scenario"]];
  const out = fields.map(([t, k]) => ({ title: t, keys: [], content: clean(card[k]), constant: true, enabled: true })).filter((e) => e.content);
  if (!out.length) throw new Error("这张角色卡里没有世界书，也没有人设文字");
  return { title: clean(card.name) || baseName(fileName), format, entries: out, note: "这张卡没带世界书，导入的是它的人设文字" };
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
type Block = { heading?: string; level?: number; text: string };

function blocksToBook(blocks: Block[], fileName: string, format: string): ParsedBook {
  let title = "";
  const first = blocks.find((b) => b.heading || b.text.trim());
  // 第一行是一级标题 / 很短的一行：当书名
  if (first?.heading && (first.level ?? 1) <= 1) { title = first.heading; blocks = blocks.slice(blocks.indexOf(first) + 1); }
  const entries: WorldbookEntry[] = [];
  let cur: WorldbookEntry | null = null;
  const hasHeadings = blocks.some((b) => b.heading);
  for (const b of blocks) {
    if (b.heading) {
      if (cur?.content) entries.push(cur);
      cur = { title: b.heading, keys: [], content: "", constant: false, enabled: true };
    } else if (hasHeadings) {
      cur ||= { title: "", keys: [], content: "", constant: false, enabled: true };
      cur.content = (cur.content ? cur.content + "\n" : "") + b.text;
    } else if (b.text.trim()) {
      // 没有标题：按空行分段，每段一条；段落第一行很短就当条目名
      const lines = b.text.trim().split("\n");
      const head = lines.length > 1 && lines[0].length <= 16 && !/[。！？.!?，,]$/.test(lines[0]) ? lines.shift()!.replace(/[:：]$/, "") : "";
      entries.push({ title: head, keys: [], content: lines.join("\n").trim(), constant: false, enabled: true });
    }
  }
  if (cur?.content) entries.push(cur);
  if (!title) {
    const t0 = entries[0];
    if (!hasHeadings && t0 && !t0.title && t0.content.length <= 20 && entries.length > 1 && !/[。！？.!?]$/.test(t0.content)) { title = t0.content; entries.shift(); }
  }
  const final = entries.map((e) => ({ ...e, content: e.content.trim() })).filter((e) => e.content);
  if (!final.length) throw new Error("文件里没有文字");
  return { title: title || baseName(fileName), format, entries: autoConstant(final) };
}

export function parseText(text: string, fileName: string, format = "TXT"): ParsedBook {
  const paras = text.replace(/\r\n/g, "\n").split(/\n\s*\n/).map((t) => ({ text: t }));
  return blocksToBook(paras, fileName, format);
}

export function parseMarkdown(text: string, fileName: string): ParsedBook {
  const blocks: Block[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (h) blocks.push({ heading: h[2].trim(), level: h[1].length, text: "" });
    else if (line.trim()) blocks.push({ text: line.replace(/^\s*[-*+]\s+/, "· ") });
    else blocks.push({ text: "" });
  }
  // 只有一个一级标题时它是书名，二级标题分条；没有二级标题就按一级分
  const h1 = blocks.filter((b) => b.heading && b.level === 1).length;
  if (h1 > 1) blocks.forEach((b) => { if (b.heading && b.level === 1) b.level = 2; });
  const joined: Block[] = [];
  for (const b of blocks) {
    if (b.heading) joined.push(b);
    else if (joined.length && !joined[joined.length - 1].heading && b.text) joined[joined.length - 1].text += "\n" + b.text;
    else joined.push({ text: b.text });
  }
  const hasSub = joined.some((b) => b.heading && (b.level ?? 1) >= 2);
  if (!hasSub) return parseText(text.replace(/^#{1,6}\s+/gm, ""), fileName, "MD");
  return blocksToBook(joined.filter((b) => b.heading || b.text.trim()), fileName, "MD");
}

/** DOCX = zip；读 word/document.xml，标题样式（Heading / 标题）分条 */
export async function parseDocx(buf: ArrayBuffer, fileName: string): Promise<ParsedBook> {
  const xml = await unzipEntry(buf, "word/document.xml");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const blocks: Block[] = [];
  for (const p of Array.from(doc.getElementsByTagNameNS(W, "p"))) {
    const text = Array.from(p.getElementsByTagNameNS(W, "t")).map((t) => t.textContent || "").join("");
    const style = p.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") || p.getElementsByTagNameNS(W, "pStyle")[0]?.getAttribute("w:val") || "";
    const m = /(?:heading|标题|title)\s*(\d)?/i.exec(style);
    if (m && text.trim()) blocks.push({ heading: text.trim(), level: /title/i.test(style) ? 1 : Number(m[1] || 1), text: "" });
    else blocks.push({ text });
  }
  const joined: Block[] = [];
  for (const b of blocks) {
    if (b.heading) joined.push(b);
    else if (!b.text.trim()) joined.push({ text: "" });
    else if (joined.length && !joined[joined.length - 1].heading && joined[joined.length - 1].text) joined[joined.length - 1].text += "\n" + b.text;
    else joined.push({ text: b.text });
  }
  const h1 = joined.filter((b) => b.heading && b.level === 1).length;
  if (h1 > 1) joined.forEach((b) => { if (b.heading && b.level === 1) b.level = 2; });
  const out = blocksToBook(joined.filter((b) => b.heading || b.text.trim()), fileName, "DOCX");
  return out;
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
  if (e === "md" || e === "markdown" || /^#{1,3}\s/m.test(text)) return parseMarkdown(text, file.name);
  return parseText(text, file.name, e ? e.toUpperCase() : "TXT");
}
