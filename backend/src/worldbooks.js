// 世界书：存在文件柜里（kind=worldbook，正文是前端解析好的 JSON），每一窗自己选注入哪几本
// 注入规则：常驻条目（constant / 没写关键词）一直带；有关键词的，最近几条聊天里出现过才带
import fs from "node:fs/promises";
import { paths, readJSON, safeJoin, DATA_DIR } from "./storage.js";
import { estTokens } from "./usage.js";

export const MUSIC_MEMORY_CATEGORY = "音乐记忆";
export const DEFAULT_WORLDBOOK_TOKEN_LIMIT = 100_000;
export const isWorldbookTokenLimit = (value) => Number.isSafeInteger(value) && value >= 0;
const INTRO = "【世界书 · 设定资料，照着这里的设定说话，不用提到它】\n";
const estimate = (text) => estTokens(text, { roundUp: false });
const TEXT_FORMATS = new Set(["TXT", "MD", "MARKDOWN", "DOCX"]);
const AUTHOR_NOTE = /^(?:食用(?:指南|说明)|使用说明|阅读须知|作者(?:属性|说明|的话|声明|备注|前言)|免责声明|(?:更新|修订)(?:日志|记录|说明)|版权声明|转载声明|禁(?:止)?\s*(?:二改|二传|转载)|仅供自用)(?:$|[\s：:（(、，,/／]|二改|二传)/;
const FORMATTED_HEADING = /^(?:【([^】]+)】|\*\*(.+?)\*\*|__(.+?)__)[：:]?$/;
const unwrapHeading = (text) => text.replace(FORMATTED_HEADING, (_, a, b, c) => a || b || c).trim();
const isAuthorNote = (text) => text === "禁" || text === "【禁】" || AUTHOR_NOTE.test(unwrapHeading(text.replace(/^【禁】\s*/, "禁")));
const DOCX_PLAIN_HEADING = /^(?:(?:\d+|[一二三四五六七八九十]+)[.、]\s*)?(?:世界观(?:设定)?|设定|(?:人物|角色|剧情|背景|场景)设定|角色介绍|人设|故事背景|开场白|示例对话)[：:]?$/;

/** 旧导入只剩纯文本，保留还能识别出的标题、原条目的开关与关键词。 */
function splitLegacyEntry(entry, format) {
  const sections = [];
  let title = entry.title;
  let authorLevel = isAuthorNote(title) ? 1 : undefined;
  let lines = [];
  let foundHeading = false;
  const add = (name, content, authorNote) => {
    if (content) sections.push({ ...entry, title: name.slice(0, 80), content, ...(authorNote ? { enabled: false, authorNote: true } : {}) });
  };
  const flush = () => {
    add(title, lines.join("\n").trim() || (authorLevel !== undefined ? title : ""), authorLevel !== undefined);
    title = "";
    lines = [];
  };
  for (const line of entry.content.split(/\r\n?|\n/)) {
    const text = line.trim();
    const markdown = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/.exec(text);
    const formatted = FORMATTED_HEADING.test(text) && unwrapHeading(text);
    const noteLabel = /^【([^】]+)】\s*[：:]?\s*[^：:\s]/.exec(text)?.[1];
    const note = isAuthorNote(text);
    const inlineNote = note && !formatted && (/[:：]\s*\S/.test(text) || /^(?:【禁】|禁(?:止)?\s*(?:二改|二传|转载))/.test(text)) ? text.split(/[:：]/, 1)[0]
      : noteLabel && isAuthorNote(noteLabel) ? noteLabel : "";
    if (inlineNote) {
      foundHeading = true;
      flush();
      add(inlineNote, text, true);
      continue;
    }
    const candidate = formatted || text;
    const short = candidate.length <= 48 && !/[。！？.!?]$/.test(candidate);
    const heading = markdown ? unwrapHeading(markdown[2])
      : short && (formatted || note || (format === "DOCX" && DOCX_PLAIN_HEADING.test(text))) ? candidate : "";
    if (heading) {
      foundHeading = true;
      flush();
      const level = markdown?.[1].length ?? 2;
      if (authorLevel !== undefined && level <= authorLevel) authorLevel = undefined;
      if (isAuthorNote(heading)) authorLevel = level;
      title = heading;
    } else {
      lines.push(line);
    }
  }
  if (!foundHeading) return [authorLevel === undefined ? entry : { ...entry, enabled: false, authorNote: true }];
  flush();
  return sections.length ? sections : [entry];
}

/** 解析存下来的正文，按需转换旧导入文件，保留原文件供旧客户端读取。 */
export function parseBook(meta, content) {
  let data = null;
  try { data = JSON.parse(content); } catch {}
  if (data && Array.isArray(data.entries)) {
    const format = String(data.format || "JSON").slice(0, 24);
    const entries = data.entries.filter((e) => e && typeof e.content === "string" && e.content.trim()).map((e) => ({
      title: String(e.title || "").slice(0, 80),
      keys: Array.isArray(e.keys) ? e.keys.filter((k) => typeof k === "string" && k.trim()).map((k) => k.trim()).slice(0, meta.category === MUSIC_MEMORY_CATEGORY ? undefined : 30) : [],
      content: e.content,
      constant: e.constant === true,
      enabled: e.enabled !== false,
      ...(e.authorNote === true ? { authorNote: true } : {}),
    }));
    const author = typeof data.author === "string" ? data.author.trim().slice(0, 80) : "";
    const kind = format.toUpperCase();
    const sectioned = data.sectioned === true || TEXT_FORMATS.has(kind);
    return {
      title: String(data.title || meta.name || "世界书").slice(0, 80),
      format,
      ...(author ? { author } : {}),
      entries: sectioned && data.sectioned !== true ? entries.flatMap((entry) => splitLegacyEntry(entry, kind)) : entries,
      ...(sectioned ? { sectioned: true } : {}),
    };
  }
  const entries = content.trim() ? splitLegacyEntry({ title: "", keys: [], content, constant: true, enabled: true }) : [];
  return { title: meta.name || "世界书", format: "TXT", entries, sectioned: true };
}

export async function loadBooks(selected, music = false) {
  const index = await readJSON(paths.filesIndex(DATA_DIR), []);
  const metas = (Array.isArray(index) ? index : []).filter(f => f?.kind === "worldbook" && (!selected || selected.has(f.id) || (music && f.category === MUSIC_MEMORY_CATEGORY)));
  const out = [];
  for (const meta of metas) {
    try {
      const content = await fs.readFile(safeJoin(paths.files(DATA_DIR), meta.stored), "utf8");
      out.push({ id: meta.id, at: meta.at, via: meta.via, ...(meta.category ? { category: meta.category } : {}), ...parseBook(meta, content) });
    } catch {}
  }
  return out;
}

export function activeBookIds(window) {
  return Array.isArray(window?.worldbooks) ? window.worldbooks.filter((x) => typeof x === "string") : [];
}

/** 按勾选顺序装入完整条目。普通 API 可把常驻条目留在系统提示的缓存前缀里。 */
export function packWorldbooks(books, ids, recent, { limit = DEFAULT_WORLDBOOK_TOKEN_LIMIT, split = false, inMusicRoom = false, musicQuery = "", sources = false } = {}) {
  const byId = new Map(books.map((book) => [book.id, book]));
  const hay = String(recent || "").toLowerCase();
  const groups = [[], []];
  const regular = [[], []];
  const music = [[], []];
  const details = [];
  let used = 0;
  let full = false;
  for (const id of new Set(ids)) {
    const book = byId.get(id);
    if (!book) continue;
    const musicMemory = book.category === MUSIC_MEMORY_CATEGORY;
    const query = musicMemory ? musicQuery.toLowerCase() : hay;
    const header = `《${book.title}》\n`;
    const lines = [[], []];
    const wanted = [0, 0];
    let sent = 0;
    for (const entry of book.entries) {
      if (!entry.enabled) continue;
      const always = musicMemory ? inMusicRoom : entry.constant || !entry.keys.length;
      if (!always && !entry.keys.some(key => query.includes(key.toLowerCase()))) continue;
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
      if (entries.length) {
        const block = header + entries.join("\n");
        groups[group].push(block);
        if (sources) (musicMemory ? music : regular)[group].push(block);
      }
    });
    const total = wanted[0] + wanted[1];
    const status = total === 0 ? "no_match" : sent === total ? "all" : sent ? "partial" : "over_limit";
    details.push({ id, title: book.title, status, injectedTokens: Math.ceil(sent), totalTokens: Math.ceil(total) });
  }
  const [constant, triggered] = groups.map((group) => group.length ? INTRO + group.join("\n\n") : "");
  const sourceText = groups => groups.filter(group => group.length).map(group => INTRO + group.join("\n\n")).join("\n\n");
  return { constant, triggered, text: [constant, triggered].filter(Boolean).join("\n\n"), details,
    ...(sources ? { regularConstant: sourceText([regular[0]]), regularTriggered: sourceText([regular[1]]), music: sourceText(music) } : {}) };
}

