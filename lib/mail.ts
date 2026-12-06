import { jsonFetch, readJson } from "./api";
import { invalidateReads } from "./read-cache";
import { dropCached, peekCached, readCached, writeCached } from "./mail-cache";
import type { Stationery } from "./stationery";

export const mailReasons = { self: "自己想写", absent: "久未见", anniversary: "纪念日", request: "你要的", reply: "回你的信" };
export type MailReason = keyof typeof mailReasons;
export type MailLength = "short" | "normal" | "long";

export type Letter = {
  id: string; subject: string; body: string; ps: string; reason: MailReason;
  character: string; signature: string; created_at: number; sent_at: number | null;
  send_status: "sent" | "failed" | "local"; error: string; read: boolean; starred: boolean;
  meta: { weekday: string; timeOfDay: string; weather: string; imagery: string };
  from?: "echo"; stationery?: Stationery; reply_to?: string; preview?: string;
};

/** 她写的信 */
export type HerLetter = {
  id: string; from: "user"; subject: string; body: string; ps: string; character: string;
  created_at: number; mode: "now" | "slow"; deliver_at: number; delivered_at: number | null;
  stationery: Stationery; reply_status: "waiting" | "writing" | "done" | "failed"; reply_id: string | null; starred: boolean;
};
export type AnyLetter = Letter | HerLetter;
export const isHers = (letter: { from?: string }): letter is HerLetter => letter.from === "user";

/** 列表里的一行：只有摘要，正文点开再拿 */
export type LetterRow = {
  id: string; from: "echo" | "user"; subject: string; preview: string; created_at: number; character?: string;
  stationery?: Stationery; reason?: MailReason; read?: boolean; starred?: boolean;
  send_status?: Letter["send_status"]; sent_at?: number | null; error?: string; reply_to?: string;
  mode?: HerLetter["mode"]; deliver_at?: number; delivered_at?: number | null;
  reply_status?: HerLetter["reply_status"]; reply_id?: string | null;
};

export type PendingLetter = { id: string; reason: MailReason; due_at: number; writing: boolean };
export type Inbox = { letters: LetterRow[]; sent: LetterRow[]; pending: PendingLetter[]; quota?: MailQuota; writing: PendingLetter | null; unread: string | null;
  /** 后端还是旧版：没有写信 / 往来 */
  legacy: boolean };
export type PostInput = { subject: string; body: string; ps?: string; mode: "now" | "slow"; stationery: Stationery };
export type MailQuota = { today: number; week: number };
export type MailSettings = {
  email: string; senderName: string; resendKey: string; allowSelf: boolean; absentHours: number;
  weekly: boolean; weekday: number; anniversaries: { name: string; date: string; repeat: boolean }[];
  dailyMax: number; weeklyMax: number; quietStart: string; quietEnd: string; modelPresetId: string; prompt: string;
  defaultSenderName: string; defaultPrompt: string; modelPresets: { id: string; name: string; model: string }[];
};

const base = "/api/mail";
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;
const get = <T,>(path: string) => jsonFetch<T>(path, { cache: "no-store" });
const write = <T,>(path: string, method: string, body?: unknown) =>
  jsonFetch<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

// 最近一次列表：点开信时先用它画信封和标题，不等网络
const rows = new Map<string, LetterRow>();
export const peekRow = (id: string) => rows.get(id);
/** 角色名：取最近一封信上的署名，没有就叫「他」 */
export function characterName() {
  for (const row of rows.values()) if (row.character) return row.character;
  return "他";
}

function rowOf(letter: AnyLetter): LetterRow {
  const { body: _body, ps: _ps, ...rest } = letter as AnyLetter & { meta?: unknown; signature?: unknown };
  const { meta: _meta, signature: _signature, ...row } = rest as typeof rest & { meta?: unknown; signature?: unknown };
  return { ...(row as LetterRow), from: isHers(letter) ? "user" : "echo", preview: letterPreview(letter, 40) };
}

/** 缓存里的正文 + 最新的状态（已读、收藏、寄送、回信进度） */
function fresh<T extends AnyLetter>(letter: T): T {
  const row = rows.get(letter.id);
  if (!row) return letter;
  const { preview: _preview, ...state } = row;
  return { ...letter, ...state } as T;
}
function keep<T extends AnyLetter>(letter: T): T {
  writeCached(letter.id, letter);
  return letter;
}
export const cachedLetter = (id: string) => { const hit = peekCached<AnyLetter>(id); return hit && fresh(hit); };

const inflight = new Map<string, Promise<AnyLetter>>();
function fetchLetter(id: string) {
  let task = inflight.get(id);
  if (!task) {
    // 点开会把信标成已读：作废信箱的共用读取，回到列表拿到的是新的
    task = get<AnyLetter>(path(id)).then(keep).finally(() => { inflight.delete(id); invalidateReads(base); });
    inflight.set(id, task);
  }
  return task;
}

