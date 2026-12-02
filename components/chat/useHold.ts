"use client";

import { useEffect, useRef, type PointerEvent } from "react";

export function useHold({ onHold, onRelease }: { onHold: () => void; onRelease?: (held: boolean) => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const origin = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  function stop() { clearTimeout(timer.current); origin.current = null; }
  return {
    held,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.button !== 0) return;
        stop();
        held.current = false;
        origin.current = { x: event.clientX, y: event.clientY };
        const { currentTarget, pointerId } = event;
        timer.current = setTimeout(() => {
          held.current = true;
          if (!currentTarget.hasPointerCapture(pointerId)) {
            try { currentTarget.setPointerCapture(pointerId); } catch {}
          }
          onHold();
        }, 490);
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const start = origin.current;
        if (start && !held.current && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 9) stop();
      },
      onPointerUp() { stop(); onRelease?.(held.current); },
      onPointerLeave(event: PointerEvent<HTMLElement>) { if (event.pointerType === "mouse" && !held.current) stop(); },
      onPointerCancel() { stop(); onRelease?.(false); },
      onContextMenu(event: React.MouseEvent<HTMLElement>) { event.preventDefault(); if (event.button === 2) onHold(); },
    },
  };
}
