"use client";

import { useEffect, useState } from "react";
import { MAIL_CHANGED, mailApi } from "@/lib/mail";

export function useUnreadLetter() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    let request = 0;
    async function refresh() {
      if (document.hidden) return;
      const revision = ++request;
      try {
        const result = await mailApi.unread();
        if (current && revision === request) setId(result.unread);
      } catch {}
    }
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(MAIL_CHANGED, refresh);
    return () => {
      current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(MAIL_CHANGED, refresh);
    };
  }, []);
  return id;
}