export const mailApi = {
  list: () => get<{ letters: Letter[]; unread: string | null; writing: PendingLetter | null }>(base),
  /** 信箱 + 往来 + 待寄 + 额度，一次拿齐；旧后端回退到老接口 */
  async inbox(): Promise<Inbox> {
    const data = await readJson<Partial<Inbox> & { summary?: boolean; letters: (LetterRow | Letter)[] }>(base + "?summary=1");
    let inbox: Inbox;
    if (data.summary) inbox = { letters: data.letters as LetterRow[], sent: data.sent || [], pending: data.pending || [], quota: data.quota,
      writing: data.writing || null, unread: data.unread || null, legacy: false };
    else {
      // 旧后端：列表里本来就有正文，顺手存进缓存，点开就不用再等
      const full = data.letters as Letter[];
      full.forEach(keep);
      const [pending, quota] = await Promise.all([mailApi.pending(), mailApi.quota().catch(() => undefined)]);
      inbox = { letters: full.map(rowOf), sent: [], pending, quota, writing: data.writing || null, unread: data.unread || null, legacy: true };
    }
    rows.clear();
    for (const row of [...inbox.letters, ...inbox.sent]) rows.set(row.id, row);
    return inbox;
  },
  unread: () => get<{ unread: string | null }>(base + "?unread=1"),
  /** 有缓存直接给缓存（正文不会变），没有才走网络；同一封并发只请求一次 */
  async get(id: string): Promise<Letter> {
    const hit = await readCached<AnyLetter>(id);
    return (hit ? fresh(hit) : await fetchLetter(id)) as Letter;
  },
  /** 强制走网络（重发、等回信时刷新状态） */
  refresh: (id: string) => fetchLetter(id),
  /** 列表出来后，闲时把还没读过的几封先拿下来 */
  prefetch(ids: string[]) {
    const run = async () => { for (const id of ids.slice(0, 4)) if (!(await readCached(id))) await fetchLetter(id).catch(() => {}); };
    const idle = (window as Window & { requestIdleCallback?: (fn: () => void) => void }).requestIdleCallback;
    if (idle) idle(() => void run()); else window.setTimeout(() => void run(), 600);
  },
  async patch(id: string, patch: Partial<Pick<Letter, "read" | "starred">>) {
    const row = rows.get(id);
    if (row) rows.set(id, { ...row, ...patch });
    return keep(await write<Letter>(path(id), "PATCH", patch));
  },
  async remove(id: string) {
    const result = await write(path(id), "DELETE");
    dropCached(id);
    rows.delete(id);
    return result;
  },
  resend: (id: string) => write<Letter>(path(id) + "/resend", "POST").then(keep),
  send: (input: PostInput) => write<{ letter: HerLetter }>(base + "/send", "POST", input).then(result => ({ letter: keep(result.letter) })),
  pending: () => get<PendingLetter[]>(base + "/pending"),
  cancel: (id: string) => write(base + "/pending/" + encodeURIComponent(id), "DELETE"),
  request: (input: { letter_request?: string; length?: MailLength; sendEmail?: boolean; pendingId?: string }) =>
    write<{ letter?: Letter; pending?: PendingLetter }>(base + "/request", "POST", input),
  quota: () => get<MailQuota>(base + "/quota"),
  settings: () => get<MailSettings>(base + "/settings"),
  save: (settings: Partial<MailSettings>) => write<MailSettings>(base + "/settings", "PUT", settings),
  test: () => write(base + "/settings/test", "POST"),
};

export const MAIL_CHANGED = "echo:mail-changed";
export function mailChanged() { window.dispatchEvent(new Event(MAIL_CHANGED)); }

export function formatMailDate(at: number, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("zh-CN", {
    ...options, timeZone: "Asia/Shanghai",
  }).format(at);
}

export function mailPaperDate(at: number, includeDay = true) {
  const date = new Date(at + 8 * 3600_000);
  const numerals = "〇一二三四五六七八九";
  const number = (n: number) => n < 10 ? numerals[n] :
    (n >= 20 ? numerals[Math.floor(n / 10)] : "") + "十" + (n % 10 ? numerals[n % 10] : "");
  return number(date.getUTCMonth() + 1) + "月" + (includeDay ? number(date.getUTCDate()) + "日" : "");
}

export function letterParagraphs(letter: { body: string; signature?: string }) {
  const text = letter.signature && letter.body.endsWith(letter.signature)
    ? letter.body.slice(0, -letter.signature.length).trimEnd() : letter.body;
  return text.trim().split(/\n[ \t]*\n+/);
}

export function letterPreview(letter: { body?: string; signature?: string; preview?: string }, max = 20) {
  if (letter.body === undefined) {
    const chars = Array.from(letter.preview || "");
    return chars.length > max ? chars.slice(0, max).join("") + "…" : chars.join("");
  }
  const paragraphs = letterParagraphs(letter as { body: string; signature?: string });
  const [first, ...rest] = paragraphs;
  const prose = (/^[^\n]{1,24}[:：]$/.test(first) && rest.length ? rest : paragraphs).join(" ").replace(/\s+/g, " ");
  const chars = Array.from(prose);
  return chars.length > max ? chars.slice(0, max).join("") + "…" : prose;
}
