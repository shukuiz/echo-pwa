// tokens 日志的颜色、名字和格式（悬浮球、tokens app、一轮明细共用）
import type { Usage, UsageParts, WorldbookInjection } from "./model";

export const PARTS: { key: keyof UsageParts; label: string; color: string; hint: string }[] = [
  { key: "history", label: "聊天历史", color: "#6e88ae", hint: "最近的聊天记录" },
  { key: "memory", label: "记忆", color: "#8ca2c4", hint: "记忆本 + 续接资料（Serein 召回的不在这里）" },
  { key: "system", label: "系统提示", color: "#c4d0e2", hint: "说明书 + 技能 + 思考提示" },
  { key: "worldbook", label: "世界书", color: "#70aab2", hint: "这一轮注入的世界书" },
  { key: "output", label: "输出", color: "#c4dee2", hint: "这条回复（含思考）" },
];

export const fmtK = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(Math.round(n || 0)));
export const fmtMs = (ms?: number) => (!ms ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s` : `${Math.round(ms)} ms`);
export const totalOf = (u: Usage) => (u.in || 0) + (u.out || 0);

/** 缓存命中率 = 命中缓存的输入 / 全部输入。只算接口真实报了用量的轮次，估算的不算 */
type CacheLike = { in: number; cached?: number; real?: boolean };
export const cacheRate = (u: CacheLike) => (u.real && u.in > 0 ? Math.min(1, (u.cached || 0) / u.in) : undefined);
/** 多轮合起来的命中率（按输入量加权，不是简单平均） */
export function avgCacheRate(list: CacheLike[]) {
  let input = 0, hit = 0;
  for (const u of list) if (u.real && u.in > 0) { input += u.in; hit += Math.min(u.in, u.cached || 0); }
  return input > 0 ? hit / input : undefined;
}
export const fmtRate = (r?: number) => (r === undefined ? "" : `${Math.round(r * 100)}%`);

export function worldbookInjectionLabel(book: WorldbookInjection) {
  switch (book.status) {
    case "all": return `全部（${book.injectedTokens} token）`;
    case "partial": return `截断（${book.injectedTokens}/${book.totalTokens} token）`;
    case "over_limit": return "未注入（超上限）";
    case "no_match": return "未注入（没有命中的启用条目）";
  }
}

/** Codex 额度的重置时间：几小时后 / 周几 */
export function resetText(resetsAt: number | null | undefined) {
  if (!resetsAt) return "";
  const ms = resetsAt * 1000 - Date.now();
  if (ms <= 0) return "快恢复了";
  if (ms < 24 * 3600_000) {
    const h = Math.floor(ms / 3600_000), m = Math.round((ms % 3600_000) / 60_000);
    return h ? `${h}:${String(m).padStart(2, "0")} 后满` : `${m} 分钟后满`;
  }
  return `周${"日一二三四五六"[new Date(resetsAt * 1000).getDay()]}重置`;
}

/** 按本机日期分组（她在东八区，跟着手机的时区走） */
export const dayKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
