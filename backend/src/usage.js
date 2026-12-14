// tokens 日志：每一轮花了多少 tokens、花在哪几块（系统提示 / 记忆 / 世界书 / 聊天历史 / 输出）
// 接口的输入用量可信时按真实总数缩放，缺失或明显偏低时用本地估算。
import { randomUUID } from "node:crypto";
import { indexFile } from "./windows-store.js";
import path from "node:path";
import { readJSON, writeJSONAtomic, DATA_DIR } from "./storage.js";

const MAX_ROWS = 4000;
const file = () => path.join(DATA_DIR, "memory", "usage-log.json");

/** 粗估 tokens：中日韩文字大约一个字一个 token，其它字符大约 4 个一个 */
export function estTokens(text, { roundUp = true } = {}) {
  const s = String(text || "");
  if (!s) return 0;
  const cjk = (s.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g) || []).length;
  const estimate = cjk + (s.length - cjk) / 4;
  return roundUp ? Math.ceil(estimate) : estimate;
}

export const PART_KEYS = ["system", "memory", "worldbook", "history", "output"];

/**
 * 拼出这一轮的用量。parts 传各块原文（字符串），real = 接口返回的 { input, output }（可能没有）
 */
export function buildUsage({ parts, real, model, via, firstMs, ms }) {
  const est = Object.fromEntries(PART_KEYS.map((k) => [k, estTokens(parts?.[k])]));
  const estIn = est.system + est.memory + est.worldbook + est.history;
  const hasInput = Number.isFinite(real?.input) && real.input > 0;
  const underreported = hasInput && real.input < estIn * 0.2;
  const useReportedInput = hasInput && !underreported;
  const input = useReportedInput ? Math.round(real.input) : estIn;
  const output = !underreported && Number.isFinite(real?.output) && real.output > 0 ? Math.round(real.output) : est.output;
  const scaleIn = estIn > 0 ? input / estIn : 0;
  const out = {
    in: input,
    out: output,
    cached: useReportedInput && Number.isFinite(real.cached) && real.cached > 0 ? Math.round(real.cached) : 0,
    real: useReportedInput,
    ...(underreported ? { estimateReason: "input_underreported" } : {}),
    parts: {
      system: Math.round(est.system * scaleIn),
      memory: Math.round(est.memory * scaleIn),
      worldbook: Math.round(est.worldbook * scaleIn),
      history: Math.round(est.history * scaleIn),
      output,
    },
    ...(model ? { model: String(model).slice(0, 80) } : {}),
    ...(via ? { via } : {}),
    ...(firstMs > 0 ? { firstMs: Math.round(firstMs) } : {}),
    ...(ms > 0 ? { ms: Math.round(ms) } : {}),
  };
  return out;
}

/** 从流里的一段 JSON 抠出真实用量（OpenAI chat/completions、/responses、Anthropic 兼容层都认） */
export function usageFromPayload(json) {
  const u = json?.usage || json?.response?.usage || json?.message?.usage;
  if (!u || typeof u !== "object") return null;
  const input = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
  const output = Number(u.completion_tokens ?? u.output_tokens ?? 0);
  const cached = Number(u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ?? u.cache_read_input_tokens ?? 0);
  if (!(input > 0) && !(output > 0)) return null;
  return { input, output, cached };
}

let writing = Promise.resolve();

/** 记一行日志（异步排队写，不拖慢回复） */
const detailsFile = () => path.join(DATA_DIR, "memory", "usage-details.json");
const listOf = async path => {
  const rows = await readJSON(path, []);
  return Array.isArray(rows) ? rows : [];
};
export function logUsage({ messages, raw, ...row }, detail) {
  const entry = { at: Date.now(), kind: "聊天", ok: true, ...row, id: randomUUID() };
  const full = detail || { messages, raw };
  writing = writing.then(async () => {
    if (!entry.windowId) entry.windowId = (await readJSON(indexFile(), {}))?.activeId || "w1";
    const rows = await listOf(file());
    rows.push(entry);
    await writeJSONAtomic(file(), rows.slice(-MAX_ROWS), { mode: 0o600 });
    const details = await listOf(detailsFile());
    details.push({ id: entry.id, messages: full.messages, raw: full.raw, error: full.error });
    await writeJSONAtomic(detailsFile(), details.slice(-20), { mode: 0o600 });
  }).catch(() => console.warn("[usage] 调用记录写入失败"));
  return writing;
}

export async function usageDetail(id) {
  await writing;
  return (await listOf(detailsFile())).find(row => row.id === id && row.messages) || null;
}

/** 最后一次有明细的回复（含通话），只读当前窗的记录。 */
export async function latestWorldbookUsage(windowId) {
  if (!windowId) return undefined;
  await writing;
  const list = await readJSON(file(), []);
  return (Array.isArray(list) ? list : []).findLast((row) => row?.windowId === windowId && Array.isArray(row.worldbooks))?.worldbooks;
}

/** 最近 days 天的日志 + 每天合计 */
export async function readUsage(days = 7, { sessionId, windowId, kind, before, limit } = {}) {
  await writing;
  if (windowId === "current") windowId = (await readJSON(indexFile(), {}))?.activeId || "w1";
  const since = sessionId || windowId ? 0 : Date.now() - Math.max(1, Math.min(90, days)) * 86400_000;
  const all = (await listOf(file())).reverse().filter(r => r && r.at >= since &&
    (!sessionId || r.sessionId === sessionId) && (!windowId || r.windowId === windowId));
  const counts = {};
  const rows = [];
  let tokens = 0;
  for (const r of all) {
    r.kind ||= "聊天";
    r.id ||= "old-" + r.at + "-" + (r.msgId || "");
    for (const k of [r.kind, ...(r.tags || [])]) counts[k] = (counts[k] || 0) + 1;
    if (kind && kind !== r.kind && !r.tags?.includes(kind)) continue;
    tokens += (r.in || 0) + (r.out || 0);
    rows.push(r);
  }
  const start = before ? rows.findIndex(r => r.id === before) + 1 : 0;
  const page = rows.slice(start, start + Math.min(MAX_ROWS, Math.max(1, Number(limit) || MAX_ROWS)));
  return { rows: page, counts, total: rows.length, all: all.length, tokens,
    next: start + page.length < rows.length ? page.at(-1)?.id : undefined };
}
