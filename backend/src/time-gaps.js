import { localTime } from "./local-time.js";

// 聊天记录本身不带时间，模型会把几个小时前的话当成「刚才」。
// 隔得久的地方，在她那条消息前面插一句时间提示；祂的消息不加，免得祂学着写时间。
// 只用绝对时间（月-日 时:分），同一段历史每轮渲染结果不变，不影响上游缓存。
export const GAP_MS = 60 * 60 * 1000;

export function messageTime(value) {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  const t = typeof n === "number" ? n : Date.parse(n);
  return Number.isFinite(t) && t > 0 ? t : null;
}

export function gapLabel(ms) {
  const hours = ms / GAP_MS;
  if (hours < 24) return `${Math.max(1, Math.round(hours))} 小时`;
  const days = Math.round(hours / 24);
  return `${days} 天`;
}

function stamp(at) {
  const { date, time } = localTime(at);
  return `${date.slice(5)} ${time}`;
}

/** times[i] 对应 history[i] 的发送时间（毫秒，可为 null）。返回带提示的新数组，原数组不动 */
export function markTimeGaps(history, times) {
  let prev = null;
  return history.map((message, i) => {
    const at = times[i] ?? null;
    let next = message;
    if (at != null && prev != null && at - prev >= GAP_MS && message.role === "user" && typeof message.content === "string") {
      next = { ...message, content: `【隔了 ${gapLabel(at - prev)} · 现在是 ${stamp(at)}】\n${message.content}` };
    }
    if (at != null) prev = at;
    return next;
  });
}
