"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export default function PushPresence() {
  const router = useRouter();

  useEffect(() => {
    const send = (visible: boolean) => {
      void api.pushPresence(visible).catch(() => {});
    };

    const sync = () => {
      const visible = document.visibilityState === "visible";
      send(visible);
      if (visible) void navigator.clearAppBadge?.().catch(() => {});
    };

    const hide = () => send(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") send(true);
    }, 30_000);

    const open = (event: MessageEvent) => {
      const { type, url } = event.data ?? {};
      if (type !== "echo-open" || typeof url !== "string") return;

      try {
        const target = new URL(url, window.location.origin);
        if (target.origin !== window.location.origin || target.pathname.startsWith("//")) return;
        router.push(`${target.pathname}${target.search}${target.hash}`);
      } catch {
        // 忽略无效地址。
      }
    };

    const workers = navigator.serviceWorker;
    workers?.addEventListener("message", open);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("pagehide", hide);
    sync();

    return () => {
      window.clearInterval(timer);
      workers?.removeEventListener("message", open);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("pagehide", hide);
    };
  }, [router]);

  return null;
}
