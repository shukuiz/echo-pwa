"use client";

import { useEffect } from "react";
import { ECHO_AUTH_ENABLED } from "@/lib/api";
import { syncKeychain } from "@/lib/keychain";

export default function KeychainSync() {
  useEffect(() => {
    if (!ECHO_AUTH_ENABLED) return;
    const syncPending = () => {
      if (navigator.onLine && !document.hidden) syncKeychain({ pendingOnly: true }).catch(() => {});
    };
    window.addEventListener("online", syncPending);
    document.addEventListener("visibilitychange", syncPending);
    const timer = window.setInterval(syncPending, 60_000);
    syncPending();
    return () => {
      window.removeEventListener("online", syncPending);
      document.removeEventListener("visibilitychange", syncPending);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
