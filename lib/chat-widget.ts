import type { Msg } from "./model";
import type { HistoryMessage } from "./api";
import { adaptTint, contrastRatio } from "./tint-adapt";
import { parseEchoActions } from "./echo-actions";

export const CHAT_WIDGET_STYLES = [
  { id: "a", name: "通知式", size: "m", dimensions: "4×2" },
  { id: "b", name: "对话式", size: "m", dimensions: "4×2" },
  { id: "c", name: "小号", size: "s", dimensions: "2×2" },
  { id: "d", name: "只放头像", size: "s", dimensions: "2×2" },
] as const;

export type ChatWidgetStyle = (typeof CHAT_WIDGET_STYLES)[number]["id"];
export type ChatWidgetMessage = Pick<Msg, "id" | "role" | "text" | "at" | "status">;
type SeenMessage = { id: string; at: number; windowId: string | null };

export type ChatWidgetAppearance = { mode: "desktop" | "custom" | "none"; color: string; strength: number; opacity: number };
export const DEFAULT_CHAT_WIDGET_APPEARANCE: ChatWidgetAppearance = { mode: "desktop", color: "#A8899A", strength: 0, opacity: 100 };

export function chatWidgetAppearance(appearance?: ChatWidgetAppearance, desktopColor?: string) {
  if (!appearance) return undefined;
  const { mode, color, strength, opacity } = appearance;
  const tinted = adaptTint(mode === "desktop" ? desktopColor ?? color : color, "light", mode === "none" ? 0 : strength);
  const alpha = opacity / 100;
  // Keep readable ink even at zero tint/opacity. The clear material blurs the wallpaper underneath.
  const text = contrastRatio(tinted.text, tinted.surface) >= 4.5 ? tinted.text : "#171717";
  return { "--chat-widget-color": tinted.surface, "--chat-widget-alpha": alpha, "--chat-widget-ink": text };
}

export type ChatWidgetSettings = {
  style: ChatWidgetStyle;
  windowId: string | null;
  showMessages: boolean;
  appearance?: ChatWidgetAppearance;
  lastSeen?: SeenMessage;
};

export const DEFAULT_CHAT_WIDGET: ChatWidgetSettings = { style: "a", windowId: null, showMessages: true };

export function chatWidgetSize(style: ChatWidgetStyle) {
  return CHAT_WIDGET_STYLES.find(({ id }) => id === style)?.size ?? "m";
}

const validWindow = (id: unknown): id is string => typeof id === "string" && /^w[0-9a-z-]{1,40}$/.test(id);

export function cleanChatWidget(raw: unknown): ChatWidgetSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CHAT_WIDGET };
  const value = raw as Partial<ChatWidgetSettings>;
  const style = CHAT_WIDGET_STYLES.find(({ id }) => id === value.style)?.id ?? DEFAULT_CHAT_WIDGET.style;
  const windowId = validWindow(value.windowId) ? value.windowId : null;
  const settings: ChatWidgetSettings = { style, windowId, showMessages: value.showMessages !== false };
  const look = value.appearance;
  if (look && typeof look === "object") {
    const fallback = DEFAULT_CHAT_WIDGET_APPEARANCE;
    const amount = (n: number, fallback: number) => Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
    settings.appearance = {
      mode: look.mode === "custom" || look.mode === "none" ? look.mode : "desktop",
      color: typeof look.color === "string" && /^#[a-f0-9]{6}$/i.test(look.color) ? look.color : fallback.color,
      strength: amount(look.strength, fallback.strength),
      opacity: amount(look.opacity, fallback.opacity),
    };
  }
  const seen = value.lastSeen;
  if (seen && typeof seen.id === "string" && seen.id.length > 0 && seen.id.length <= 128
    && Number.isFinite(seen.at) && seen.at >= 0 && (seen.windowId === null || validWindow(seen.windowId))
    && (!windowId || seen.windowId === windowId)) {
    settings.lastSeen = { id: seen.id, at: seen.at, windowId: seen.windowId };
  }
  return settings;
}

export function chatWidgetMessages<T extends ChatWidgetMessage>(messages: readonly T[]) {
  return messages.filter((message) => message.status !== "streaming" && message.status !== "error");
}

export function widgetHistory(messages: readonly HistoryMessage[]): ChatWidgetMessage[] {
  return messages.map((message, index) => {
    const text = message.text ?? "";
    return {
      id: message.id || `legacy:${message.at ?? 0}:${message.role}:${index}`,
      role: message.role,
      text: message.role === "echo" ? parseEchoActions(text).text : text,
      at: message.at ?? 0,
      status: message.status ?? undefined,
    };
  });
}

export function seenChatMessage(messages: readonly ChatWidgetMessage[], windowId: string | null): SeenMessage | undefined {
  const message = chatWidgetMessages(messages).filter((item) => item.role === "echo").at(-1);
  return message ? { id: message.id, at: message.at, windowId } : undefined;
}

export function chatWidgetUnread(messages: readonly ChatWidgetMessage[], windowId: string | null, lastSeen?: SeenMessage) {
  const seen = lastSeen?.windowId === windowId ? lastSeen : undefined;
  const visible = chatWidgetMessages(messages);
  const index = seen ? visible.findIndex((message) => message.id === seen.id) : -1;
  return visible.slice(index + 1).filter((message) =>
    message.role === "echo" && (index >= 0 || !seen || message.at > seen.at)
  ).length;
}

export function chatWidgetTime(at: number | undefined, now: Date): string {
  if (!at || !Number.isFinite(at)) return "";
  const age = now.getTime() - at;
  if (age >= 0 && age < 60_000) return "now";
  const day = new Date(at);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (at >= today.getTime() && day.toDateString() === today.toDateString()) {
    return [day.getHours(), day.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  }
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (at >= yesterday.getTime() && at < today.getTime()) return "Yesterday";
  return `${day.getMonth() + 1}/${day.getDate()}`;
}
