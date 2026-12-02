// 世界书：存在文件柜里（kind=worldbook，正文是前端解析好的 JSON），每一窗自己选注入哪几本
// 注入规则：常驻条目（constant / 没写关键词）一直带；有关键词的，最近几条聊天里出现过才带
import fs from "node:fs/promises";
import { paths, readJSON, safeJoin, DATA_DIR } from "./storage.js";
import { estTokens } from "./usage.js";

export const DEFAULT_WORLDBOOK_TOKEN_LIMIT = 100_000;
export const isWorldbookTokenLimit = (value) => Number.isSafeInteger(value) && value >= 0;
const INTRO = "【世界书 · 设定资料，照着这里的设定说话，不用提到它】\n";
const estimate = (text) => estTokens(text, { roundUp: false });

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
        content: e.content,
        constant: e.constant === true,
        enabled: e.enabled !== false,
      })),
    };
  }
  return { title: meta.name || "世界书", format: "TXT", entries: content.trim() ? [{ title: "", keys: [], content, constant: true, enabled: true }] : [] };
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

export function activeBookIds(window) {
  return Array.isArray(window?.worldbooks) ? window.worldbooks.filter((x) => typeof x === "string") : [];
}

/** 按勾选顺序装入完整条目。普通 API 可把常驻条目留在系统提示的缓存前缀里。 */
export function packWorldbooks(books, ids, recent, { limit = DEFAULT_WORLDBOOK_TOKEN_LIMIT, split = false } = {}) {
  const byId = new Map(books.map((book) => [book.id, book]));
  const hay = String(recent || "").toLowerCase();
  const groups = [[], []];
  const details = [];
  let used = 0;
  let full = false;
  for (const id of new Set(ids)) {
    const book = byId.get(id);
    if (!book) continue;
    const header = `《${book.title}》\n`;
    const lines = [[], []];
    const wanted = [0, 0];
    let sent = 0;
    for (const entry of book.entries) {
      if (!entry.enabled) continue;
      const always = entry.constant || !entry.keys.length;
      if (!always && !entry.keys.some((key) => hay.includes(key.toLowerCase()))) continue;
      const group = split && !always ? 1 : 0;
      const line = `· ${entry.title ? entry.title + "：" : ""}${entry.content.trim()}`;
      const cost = estimate((wanted[group] ? "\n" : header) + line);
      wanted[group] += cost;
      if (full) continue;
      // 两个提示块之间也有空行；整轮只在比较上限时取整。
      const separator = lines[group].length ? "" : groups[group].length ? "\n\n" : (used ? "\n\n" : "") + INTRO;
      const next = used + estimate(separator) + cost;
      if (Math.ceil(next) > limit) {
        full = true;
        continue;
      }
      lines[group].push(line);
      sent += cost;
      used = next;
    }
    lines.forEach((entries, group) => {
      if (entries.length) groups[group].push(header + entries.join("\n"));
    });
    const total = wanted[0] + wanted[1];
    const status = total === 0 ? "no_match" : sent === total ? "all" : sent ? "partial" : "over_limit";
    details.push({ id, title: book.title, status, injectedTokens: Math.ceil(sent), totalTokens: Math.ceil(total) });
  }
  const [constant, triggered] = groups.map((group) => group.length ? INTRO + group.join("\n\n") : "");
  return { constant, triggered, text: [constant, triggered].filter(Boolean).join("\n\n"), details };
}

export async function worldbookContext(window, recent, options) {
  const ids = activeBookIds(window);
  return packWorldbooks(ids.length ? await loadBooks() : [], ids, recent, options);
}
