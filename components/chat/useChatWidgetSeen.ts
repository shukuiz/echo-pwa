"use client";

import { useEffect } from "react";
import { useBeauty } from "@/lib/beauty";
import { seenChatMessage, type ChatWidgetMessage, type ChatWidgetSettings } from "@/lib/chat-widget";

export function useChatWidgetSeen(messages: readonly ChatWidgetMessage[], windowId: string | null, current: boolean, enabled: boolean) {
  const { b, ready, setB } = useBeauty();
  const hasWidgets = b.items.some((item) => item.kind === "w" && item.type === "chat");
  const latest = enabled && hasWidgets ? seenChatMessage(messages, windowId) : undefined;
  const id = latest?.id, at = latest?.at;

  useEffect(() => {
    if (!ready || !id || at === undefined) return;
    const mark = () => {
      if (document.hidden) return;
      const applies = (chat: ChatWidgetSettings) => (chat.windowId === null ? current : chat.windowId === windowId)
        && (chat.lastSeen?.windowId !== windowId || (chat.lastSeen.id !== id && chat.lastSeen.at <= at));
      setB((prev) => {
        const items = prev.items.map((item) => item.kind === "w" && item.type === "chat" && item.chat && applies(item.chat)
          ? { ...item, chat: { ...item.chat, lastSeen: { id, at, windowId } } } : item);
        return items.some((item, index) => item !== prev.items[index]) ? { items } : {};
      });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [ready, id, at, windowId, current, setB]);
}
