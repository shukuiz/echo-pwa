import { useEffect, useRef, type PointerEvent } from "react";
import { haptic, usesSwitchHaptics } from "@/lib/haptic";

const SWIPE_THRESHOLD = 56;

/** One pointer sequence can open a menu, swipe a bubble, or scroll the transcript. */
export function useMessagePress(options: { hold?: (el: HTMLElement) => void; swipe?: () => void }) {
  const current = useRef(options);
  current.current = options;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const active = useRef<{
    id: number; x: number; y: number; el: HTMLElement; swipeable: boolean;
    horizontal: boolean; crossed: boolean; dx: number;
  }>();
  const suppressClick = useRef(false);
  const deferredHaptic = useRef(false);

  function reset() {
    clearTimeout(timer.current);
    const gesture = active.current;
    if (gesture?.horizontal) {
      delete gesture.el.dataset.swipe;
      delete gesture.el.dataset.swipeReady;
      gesture.el.style.removeProperty("--ec-swipe-x");
    }
    active.current = undefined;
    deferredHaptic.current = false;
  }

  useEffect(() => () => clearTimeout(timer.current), []);
  if (!options.hold && !options.swipe) return {};

  function end(event: PointerEvent<HTMLElement>, canceled = false) {
    const gesture = active.current;
    if (gesture?.id !== event.pointerId) return;
    const didSwipe = gesture.horizontal && Math.abs(gesture.dx) >= SWIPE_THRESHOLD;
    const needsHaptic = deferredHaptic.current || (didSwipe && usesSwitchHaptics());
    reset();
    if (canceled) return;
    if (needsHaptic) haptic();
    if (didSwipe) current.current.swipe?.();
  }

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      reset();
      suppressClick.current = false;
      const { clientX: x, clientY: y, currentTarget: el, pointerId: id } = event;
      const swipeable = !!current.current.swipe && x >= 24 && x <= window.innerWidth - 24;
      active.current = { id, x, y, el, swipeable, horizontal: false, crossed: false, dx: 0 };
      if (current.current.hold) timer.current = setTimeout(() => {
        suppressClick.current = true;
        const pressed = haptic();
        deferredHaptic.current = !pressed && usesSwitchHaptics();
        current.current.hold?.(el);
      }, 500);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const gesture = active.current;
      if (!gesture || gesture.id !== event.pointerId || (suppressClick.current && !gesture.horizontal)) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.horizontal) {
        if (Math.hypot(dx, dy) <= 8) return;
        clearTimeout(timer.current);
        if (!gesture.swipeable || Math.abs(dx) <= Math.abs(dy)) return reset();
        gesture.horizontal = true;
        suppressClick.current = true;
        try { gesture.el.setPointerCapture(event.pointerId); } catch {}
      }
      gesture.dx = dx;
      const distance = Math.abs(dx);
      const offset = Math.min(70, distance <= SWIPE_THRESHOLD ? distance * 0.86 : 48.16 + (distance - SWIPE_THRESHOLD) * 0.25);
      gesture.el.style.setProperty("--ec-swipe-x", `${Math.sign(dx) * offset}px`);
      gesture.el.dataset.swipe = dx < 0 ? "left" : "right";
      gesture.el.dataset.swipeReady = String(distance >= SWIPE_THRESHOLD);
      if (distance >= SWIPE_THRESHOLD && !gesture.crossed) {
        gesture.crossed = true;
        if (!usesSwitchHaptics()) haptic();
      }
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => end(event),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, true),
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => end(event, true),
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      if (active.current?.id === event.pointerId && !active.current.horizontal) reset();
    },
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
      if (!current.current.hold) return;
      event.preventDefault();
      if (suppressClick.current || active.current?.horizontal) return;
      reset();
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
