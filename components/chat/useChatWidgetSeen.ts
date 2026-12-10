"use client";

import { useEffect } from "react";
import { useBeauty } from "@/lib/beauty";
import { chatWidgetBinding, seenChatMessage, type ChatWidgetMessage, type ChatWidgetSettings } from "@/lib/chat-widget";

export function useChatWidgetSeen(messages: readonly ChatWidgetMessage[], windowId: string | null, current: boolean, enabled: boolean) {
  const { b, ready, setB } = useBeauty();
  const hasWidgets = b.items.some((item) => item.kind === "w" && item.type === "chat");
  const latest = enabled && hasWidgets ? seenChatMessage(messages, windowId) : undefined;
  const id = latest?.id, at = latest?.at;

  useEffect(() => {
    if (!ready || !current || !id || at === undefined) return;
    const mark = () => {
      if (document.hidden) return;
      const applies = (chat: ChatWidgetSettings) =>
        chatWidgetBinding(chat.windowId, windowId) !== chat.windowId
        || chat.lastSeen?.windowId !== windowId
        || (chat.lastSeen.id !== id && chat.lastSeen.at <= at);
      setB((prev) => {
        const items = prev.items.map((item) => item.kind === "w" && item.type === "chat" && item.chat && applies(item.chat)
          ? { ...item, chat: { ...item.chat, windowId: chatWidgetBinding(item.chat.windowId, windowId), lastSeen: { id, at, windowId } } }
          : item);
        return items.some((item, index) => item !== prev.items[index]) ? { items } : {};
      });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [ready, id, at, windowId, current, setB]);
}
