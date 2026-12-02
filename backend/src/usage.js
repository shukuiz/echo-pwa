// tokens 日志：每一轮花了多少 tokens、花在哪几块（系统提示 / 记忆 / 世界书 / 聊天历史 / 输出）
// 接口的输入用量可信时按真实总数缩放，缺失或明显偏低时用本地估算。
import path from "node:path";
import { readJSON, writeJSON, DATA_DIR } from "./storage.js";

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
export function logUsage(row) {
  const entry = { at: Date.now(), ...row };
  writing = writing.then(async () => {
    const list = await readJSON(file(), []);
    const rows = Array.isArray(list) ? list : [];
    rows.push(entry);
    await writeJSON(file(), rows.slice(-MAX_ROWS));
  }).catch(() => {});
  return writing;
}

/** 最后一次有明细的回复（含通话），只读当前窗的记录。 */
export async function latestWorldbookUsage(windowId) {
  if (!windowId) return undefined;
  await writing;
  const list = await readJSON(file(), []);
  return (Array.isArray(list) ? list : []).findLast((row) => row?.windowId === windowId && Array.isArray(row.worldbooks))?.worldbooks;
}

/** 最近 days 天的日志 + 每天合计 */
export async function readUsage(days = 7) {
  const since = Date.now() - Math.max(1, Math.min(90, days)) * 86400_000;
  const list = await readJSON(file(), []);
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && r.at >= since);
  return { rows: rows.slice(-600).reverse() };
}
