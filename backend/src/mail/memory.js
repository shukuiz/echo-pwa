// 信件进记忆：每封信（双方的）生成 1–2 句总结 + 关键词，写进 echo 的长期记忆（store.json / Serein 共享库）
// 聊天时：关键词命中或记忆召回命中某封信的总结，就把那封信的完整原文带给模型（最多 2 封）
import { configForModelPreset, getConfig } from "../config.js";
import { createMemoryRecall } from "../memory-recall.js";
import { shared, sharedMemory } from "../shared-memory.js";
import { DATA_DIR, paths, readJSON, uid, writeJSON } from "../storage.js";
import { stripThink } from "../thinking.js";
import { codexBridge } from "../codex.js";
import { ask, roleName } from "./generate.js";
import { calendar } from "./rules.js";

const cut = (text, max) => Array.from(String(text ?? "")).slice(0, max).join("");
const MAX_LETTER_CHARS = 3000;
const MAX_INJECTED = 2;

export const isHers = letter => letter?.from === "user";
const sides = (letter, character) => isHers(letter) ? ["她", character] : [character, "她"];

function letterText(letter) {
  return [`《${letter.subject}》`, letter.body, letter.ps && `P.S. ${letter.ps}`].filter(Boolean).join("\n");
}

/** 模型不可用时的兜底：标题 + 开头一句，关键词取标题、意象和「」里的词 */
export function fallbackSummary(letter, character) {
  const [from, to] = sides(letter, character);
  const lines = String(letter.body || "").split("\n").map(v => v.trim()).filter(Boolean);
  const prose = (lines.length > 1 && /^[^\n]{1,24}[:：，,]$/.test(lines[0]) ? lines.slice(1) : lines).join("");
  const first = prose.match(/[^。！？!?]+[。！？!?]?/)?.[0] || prose;
  const quoted = [...String(letter.body || "").matchAll(/[「“《]([^」”》\n]{2,12})[」”》]/g)].map(m => m[1]);
  return {
    summary: `${from}写给${to}的信《${letter.subject}》，${cut(first, 50)}`,
    keywords: cleanKeywords([letter.subject, letter.meta?.imagery, ...quoted]),
  };
}

