import { useSyncExternalStore } from "react";
import { uid, type Msg } from "./model";
import type { ChatShot } from "./shot";

export type ShotWall = { src?: string; color: string; filter: string };
export type ShotJob = {
  id: string; rows: Msg[]; wall: ShotWall; complete: (parts: ChatShot[]) => void; fail: (error: unknown) => void;
};

let queue: ShotJob[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useShotJob = () => useSyncExternalStore(subscribe, () => queue[0], () => undefined);

export function snapshotShotWall(): ShotWall {
  const node = document.getElementById("g-wall");
  const style = node && getComputedStyle(node);
  const shown = style?.display !== "none";
  return {
    src: shown ? /^url\(["']?(.*?)["']?\)$/.exec(style?.backgroundImage || "")?.[1] : undefined,
    filter: node && shown ? getComputedStyle(node, "::before").filter || "" : "",
    color: shown ? style?.backgroundColor || "#f3f3f4" : getComputedStyle(document.body).backgroundColor,
  };
}

export function enqueueChatShot(rows: Msg[], wall: ShotWall) {
  return new Promise<ChatShot[]>((resolve, reject) => {
    const id = uid();
    const finish = () => { queue = queue.filter(job => job.id !== id); notify(); };
    queue = [...queue, {
      id, rows, wall,
      complete: parts => { finish(); resolve(parts); },
      fail: error => { finish(); reject(error); },
    }];
    notify();
  });
}
