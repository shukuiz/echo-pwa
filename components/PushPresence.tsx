"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { uid } from "@/lib/model";
import { watchPageVisibility } from "@/lib/page-visibility";
import { PUSH_CHANGED, registerPushIfWanted } from "@/lib/push";

export default function PushPresence() {
  const router = useRouter();

  useEffect(() => {
    const clientId = uid();
    let revision = 0;
    const send = (visible: boolean) => {
      void api.pushPresence(visible, { clientId, revision: ++revision }).catch(() => {});
    };

    let timer: number | undefined;
    const repair = () => { void registerPushIfWanted().catch(() => {}); };
    window.addEventListener("online", repair);
    window.addEventListener("echo-login-success", repair);
    const unwatch = watchPageVisibility((visible) => {
      send(visible);
      if (visible) {
        repair();
        void navigator.clearAppBadge?.().catch(() => {});
        timer = window.setInterval(() => send(true), 10_000);
      } else {
        window.clearInterval(timer);
        timer = undefined;
      }
    });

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
    const renewalFailure = (event: MessageEvent) => {
      if (event.data?.type !== "echo-push-renewal-failed") return;
      try { localStorage.setItem("echo-push-registration-error", String(event.data.message)); } catch {}
      window.dispatchEvent(new Event(PUSH_CHANGED));
      repair();
    };
    workers?.addEventListener("message", renewalFailure);
    return () => {
      unwatch();
      window.clearInterval(timer);
      workers?.removeEventListener("message", open);
      workers?.removeEventListener("message", renewalFailure);
      window.removeEventListener("online", repair);
      window.removeEventListener("echo-login-success", repair);
    };
  }, [router]);

  return null;
}