export function cleanKeywords(list) {
  return [...new Set((list || []).map(v => String(v ?? "").replace(/[《》「」“”"'\s]/g, "").trim())
    .filter(v => Array.from(v).length >= 2 && Array.from(v).length <= 16))].slice(0, 8);
}

export function parseSummary(text) {
  const raw = stripThink(String(text ?? ""));
  const summary = raw.match(/<summary>([^]*?)<\/summary>/i)?.[1]?.trim();
  const keywords = raw.match(/<keywords>([^]*?)<\/keywords>/i)?.[1] ?? "";
  if (!summary) return null;
  return { summary: cut(summary.replace(/\s+/g, " "), 120), keywords: cleanKeywords(keywords.split(/[、，,;；\n]/)) };
}

/** 用写信的同一个模型总结；Codex 正忙或没配模型就用兜底（不抢她的聊天） */
export async function summarizeLetter(letter, settings = {}, { allowCodex = true } = {}) {
  const cfg = settings.modelPresetId ? await configForModelPreset(settings.modelPresetId).catch(() => getConfig()) : await getConfig();
  const character = letter.character || roleName(cfg);
  const [from, to] = sides(letter, character);
  const prompt = `下面是一封${from}写给${to}的信。请帮${character}记住它：\n` +
    "1. 用 1–2 句中文写下这封信说了什么：谁写给谁、提到的具体的人事物、约定或心情。不超过 80 字，不评价、不抒情。\n" +
    "2. 列出 3–8 个之后聊天时可能被提起的关键词：具体名词、地点、歌名、事件，每个 2–8 个字，用顿号分隔。\n" +
    "只输出下面两组标签，不写别的：\n<summary>总结</summary>\n<keywords>关键词、关键词</keywords>\n\n" + letterText(letter);
  const usable = cfg.apiMode === "codex" ? allowCodex && !codexBridge().busy : Boolean(cfg.apiKey && cfg.proxyUrl);
  if (usable) {
    try {
      const parsed = parseSummary(await ask(cfg, prompt, null, "你在帮忙记一封信的要点。只输出要求的两组标签，不调用其他工具。"));
      if (parsed) {
        const fallback = fallbackSummary(letter, character);
        return { ...parsed, keywords: parsed.keywords.length ? parsed.keywords : fallback.keywords, source: "model" };
      }
    } catch {}
  }
  return { ...fallbackSummary(letter, character), source: "fallback" };
}

/** 按现有记忆的写法落一条「事件」记忆，来源标成这封信 */
export async function rememberLetter(letter, { summary, keywords }, { dir = DATA_DIR, character = "TA" } = {}) {
  const [from, to] = sides(letter, letter.character || character);
  const at = letter.delivered_at || letter.created_at;
  const date = calendar(at).date;
  const now = Date.now();
  const item = {
    tab: "summary", kind: "event", title: cut(`信件 · ${letter.subject}`, 60),
    text: `${date} ${from}写给${to}的信《${letter.subject}》：${summary}（信件 id：${letter.id}）`,
    cues: keywords.slice(0, 8), date, pinned: false, status: "active", importance: 3,
    source: { type: "letter", letterId: letter.id, from: isHers(letter) ? "user" : "echo" },
    createdAt: now, updatedAt: now,
  };
  // 同一封信重试也只写一条（Serein 按 operation 去重）
  if (shared) return (await sharedMemory("create", { ...item, operation: `echo-letter:${letter.id}` }))?.id || "";
  const file = paths.store(dir);
  const store = await readJSON(file, { memory: [], reminders: [] });
  store.memory = Array.isArray(store.memory) ? store.memory : [];
  const existing = store.memory.find(row => row?.source?.type === "letter" && row.source.letterId === letter.id);
  if (existing) Object.assign(existing, { ...item, id: existing.id, createdAt: existing.createdAt });
  else store.memory.unshift({ id: uid(), ...item });
  await writeJSON(file, store);
  return existing?.id || store.memory[0].id;
}

// 复用记忆召回（向量 + 重排）：文档就是每封信的总结，命中即带原文
let documents = [];
const vectorRecall = createMemoryRecall(async () => ({ memory: documents }));

function keywordScore(letter, hay) {
  let score = 0;
  for (const key of letter.keywords || []) if (hay.includes(key.toLowerCase())) score += 1;
  const subject = String(letter.subject || "").toLowerCase();
  if (Array.from(subject).length >= 2 && hay.includes(subject)) score += 2;
  return score;
}

/** 挑出最相关的至多 2 封信。query 是她最近说的话和上下文 */
export async function recallLetters(letters, query, { vector = true, timeout = 1500 } = {}) {
  const hay = String(query || "").toLowerCase().slice(-2000);
  if (!hay.trim() || !letters.length) return [];
  const scores = new Map();
  for (const letter of letters) {
    const score = keywordScore(letter, hay);
    if (score) scores.set(letter.id, score);
  }
  const summarized = letters.filter(row => row.summary);
  // 关键词已经挑够了就不再走向量，免得每轮聊天多等
  if (vector && summarized.length && scores.size < MAX_INJECTED) {
    documents = summarized.map(row => ({ id: row.id, tab: "summary", title: row.subject, text: row.summary }));
    const hits = await Promise.race([
      vectorRecall(cut(hay, 1000), MAX_INJECTED).catch(() => []),
      new Promise(resolve => setTimeout(resolve, timeout, [])),
    ]);
    for (const hit of hits) scores.set(hit.id, (scores.get(hit.id) || 0) + 1 + hit.score);
  }
  // 「那封信」「回信」这类说法但没命中具体内容：带最近一封
  if (!scores.size && /(?:那|这|上|上一|你的|我的|回|写的)封信|回信|信里/.test(hay)) {
    const latest = [...letters].sort((a, b) => (b.delivered_at || b.created_at) - (a.delivered_at || a.created_at))[0];
    if (latest) scores.set(latest.id, 0.5);
  }
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, MAX_INJECTED)
    .map(([id]) => letters.find(row => row.id === id)).filter(Boolean);
}

export function letterContextText(letter, character) {
  const [from, to] = sides(letter, letter.character || character);
  const at = calendar(letter.delivered_at || letter.created_at);
  const body = Array.from(letterText(letter));
  return `${from}写给${to} · ${at.date} ${at.weekday}\n${body.length > MAX_LETTER_CHARS ? body.slice(0, MAX_LETTER_CHARS).join("") + "…（后面略）" : body.join("")}`;
}
