import type { ProactiveStatus } from "./api";

type Entry = ProactiveStatus["log"][number];
type Source = "log" | "chat";
const prefix = "echo-proactive-read-v1:";
export const receiptTime = (at: Entry["at"]) => typeof at === "number" ? at : Date.parse(at);
export const isProactiveReceipt = (key: string | null) => !!key?.startsWith(prefix);

// No message content is stored. Separate keys let two tabs acknowledge different messages.
export function markProactiveRead(source: Source, at: number) {
  if (!Number.isFinite(at)) return;
  try { localStorage.setItem(prefix + source + ":" + at, "1"); } catch {}
}

export function unreadProactive(log: Entry[]) {
  if (!log.length) return 0;
  const runs = [...log].sort((a, b) => receiptTime(b.at) - receiptTime(a.at));
  const oldest = receiptTime(runs[runs.length - 1].at);
  const seenChat: number[] = [];
  const seenLog = new Set<number>();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const [source, stamp] = key.slice(prefix.length).split(":");
      const at = Number(stamp);
      if (at < oldest) localStorage.removeItem(key);
      else if (source === "chat") seenChat.push(at);
      else if (source === "log") seenLog.add(at);
    }
  } catch {}
  // The backend serializes wakes. log.at is the start of a wake, chat.at is the
  // actual send inside it. Skipped wakes also delimit the previous send.
  return runs.filter((entry, i) => {
    if (!entry.message) return false;
    const start = receiptTime(entry.at), next = i ? receiptTime(runs[i - 1].at) : Infinity;
    return !seenLog.has(start) && !seenChat.some(at => at >= start && at < next);
  }).length;
}
