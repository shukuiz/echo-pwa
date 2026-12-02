"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";

type Read<T> = (signal: AbortSignal) => Promise<T>;
type Snapshot<T> = { read: Read<T>; data?: T; error?: string };

export function useServerPoll<T>(read: Read<T>, interval = 2_000, enabled = true) {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;

    function stop() {
      clearTimeout(timer);
      active?.abort();
      active = undefined;
    }

    async function poll() {
      if (document.visibilityState !== "visible") return;
      const controller = new AbortController();
      active = controller;
      const started = performance.now();
      try {
        const data = await read(controller.signal);
        if (!controller.signal.aborted) setSnapshot({ read, data });
      } catch (error) {
        if (!controller.signal.aborted) {
          const message = error instanceof ApiError && error.status === 404 ? "此接口或服务暂不可用" :
            error instanceof ApiError && error.status === 401 ? "请登录 Echo 后查看" : "暂时连不上服务器";
          setSnapshot((old) => ({ ...(old?.read === read ? old : undefined), read, error: message }));
        }
      } finally {
        if (active === controller) {
          active = undefined;
          if (!controller.signal.aborted && document.visibilityState === "visible") {
            timer = setTimeout(poll, Math.max(0, interval - (performance.now() - started)));
          }
        }
      }
    }

    function onVisibility() {
      stop();
      void poll();
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) onVisibility();
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", onPageShow);
    void poll();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [read, interval, enabled]);
  return snapshot?.read === read ? snapshot : undefined;
}
