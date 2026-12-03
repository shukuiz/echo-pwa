import { jsonFetch } from "./api";

export const mailReasons = { self: "自己想写", absent: "久未见", anniversary: "纪念日", request: "你要的" };
export type MailReason = keyof typeof mailReasons;
export type MailLength = "short" | "normal" | "long";

export type Letter = {
  id: string; subject: string; body: string; ps: string; reason: MailReason;
  character: string; signature: string; created_at: number; sent_at: number | null;
  send_status: "sent" | "failed" | "local"; error: string; read: boolean; starred: boolean;
  meta: { weekday: string; timeOfDay: string; weather: string; imagery: string };
};

export type PendingLetter = { id: string; reason: MailReason; due_at: number; writing: boolean };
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

export const mailApi = {
  list: () => get<{ letters: Letter[]; unread: string | null; writing: PendingLetter | null }>(base),
  unread: () => get<{ unread: string | null }>(base + "?unread=1"),
  get: (id: string) => get<Letter>(path(id)),
  patch: (id: string, patch: Partial<Pick<Letter, "read" | "starred">>) => write<Letter>(path(id), "PATCH", patch),
  remove: (id: string) => write(path(id), "DELETE"),
  resend: (id: string) => write<Letter>(path(id) + "/resend", "POST"),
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

export function letterParagraphs(letter: Letter) {
  const text = letter.signature && letter.body.endsWith(letter.signature)
    ? letter.body.slice(0, -letter.signature.length).trimEnd() : letter.body;
  return text.trim().split(/\n[ \t]*\n+/);
}

export function letterPreview(letter: Letter) {
  const paragraphs = letterParagraphs(letter);
  const [first, ...rest] = paragraphs;
  const prose = (/^[^\n]{1,24}[:：]$/.test(first) && rest.length ? rest : paragraphs).join(" ").replace(/\s+/g, " ");
  const chars = Array.from(prose);
  return chars.length > 20 ? chars.slice(0, 20).join("") + "…" : prose;
}
