"use client";
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { activePreset, initialShelf, readShelf, roomStyleKey, type RoomShelf, type RoomTheme } from "@/lib/room-style";
import { roomStyles } from "@/lib/room-theme-css";

let previous: string | null = null, snapshot = initialShelf;
function readLocal() {
  try {
    const raw = localStorage.getItem(roomStyleKey);
    if (previous !== raw) { previous = raw; snapshot = readShelf(raw); }
  } catch { return initialShelf; }
  return snapshot;
}
const subscribe = (listener: () => void) => {
  window.addEventListener(roomStyleKey, listener);
  window.addEventListener("storage", listener);
  return () => { window.removeEventListener(roomStyleKey, listener); window.removeEventListener("storage", listener); };
};
export const useRoomShelf = () => useSyncExternalStore(subscribe, readLocal, () => initialShelf);
export function saveRoomShelf(shelf: RoomShelf) {
  try { localStorage.setItem(roomStyleKey, JSON.stringify(shelf)); }
  catch { throw new Error("手机存储空间不足，预设暂未保存"); }
  window.dispatchEvent(new Event(roomStyleKey));
}

export function RoomSurface({ children, className, theme }: { children: ReactNode; className?: string; theme?: RoomTheme }) {
  const shelf = useRoomShelf();
  const current = theme || activePreset(shelf);
  const desktopColors = !theme && shelf.active === "default";
  const css = useMemo(() => Object.values(roomStyles(current, desktopColors)).join("\n"), [current, desktopColors]);
  return <div className={className} style={{ contain: "paint", isolation: "isolate" }}>
    <style>{css}</style><div data-echo-room="">{children}</div>
  </div>;
}
