"use client";

import { useEffect, useState } from "react";
import { whilePageVisible } from "@/lib/page-visibility";

export function useClockDate(step: number, enabled = true) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    return whilePageVisible(() => {
      let timer: number;
      const tick = () => {
        const date = new Date();
        const bucket = Math.floor(+date / step);
        setNow((previous) => Math.floor(+previous / step) === bucket && previous.getTimezoneOffset() === date.getTimezoneOffset()
          ? previous : date);
        timer = window.setTimeout(tick, step - +date % step);
      };
      tick();
      return () => clearTimeout(timer);
    });
  }, [step, enabled]);
  return now;
}
