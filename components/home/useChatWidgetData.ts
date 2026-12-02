"use client";

import { useEffect, useState } from "react";
import { api, ECHO_AUTH_ENABLED, type ChatWindow, type WindowList } from "@/lib/api";
import { widgetHistory, type ChatWidgetMessage } from "@/lib/chat-widget";
import type { HomeItem } from "@/lib/desktop";
import { useLiveGen } from "@/lib/generation";
import { whilePageVisible } from "@/lib/page-visibility";
import { useStore } from "@/lib/store";

const EMPTY_MESSAGES: readonly ChatWidgetMessage[] = [];
const POLL_MS = 3_000;
const REQUEST_MS = 8_000;

export type ChatWidgetConversation = {
  windowId: string | null;
  messages: readonly ChatWidgetMessage[];
  readOnly: boolean;
  typing: boolean;
};

export function useChatWidgetData(items: readonly HomeItem[], enabled: boolean) {
  const { ready, messages, chatWindowId } = useStore();
  const live = useLiveGen();
  const [list, setList] = useState<WindowList>();
  const [history, setHistory] = useState<{ windowId: string | null; messages: ChatWidgetMessage[] }>();
  const [streamingWindows, setStreamingWindows] = useState<string[]>([]);
  const [archives, setArchives] = useState<Record<string, ChatWidgetMessage[]>>({});
  const activeId = history?.windowId ?? list?.activeId ?? chatWindowId ?? null;
  const activeArchiveKey = [...new Set(items.flatMap((item) =>
    item.kind === "w" && item.type === "chat" && item.chat?.windowId && item.chat.windowId !== activeId
      ? [item.chat.windowId] : []
  ))].sort().join(",");

  useEffect(() => {
    if (!enabled || !ready) return;
    return whilePageVisible(() => {
      let request: AbortController | undefined;
      let deadline: number | undefined;
      const refresh = async () => {
        if (request) return;
        const current = new AbortController();
        request = current;
        const timeout = deadline = window.setTimeout(() => current.abort(), REQUEST_MS);
        await Promise.allSettled([
          api.getHistory(current.signal).then((data) => {
            if (!current.signal.aborted) setHistory({ windowId: data.windowId ?? null, messages: widgetHistory(data.messages) });
          }),
          api.chatActive(current.signal).then(({ generations }) => {
            if (!current.signal.aborted) setStreamingWindows(generations.flatMap(({ windowId, status }) =>
              windowId && status === "streaming" ? [windowId] : []
            ));
          }).catch(() => { if (!current.signal.aborted) setStreamingWindows([]); }),
        ]);
        clearTimeout(timeout);
        if (request === current) { request = undefined; deadline = undefined; }
      };
      void refresh();
      const timer = window.setInterval(refresh, POLL_MS);
      const offline = () => setStreamingWindows([]);
      window.addEventListener("online", refresh);
      window.addEventListener("offline", offline);
      return () => {
        request?.abort();
        clearTimeout(deadline);
        clearInterval(timer);
        window.removeEventListener("online", refresh);
        window.removeEventListener("offline", offline);
      };
    });
  }, [enabled, ready, live?.genId]);

  useEffect(() => {
    if (!enabled || !ready) return;
    return whilePageVisible(() => {
      const controller = new AbortController();
      const refresh = () => {
        api.getWindows(controller.signal).then((data) => {
          if (!controller.signal.aborted) setList(data);
        }).catch(() => {});
      };
      refresh();
      window.addEventListener("online", refresh);
      return () => {
        controller.abort();
        window.removeEventListener("online", refresh);
      };
    });
  }, [enabled, ready, history?.windowId]);

  useEffect(() => {
    if (!enabled || !ready || !activeArchiveKey) return;
    return whilePageVisible(() => {
      const controller = new AbortController();
      const refresh = () => {
        for (const id of activeArchiveKey.split(",")) {
          api.getWindow(id, controller.signal).then((data) => {
            if (controller.signal.aborted || data.active) return;
            setArchives((old) => ({ ...old, [id]: widgetHistory(data.messages) }));
          }).catch(() => {});
        }
      };
      refresh();
      window.addEventListener("online", refresh);
      return () => {
        controller.abort();
        window.removeEventListener("online", refresh);
      };
    });
  }, [enabled, ready, activeArchiveKey]);

  const matchesLocal = chatWindowId === (activeId ?? undefined);
  const typingHere = matchesLocal && !!live && messages.some((message) => message.genId === live.genId && message.status === "streaming");
  const localMessages = ready && (chatWindowId || !ECHO_AUTH_ENABLED || typingHere) ? messages : EMPTY_MESSAGES;
  function conversation(binding: string | null): ChatWidgetConversation {
    if (binding && binding !== activeId) {
      return { windowId: binding, messages: archives[binding] ?? EMPTY_MESSAGES, readOnly: true, typing: false };
    }
    return {
      windowId: activeId,
      messages: typingHere ? localMessages : history?.messages ?? (matchesLocal ? localMessages : EMPTY_MESSAGES),
      readOnly: false,
      typing: typingHere || !!activeId && streamingWindows.includes(activeId),
    };
  }

  const windows: readonly ChatWindow[] = list?.windows ?? [];
  return { activeId, windows, conversation };
}
