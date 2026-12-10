// 聊天记录只拉新增：内存里已经有这一次打开拿到的一份时，轮询 / 刷新带上 ?since=<version>，
// 服务器只回新增或改动的消息和被删的 id，在这里合并成完整的一份。
// - 只在内存里，不落盘；冷启动（内存里没有）一定拉全量，不会先显示旧数据。
// - 服务器说 full（换了窗口、记录被替换、since 太旧）就整份替换；旧后端不认 since 也是直接回全量，照样能用。
// - 合并后条数或最后一条对不上服务器给的 count / lastId，就当没合并成，马上补拉一次全量。
import { onReadsReset, refreshRead } from "./read-cache";

type Row = { id?: string | null };
export type HistorySnapshot<M extends Row> = { windowId?: string; messages: M[]; version?: string; remindSwitch?: boolean };
export type HistoryReply<M extends Row> = Omit<HistorySnapshot<M>, "messages"> & {
  messages?: M[];
  full?: boolean; unchanged?: boolean; delta?: boolean;
  deleted?: string[]; count?: number; lastId?: string | null;
};

/** 把服务器的回复合并到内存里那份上；合不上返回 null（调用方补拉全量） */
export function applyHistoryReply<M extends Row>(base: HistorySnapshot<M> | null, reply: HistoryReply<M>): HistorySnapshot<M> | null {
  const { windowId, version, remindSwitch } = reply;
  const meta = { windowId, ...(version ? { version } : {}), ...(typeof remindSwitch === "boolean" ? { remindSwitch } : {}) };
  if (reply.unchanged) {
    if (!base || base.windowId !== windowId) return null;
    return base.version === version && base.remindSwitch === remindSwitch ? base : { ...meta, messages: base.messages };
  }
  if (!reply.delta) {
    if (!Array.isArray(reply.messages)) return null;
    return { ...meta, messages: reply.messages };
  }
  if (!base || base.windowId !== windowId || !Array.isArray(reply.messages)) return null;
  const drop = new Set(reply.deleted ?? []);
  const changed = new Map(reply.messages.map(m => [m.id, m]));
  const kept = base.messages.filter(m => !drop.has(m.id ?? "")).map(m => changed.get(m.id) ?? m);
  const have = new Set(kept.map(m => m.id));
  const messages = [...kept, ...reply.messages.filter(m => !have.has(m.id))];
  if (messages.length !== reply.count || (messages.at(-1)?.id ?? null) !== (reply.lastId ?? null)) return null;
  return { ...meta, messages };
}

let mirror: HistorySnapshot<Row> | null = null;
onReadsReset(() => { mirror = null; });

/** 当前这次打开里内存中的那份（测试和调试用） */
export const historyMirror = () => mirror;

/**
 * 聊天记录读取：仍走 read-cache 的合并 / 5 秒复用；真正请求时内存里有就带 since。
 * fetchJson 只负责 GET 一个路径并解析 JSON。
 */
export function readHistory<M extends Row>(path: string, fetchJson: (path: string) => Promise<HistoryReply<M>>, maxAge?: number) {
  return refreshRead<HistorySnapshot<M>>(path, async () => {
    const base = mirror as HistorySnapshot<M> | null;
    let next = base?.version
      ? applyHistoryReply(base, await fetchJson(`${path}?since=${encodeURIComponent(base.version)}`))
      : null;
    next ||= applyHistoryReply<M>(null, await fetchJson(path));
    if (!next) throw new Error("聊天记录格式不正确");
    return next;
  }, maxAge, next => { mirror = next; });
}
