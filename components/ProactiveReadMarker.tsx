"use client";

import { useEffect, useRef } from "react";
import { markProactiveRead } from "@/lib/proactive-read";
import { whilePageVisible } from "@/lib/page-visibility";

export function ProactiveReadMarker({ at, source }: { at: number; source: "chat" | "log" }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = ref.current?.parentElement;
    if (!row) return;
    return whilePageVisible(() => {
      const observer = new IntersectionObserver(entries => {
        if (!document.hidden && entries.some(entry => entry.isIntersecting)) {
          markProactiveRead(source, at);
          observer.disconnect();
        }
      });
      observer.observe(row);
      return () => observer.disconnect();
    });
  }, [at, source]);
  return <span ref={ref} hidden />;
}
