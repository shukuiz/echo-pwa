import type { Msg } from "./model";

export function composerAction(text: string, attachments = 0) {
  return text.trim() || attachments ? "send" : "reply";
}

export function pendingUserMessages(history: readonly Msg[], room?: Msg["room"]) {
  const pending: Msg[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i];
    if (message.note === "共看" || message.room !== room || message.call || message.proactive ||
      (message.kind === "pat" && (message.role === "echo" || message.patSelf || message.patQuiet))) continue;
    if (message.role === "echo" && message.status !== "error" && message.status !== "streaming" && (message.status !== "stopped" || !!message.text)
      && (message.genId || !message.card || message.card.type !== "song")) break;
    if (message.role === "user") pending.unshift(message);
  }
  return pending;
}

export function messageSide(role: string) {
  return role === "user" ? "me" : "ai";
}