export function packPresetWorldbooks(books, ids, recent, options) {
  const fixed = (book, entry) => book.category !== MUSIC_MEMORY_CATEGORY && (entry.constant || !entry.keys.length);
  const only = predicate => books.map(book => ({ ...book, entries: book.entries.filter(entry => predicate(book, entry)) }));
  const opening = packWorldbooks(only(fixed), ids, "", { ...options, split: false });
  const remainder = Math.max(0, (options.limit ?? DEFAULT_WORLDBOOK_TOKEN_LIMIT) -
    Math.ceil(estimate(opening.text ? opening.text + "\n\n" : "")));
  const tail = packWorldbooks(only((book, entry) => !fixed(book, entry)), ids, recent, {
    ...options, limit: remainder, split: false, sources: true,
  });
  const details = opening.details.map((item, index) => {
    const dynamic = tail.details[index];
    const injectedTokens = item.injectedTokens + dynamic.injectedTokens;
    const totalTokens = item.totalTokens + dynamic.totalTokens;
    const status = !totalTokens ? "no_match" : !injectedTokens ? "over_limit"
      : [item.status, dynamic.status].every(state => state === "all" || state === "no_match") ? "all" : "partial";
    return { ...item, status, injectedTokens, totalTokens };
  });
  return { constant: opening.text, triggered: tail.text, text: [opening.text, tail.text].filter(Boolean).join("\n\n"),
    regularConstant: opening.text, regularTriggered: tail.regularConstant, music: tail.music, details };
}

export async function worldbookContext(window, recent, options) {
  const ids = activeBookIds(window);
  const music = options?.musicMemory === true;
  const books = ids.length || music ? await loadBooks(new Set(ids), music) : [];
  const musicIds = music ? books.filter(book => book.category === MUSIC_MEMORY_CATEGORY).map(book => book.id) : [];
  const ordered = [...musicIds, ...ids.filter(id => books.find(book => book.id === id)?.category !== MUSIC_MEMORY_CATEGORY)];
  const packed = options?.openingFirst ? packPresetWorldbooks(books, ordered, recent, options) : packWorldbooks(books, ordered, recent, options);
  const roleId = ids.find(id => books.some(book => book.id === id && book.format.includes("角色卡") && book.entries.some(entry => entry.enabled)));
  return { ...packed, roleId };
}
