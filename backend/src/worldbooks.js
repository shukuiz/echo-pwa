// 世界书：存在文件柜里（kind=worldbook，正文是前端解析好的 JSON），每一窗自己选注入哪几本
// 注入规则：常驻条目（constant / 没写关键词）一直带；有关键词的，最近几条聊天里出现过才带
import fs from "node:fs/promises";
import { paths, readJSON, safeJoin, DATA_DIR } from "./storage.js";
import { activeWindow } from "./windows-store.js";

const MAX_INJECT_CHARS = 16_000;

/** 解析存下来的正文；老的纯文本世界书当成一条常驻条目 */
export function parseBook(meta, content) {
  let data = null;
  try { data = JSON.parse(content); } catch {}
  if (data && Array.isArray(data.entries)) {
    return {
      title: String(data.title || meta.name || "世界书").slice(0, 80),
      format: String(data.format || "JSON").slice(0, 24),
      entries: data.entries.filter((e) => e && typeof e.content === "string" && e.content.trim()).map((e) => ({
        title: String(e.title || "").slice(0, 80),
        keys: Array.isArray(e.keys) ? e.keys.filter((k) => typeof k === "string" && k.trim()).map((k) => k.trim()).slice(0, 30) : [],
        content: e.content.slice(0, 8000),
        constant: e.constant === true,
        enabled: e.enabled !== false,
      })),
    };
  }
  return { title: meta.name || "世界书", format: "TXT", entries: content.trim() ? [{ title: "", keys: [], content: content.slice(0, 8000), constant: true, enabled: true }] : [] };
}

export async function loadBooks() {
  const index = await readJSON(paths.filesIndex(DATA_DIR), []);
  const metas = (Array.isArray(index) ? index : []).filter((f) => f.kind === "worldbook");
  const out = [];
  for (const meta of metas) {
    try {
      const content = await fs.readFile(safeJoin(paths.files(DATA_DIR), meta.stored), "utf8");
      out.push({ id: meta.id, at: meta.at, via: meta.via, ...parseBook(meta, content) });
    } catch {}
  }
  return out;
}

export async function activeBookIds() {
  const w = await activeWindow().catch(() => null);
  return Array.isArray(w?.worldbooks) ? w.worldbooks.filter((x) => typeof x === "string") : [];
}

/**
 * 这一轮要注入的世界书文字。recent = 最近几条聊天的原文（用来匹配关键词）
 * onlyTriggered = 只带被关键词碰到的（Codex 自己记得上下文，常驻条目只在开窗时给一次就够）
 */
export async function worldbookText(recent, { onlyTriggered = false, onlyConstant = false, skipConstant = false } = {}) {
  const ids = await activeBookIds();
  if (!ids.length) return "";
  const books = (await loadBooks()).filter((b) => ids.includes(b.id));
  const hay = String(recent || "").toLowerCase();
  const chunks = [];
  let chars = 0;
  for (const b of books) {
    const picked = b.entries.filter((e) => {
      if (!e.enabled) return false;
      const hit = e.keys.length > 0 && e.keys.some((k) => hay.includes(k.toLowerCase()));
      const always = e.constant || !e.keys.length;
      if (onlyConstant) return always; // 常驻：每轮都一样，放系统提示里好命中缓存
      if (skipConstant) return hit && !always; // 只要这轮新碰到的
      return onlyTriggered ? hit : (hit || always);
    });
    for (const e of picked) {
      const line = `· ${e.title ? e.title + "：" : ""}${e.content.trim()}`;
      if (chars + line.length > MAX_INJECT_CHARS) break;
      chunks.push({ book: b.title, line });
      chars += line.length;
    }
  }
  if (!chunks.length) return "";
  const byBook = new Map();
  for (const c of chunks) byBook.set(c.book, [...(byBook.get(c.book) || []), c.line]);
  return "【世界书 · 设定资料，照着这里的设定说话，不用提到它】\n" +
    [...byBook].map(([title, lines]) => `《${title}》\n${lines.join("\n")}`).join("\n\n");
}
