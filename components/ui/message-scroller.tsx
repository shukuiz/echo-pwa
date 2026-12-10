"use client";

import { useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from "react";

type ScrollMode = "follow" | "anchor" | "free";
type Position = "end" | "start" | "last-anchor";
const EDGE = 3;
const FOLLOW_DISTANCE = 120;
const PREPEND_DISTANCE = 200;
const UP_KEYS = ["ArrowUp", "PageUp", "Home"];

export function MessageScroller({ children, autoScroll, defaultScrollPosition = "end", scrollPreviousItemPeek = 64,
  preserveScrollOnPrepend = false, followOnAppend = false, ready = true, streaming, label, viewportClassName = "", contentClassName = "",
  onNearStart, onSettledAtEnd, viewportRef }: {
  children: ReactNode; autoScroll: boolean; defaultScrollPosition?: Position; scrollPreviousItemPeek?: number;
  preserveScrollOnPrepend?: boolean; followOnAppend?: boolean; ready?: boolean; streaming?: boolean; label: string;
  viewportClassName?: string; contentClassName?: string;
  onNearStart?: () => void; onSettledAtEnd?: () => void;
  viewportRef?: RefObject<HTMLDivElement>;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const jump = useRef<() => void>();
  const [below, setBelow] = useState(false);
  const callbacks = useRef({ onNearStart, onSettledAtEnd });
  callbacks.current = { onNearStart, onSettledAtEnd };

  useLayoutEffect(() => {
    const element = (viewportRef ?? viewport).current;
    if (!ready || !element || !content.current || !spacer.current) return;
    const el = element, transcript = content.current, tail = spacer.current;
    let rows: HTMLElement[] = [];
    let anchor: HTMLElement | undefined;
    let mode: ScrollMode = "free";
    let visible: { row: HTMLElement; offset: number } | undefined;
    let lastTop = el.scrollTop, appliedTop: number | undefined;
    let initialized = false;
    let touchY: number | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    function top(row: HTMLElement) {
      return row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    }
    function bottom() {
      return Math.max(0, top(tail) - el.clientHeight);
    }
    function checkSettled() {
      clearTimeout(settleTimer);
      if (touchY !== undefined || mode !== "follow" || bottom() - el.scrollTop > EDGE || !callbacks.current.onSettledAtEnd) return;
      settleTimer = setTimeout(() => {
        if (touchY === undefined && mode === "follow" && bottom() - el.scrollTop <= EDGE) callbacks.current.onSettledAtEnd?.();
      }, 500);
    }
    function checkStart() {
      if (initialized && mode === "free" && el.scrollTop < PREPEND_DISTANCE) callbacks.current.onNearStart?.();
    }
    function remember() {
      let low = 0, high = rows.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        const row = rows[mid];
        if (top(row) + row.offsetHeight <= el.scrollTop) low = mid + 1;
        else high = mid;
      }
      const row = rows[low];
      visible = row ? { row, offset: top(row) - el.scrollTop } : undefined;
      setBelow(bottom() - el.scrollTop > EDGE);
      lastTop = el.scrollTop;
      checkSettled();
    }
    function move(target: number) {
      const next = Math.max(0, target);
      if (Math.abs(next - el.scrollTop) > 0.5) {
        el.scrollTop = next;
        appliedTop = el.scrollTop;
      }
    }
    function followEnd() {
      tail.style.height = "0px";
      move(bottom());
      mode = autoScroll ? "follow" : "free";
      el.style.setProperty("overflow-anchor", autoScroll ? "none" : "auto");
    }
    function sync() {
      if (mode === "anchor" && anchor && el.clientHeight) {
        const target = Math.max(0, top(anchor) - scrollPreviousItemPeek);
        // Reserve the rest of the turn's viewport until the real reply fills it.
        const extra = Math.max(0, Math.ceil(target + el.clientHeight - top(tail)));
        tail.style.height = `${extra}px`;
        if (extra === 0) followEnd();
        else move(target);
      } else if (mode === "follow") followEnd();
      remember();
    }
    function updateRows() {
      const next = Array.from(transcript.querySelectorAll<HTMLElement>(":scope > [data-message-id]"));
      const nextAnchor = [...next].reverse().find(row => row.hasAttribute("data-scroll-anchor"));
      const previousFirst = rows[0];
      const saved = visible;
      const prepended = previousFirst && next.indexOf(previousFirst) > 0;
      const appended = nextAnchor && nextAnchor !== anchor && (!rows.length ||
        (!rows.includes(nextAnchor) && next.indexOf(nextAnchor) > next.indexOf(rows.at(-1)!)));
      rows = next;
      anchor = nextAnchor;
      if (!initialized && rows.length) {
        initialized = true;
        const target = anchor ? Math.max(0, top(anchor) - scrollPreviousItemPeek) : 0;
        if (defaultScrollPosition === "start") move(0);
        else if (defaultScrollPosition === "last-anchor" && anchor && bottom() - top(anchor) > EDGE) move(target);
        else followEnd();
      } else if (mode === "free" && prepended && preserveScrollOnPrepend && saved?.row.isConnected) {
        move(top(saved.row) - saved.offset);
        remember();
        return;
      } else if (appended && autoScroll) {
        if (mode !== "free") {
          if (followOnAppend) followEnd();
          else {
            mode = "anchor";
            el.style.setProperty("overflow-anchor", "none");
          }
        }
      }
      sync();
    }
    function release() {
      mode = "free";
      el.style.setProperty("overflow-anchor", "auto");
      appliedTop = undefined;
      clearTimeout(settleTimer);
    }
    function onScroll() {
      const current = el.scrollTop;
      const movingUp = current < lastTop - 0.5;
      if (appliedTop !== undefined && Math.abs(current - appliedTop) < 1) {
        appliedTop = undefined;
      } else if (movingUp && bottom() - current > EDGE) {
        release();
        checkStart();
      }
      else if (mode === "free" && current > lastTop && bottom() - current <= (followOnAppend ? FOLLOW_DISTANCE : EDGE)) followEnd();
      remember();
    }
    const wheel = (event: WheelEvent) => {
      clearTimeout(settleTimer);
      if (event.deltaY < 0) { release(); checkStart(); }
      else if (callbacks.current.onSettledAtEnd && mode === "free" && bottom() - el.scrollTop <= EDGE) { followEnd(); checkSettled(); }
    };
    const touchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY; clearTimeout(settleTimer); };
    const touchMove = (event: TouchEvent) => {
      if (event.defaultPrevented) return;
      const y = event.touches[0]?.clientY;
      if (y !== undefined && touchY !== undefined && y > touchY + 1) {
        release();
        if (el.scrollTop <= EDGE) checkStart();
      }
      touchY = y;
    };
    const touchEnd = () => { touchY = undefined; checkSettled(); };
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return;
      if (UP_KEYS.includes(event.key) || (event.key === " " && event.shiftKey)) {
        release();
        if (el.scrollTop <= EDGE) checkStart();
      }
    };
    jump.current = () => { followEnd(); remember(); el.focus({ preventScroll: true }); };
    updateRows();
    const resize = new ResizeObserver(sync);
    resize.observe(el);
    resize.observe(transcript);
    const mutation = new MutationObserver(updateRows);
    mutation.observe(transcript, { childList: true });
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", wheel, { passive: true });
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: true });
    el.addEventListener("touchend", touchEnd, { passive: true });
    el.addEventListener("touchcancel", touchEnd, { passive: true });
    el.addEventListener("keydown", keydown);
    el.addEventListener("message-scroller:release", release);
    const toEnd = () => { followEnd(); remember(); };
    el.addEventListener("message-scroller:end", toEnd);
    return () => {
      el.removeEventListener("message-scroller:end", toEnd);
      resize.disconnect();
      mutation.disconnect();
      clearTimeout(settleTimer);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", touchEnd);
      el.removeEventListener("keydown", keydown);
      el.removeEventListener("message-scroller:release", release);
      jump.current = undefined;
      el.style.removeProperty("overflow-anchor");
    };
  }, [autoScroll, defaultScrollPosition, followOnAppend, preserveScrollOnPrepend, ready, scrollPreviousItemPeek, viewportRef]);

  return <div className="echo-message-scroller">
    <div ref={viewportRef ?? viewport} data-message-viewport tabIndex={0} aria-label={label}
      className={`echo-message-viewport ${viewportClassName}`}>
      <MessageScrollerContent contentRef={content} className={contentClassName} aria-busy={streaming || undefined}>
        {children}
      </MessageScrollerContent>
      <div ref={spacer} aria-hidden />
    </div>
    {below && <MessageScrollerButton streaming={streaming} onClick={() => jump.current?.()} />}
  </div>;
}

function MessageScrollerContent({ children, className, contentRef, ...props }: HTMLAttributes<HTMLDivElement> & {
  contentRef: React.Ref<HTMLDivElement>;
}) {
  return <div ref={contentRef} role="log" className={className} {...props}>{children}</div>;
}

export function MessageScrollerItem({ messageId, scrollAnchor, ...props }: HTMLAttributes<HTMLDivElement> & {
  messageId: string; scrollAnchor?: boolean;
}) {
  return <div data-message-id={messageId} data-scroll-anchor={scrollAnchor ? "" : undefined} {...props} />;
}

export function MessageScrollerButton({ streaming, onClick }: { streaming?: boolean; onClick: () => void }) {
  return <button type="button" className="echo-message-jump" onClick={onClick}>
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 5v14m-7-7 7 7 7-7" />
    </svg>
    {streaming ? "有新回复 · 跳到最新" : "跳到最新"}
  </button>;
}
