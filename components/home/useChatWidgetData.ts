"use client";

import { useEffect, useState } from "react";
import { api, type ChatWindow, type WindowList } from "@/lib/api";
import {
  resolveChatWidgetConversation, widgetHistory, type ChatWidgetConversation, type ChatWidgetMessage,
} from "@/lib/chat-widget";
import { useLiveGen } from "@/lib/generation";
import { watchPageVisibility, whilePageVisible } from "@/lib/page-visibility";
import { useStore } from "@/lib/store";

export type { ChatWidgetConversation };

// 平时 20 秒看一次；角色正在回复时 3 秒一次。页面藏到后台就停（whilePageVisible）。
const POLL_MS = 20_000;
const LIVE_POLL_MS = 3_000;
const REQUEST_MS = 8_000;

export function useChatWidgetData(enabled: boolean) {
  const { ready, messages, chatWindowId } = useStore();
  const live = useLiveGen();
  const liveId = live?.genId;
  const [list, setList] = useState<WindowList>();
  const [history, setHistory] = useState<{ windowId: string | null; messages: ChatWidgetMessage[] }>();
  const [streamingWindows, setStreamingWindows] = useState<string[]>([]);
  const activeId = history?.windowId ?? list?.activeId ?? null;

  useEffect(() => {
    if (!enabled || !ready) return;
    return watchPageVisibility((visible) => {
      if (!visible) {
        setHistory(undefined);
        setStreamingWindows([]);
      }
    });
  }, [enabled, ready]);

  useEffect(() => {
    if (!enabled || !ready) return;
    return whilePageVisible(() => {
      let request: AbortController | undefined;
      let deadline: number | undefined;
      let timer: number | undefined;
      let stopped = false;
      const refresh = async () => {
        if (request || stopped) return;
        clearTimeout(timer);
        const current = new AbortController();
        request = current;
        const timeout = deadline = window.setTimeout(() => current.abort(), REQUEST_MS);
        let streaming = !!liveId;
        await Promise.allSettled([
          // 和 store、聊天页共用同一份聊天记录请求；回复进行中不复用（maxAge 0），只合并同时发起的
          api.getHistory(current.signal, streaming ? 0 : undefined).then((data) => {
            if (!current.signal.aborted) setHistory({ windowId: data.windowId ?? null, messages: widgetHistory(data.messages) });
          }),
          api.chatActive(current.signal).then(({ generations }) => {
            const windows = generations.flatMap(({ windowId, status }) => windowId && status === "streaming" ? [windowId] : []);
            if (generations.some(({ status }) => status === "streaming")) streaming = true;
            if (!current.signal.aborted) setStreamingWindows(windows);
          }).catch(() => { if (!current.signal.aborted) setStreamingWindows([]); }),
        ]);
        clearTimeout(timeout);
        if (request === current) { request = undefined; deadline = undefined; }
        if (!stopped) timer = window.setTimeout(refresh, streaming ? LIVE_POLL_MS : POLL_MS);
      };
      void refresh();
      const offline = () => setStreamingWindows([]);
      window.addEventListener("online", refresh);
      window.addEventListener("offline", offline);
      return () => {
        stopped = true;
        request?.abort();
        clearTimeout(deadline);
        clearTimeout(timer);
        window.removeEventListener("online", refresh);
        window.removeEventListener("offline", offline);
      };
    });
  }, [enabled, ready, liveId]);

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

  const matchesLocal = !!history && chatWindowId === (history.windowId ?? undefined);
  const typingHere = matchesLocal && !!live && messages.some((message) => message.genId === live.genId && message.status === "streaming");
  function conversation(binding: string | null): ChatWidgetConversation {
    return resolveChatWidgetConversation({
      binding,
      history,
      activeId,
      liveMessages: typingHere ? messages : undefined,
      typingHere,
      streamingWindows,
    });
  }

  const windows: readonly ChatWindow[] = list?.windows ?? [];
  return { activeId, windows, conversation };
}
