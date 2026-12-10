import { useCallback, useEffect, useRef, type PointerEvent, type RefCallback } from "react";
import { haptic, usesSwitchHaptics } from "@/lib/haptic";

const SWIPE_THRESHOLD = 56;
const MOVE_SLOP = 8;
const EDGE_GUARD = 16;
const HORIZONTAL_RATIO = 1.2;

type ActiveGesture = {
  kind: "touch" | "pointer";
  id: number;
  x: number;
  y: number;
  el: HTMLElement;
  swipeable: boolean;
  horizontal: boolean;
  crossed: boolean;
  dx: number;
};

function isNativeControl(target: EventTarget | null) {
  return typeof Element !== "undefined" && target instanceof Element && !!target.closest("input,textarea,select");
}

function prefersTouchEvents() {
  return typeof window !== "undefined" && ("ontouchstart" in window || (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0));
}

function findTouch(list: ArrayLike<Touch> | undefined, id: number): Touch | undefined {
  if (!list) return undefined;
  for (let i = 0; i < list.length; i++) {
    if (list[i].identifier === id) return list[i];
  }
  return undefined;
}

/** One touch or pointer sequence can open a menu, swipe a bubble, or scroll the transcript. */
export function useMessagePress(options: { hold?: (el: HTMLElement) => void; swipe?: () => void }) {
  const current = useRef(options);
  current.current = options;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const active = useRef<ActiveGesture>();
  const suppressClick = useRef(false);
  const deferredHaptic = useRef(false);
  const node = useRef<HTMLElement | null>(null);
  const cleanupTouch = useRef<(() => void) | null>(null);

  const engine = useRef({
    reset() {
      clearTimeout(timer.current);
      const gesture = active.current;
      if (gesture?.horizontal) {
        delete gesture.el.dataset.swipe;
        delete gesture.el.dataset.swipeReady;
        gesture.el.style.removeProperty("--ec-swipe-x");
        gesture.el.style.removeProperty("translate");
      }
      active.current = undefined;
      deferredHaptic.current = false;
    },
    begin(kind: ActiveGesture["kind"], id: number, x: number, y: number, el: HTMLElement) {
      engine.current.reset();
      suppressClick.current = false;
      const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 0;
      const insideSafeEdge = viewportWidth <= 0 || (x >= EDGE_GUARD && x <= viewportWidth - EDGE_GUARD);
      const swipeable = !!current.current.swipe && insideSafeEdge;
      active.current = { kind, id, x, y, el, swipeable, horizontal: false, crossed: false, dx: 0 };
      if (current.current.hold) {
        timer.current = setTimeout(() => {
          suppressClick.current = true;
          const pressed = haptic();
          deferredHaptic.current = !pressed && usesSwitchHaptics();
          current.current.hold?.(el);
        }, 500);
      }
    },
    update(kind: ActiveGesture["kind"], id: number, clientX: number, clientY: number, onLock?: () => void) {
      const gesture = active.current;
      if (!gesture || gesture.kind !== kind || gesture.id !== id) return false;
      if (suppressClick.current && !gesture.horizontal) return false;
      const dx = clientX - gesture.x;
      const dy = clientY - gesture.y;
      if (!gesture.horizontal) {
        if (Math.hypot(dx, dy) <= MOVE_SLOP) return false;
        clearTimeout(timer.current);
        if (!gesture.swipeable || Math.abs(dx) <= Math.abs(dy) * HORIZONTAL_RATIO) {
          engine.current.reset();
          return false;
        }
        gesture.horizontal = true;
        suppressClick.current = true;
        onLock?.();
      }
      gesture.dx = dx;
      const distance = Math.abs(dx);
      const offset = Math.min(70, distance <= SWIPE_THRESHOLD ? distance * 0.86 : 48.16 + (distance - SWIPE_THRESHOLD) * 0.25);
      const swipeX = `${Math.sign(dx) * offset}px`;
      gesture.el.style.setProperty("--ec-swipe-x", swipeX);
      gesture.el.style.setProperty("translate", `${swipeX} 0`);
      gesture.el.dataset.swipe = dx < 0 ? "left" : "right";
      gesture.el.dataset.swipeReady = String(distance >= SWIPE_THRESHOLD);
      if (distance >= SWIPE_THRESHOLD && !gesture.crossed) {
        gesture.crossed = true;
        if (!usesSwitchHaptics()) haptic();
      }
      return true;
    },
    finish(kind: ActiveGesture["kind"], id: number, canceled = false) {
      const gesture = active.current;
      if (!gesture || gesture.kind !== kind || gesture.id !== id) return;
      const didSwipe = gesture.horizontal && Math.abs(gesture.dx) >= SWIPE_THRESHOLD;
      const needsHaptic = deferredHaptic.current || (didSwipe && usesSwitchHaptics());
      engine.current.reset();
      if (canceled) return;
      if (needsHaptic) haptic();
      if (didSwipe) current.current.swipe?.();
    },
  });

  const ref = useCallback<RefCallback<HTMLElement>>((el) => {
    if (node.current === el) return;
    cleanupTouch.current?.();
    cleanupTouch.current = null;
    if (active.current?.el === node.current) engine.current.reset();
    node.current = el;
    if (!el) return;

    const onTouchStart = (event: TouchEvent) => {
      if (isNativeControl(event.target)) return;
      if (event.touches.length !== 1) {
        if (active.current?.kind === "touch") engine.current.reset();
        return;
      }
      const touch = event.changedTouches[0] ?? event.touches[0];
      if (!touch) return;
      engine.current.begin("touch", touch.identifier, touch.clientX, touch.clientY, el);
    };

    const onTouchMove = (event: TouchEvent) => {
      const gesture = active.current;
      if (!gesture || gesture.kind !== "touch") return;
      if (event.touches.length > 1) {
        engine.current.reset();
        return;
      }
      const touch = findTouch(event.touches, gesture.id) ?? findTouch(event.changedTouches, gesture.id);
      if (!touch) return;
      const swiping = engine.current.update("touch", gesture.id, touch.clientX, touch.clientY);
      if (swiping && event.cancelable !== false) event.preventDefault();
    };

    const onTouchEnd = (event: TouchEvent) => {
      const gesture = active.current;
      if (!gesture || gesture.kind !== "touch") return;
      const touch = findTouch(event.changedTouches, gesture.id);
      if (!touch) return;
      if (gesture.horizontal && Number.isFinite(touch.clientX)) {
        gesture.dx = touch.clientX - gesture.x;
      }
      engine.current.finish("touch", gesture.id, false);
    };

    const onTouchCancel = (event: TouchEvent) => {
      const gesture = active.current;
      if (!gesture || gesture.kind !== "touch") return;
      const touch = findTouch(event.changedTouches, gesture.id);
      if (!touch && event.changedTouches?.length) return;
      engine.current.finish("touch", gesture.id, true);
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });
    cleanupTouch.current = () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
    };
  }, []);

  useEffect(() => () => {
    clearTimeout(timer.current);
    cleanupTouch.current?.();
    cleanupTouch.current = null;
  }, []);

  if (!options.hold && !options.swipe) return {};

  return {
    ref,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0 || (event.pointerType === "touch" && prefersTouchEvents()) || isNativeControl(event.target)) return;
      engine.current.begin("pointer", event.pointerId, event.clientX, event.clientY, event.currentTarget);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      engine.current.update("pointer", event.pointerId, event.clientX, event.clientY, () => {
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
      });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => engine.current.finish("pointer", event.pointerId),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => engine.current.finish("pointer", event.pointerId, true),
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => engine.current.finish("pointer", event.pointerId, true),
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      if (active.current?.kind === "pointer" && active.current.id === event.pointerId && !active.current.horizontal) engine.current.reset();
    },
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
      if (!current.current.hold) return;
      event.preventDefault();
      if (suppressClick.current || active.current?.horizontal) return;
      engine.current.reset();
      suppressClick.current = true;
      haptic();
      current.current.hold(event.currentTarget);
    },
    onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
      if (suppressClick.current && event.detail > 0) {
        event.stopPropagation();
        event.preventDefault();
        suppressClick.current = false;
      }
    },
  };
}
