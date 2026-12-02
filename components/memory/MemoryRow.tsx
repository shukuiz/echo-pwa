"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";

export default function MemoryRow({ id, title, children, open, disabled, pinned, archived, onOpen, onSwipe, onPin, onArchive, onFavorite }: {
  id: string; title: string; children: ReactNode; open: boolean; disabled: boolean; pinned: boolean; archived: boolean;
  onOpen: () => void; onSwipe: (id: string | null) => void; onPin: () => void; onArchive: () => void; onFavorite: () => void;
}) {
  const [delta, setDelta] = useState<number>();
  const gesture = useRef<{ x: number; y: number; horizontal: boolean; timer?: ReturnType<typeof setTimeout> }>();
  const suppressClick = useRef(false);

  useEffect(() => () => clearTimeout(gesture.current?.timer), []);

  function cancel() {
    clearTimeout(gesture.current?.timer);
    gesture.current = undefined;
    setDelta(undefined);
  }

  return <article className="ios-memory-swipe" data-open={open}>
    <div className="ios-swipe-actions" id={`memory-actions-${id}`} aria-hidden={!open}>
      <button tabIndex={open ? 0 : -1} disabled={disabled} onClick={onPin}><GIcon n="pin" s={22} />{pinned ? "取消置顶" : "置顶"}</button>
      <button tabIndex={open ? 0 : -1} disabled={disabled} onClick={onArchive}><GIcon n="archive" s={22} />{archived ? "取消归档" : "归档"}</button>
    </div>
    <button className="ios-memory-main" aria-label={title} aria-expanded={open} aria-controls={`memory-actions-${id}`}
      style={delta === undefined ? undefined : { transform: `translateX(${delta}px)`, transition: "none" }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        cancel();
        suppressClick.current = false;
        gesture.current = { x: e.clientX, y: e.clientY, horizontal: false };
        if (!disabled) gesture.current.timer = setTimeout(() => { suppressClick.current = true; onFavorite(); }, 500);
      }}
      onPointerMove={(e) => {
        const start = gesture.current;
        if (!start) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!start.horizontal && Math.hypot(dx, dy) > 8) {
          clearTimeout(start.timer);
          if (Math.abs(dy) >= Math.abs(dx) || disabled) { cancel(); suppressClick.current = true; return; }
          start.horizontal = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        if (start.horizontal) setDelta(Math.min(0, Math.max(-148, (open ? -148 : 0) + dx)));
      }}
      onPointerUp={(e) => {
        const start = gesture.current;
        if (start?.horizontal) {
          const dx = e.clientX - start.x;
          onSwipe((open ? dx < 42 : dx <= -42) ? id : null);
          suppressClick.current = true;
        }
        cancel();
      }} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onContextMenu={(e) => { e.preventDefault(); }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" && !disabled) { e.preventDefault(); onSwipe(id); }
        if (e.key === "ArrowRight" || e.key === "Escape") { e.preventDefault(); onSwipe(null); }
        if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && !disabled) { e.preventDefault(); onFavorite(); }
      }}
      onClick={(e) => {
        if (e.detail && suppressClick.current) { suppressClick.current = false; return; }
        if (open) onSwipe(null);
        else onOpen();
      }}>{children}</button>
  </article>;
}
