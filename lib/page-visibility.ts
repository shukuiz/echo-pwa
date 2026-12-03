// pagehide can arrive while visibilityState still says "visible" (including BFCache).
export function watchPageVisibility(change: (visible: boolean) => void) {
  let away = false;
  let visible: boolean | undefined;
  const sync = () => {
    const next = !away && !document.hidden;
    if (visible === next) return;
    visible = next;
    change(next);
  };
  const hide = () => { away = true; sync(); };
  const show = () => { away = false; sync(); };
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", show);
  sync();
  return () => {
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", show);
  };
}

/** Run a timer or other foreground activity, cleaning it up on hide and unmount. */
export function whilePageVisible(start: () => () => void) {
  let stop: (() => void) | undefined;
  const unwatch = watchPageVisibility((visible) => {
    if (visible) stop = start();
    else { stop?.(); stop = undefined; }
  });
  return () => { unwatch(); stop?.(); };
}
