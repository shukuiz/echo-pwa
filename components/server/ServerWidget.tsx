"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { percent } from "@/lib/server-data";
import { ServerRing, StatusDot } from "./ServerVisuals";
import { useServerPoll } from "./useServerPoll";

export function ServerWidget({ editing, onOpen }: { editing: boolean; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const snapshot = useServerPoll(api.serverOverview, 30_000, visible);
  const data = snapshot?.data?.supported && !snapshot.error ? snapshot.data : null;
  const state = data ? "online" : snapshot?.error ? "offline" : "unknown";
  const label = data ? "在线" : snapshot?.error ? "连接失败" : "状态未知";

  useEffect(() => {
    const target = ref.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.intersectionRatio >= 0.25), {
      root: target.closest(".pager"), threshold: 0.25,
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return <button ref={ref} type="button" className="server-widget-body" aria-label={`打开服务器 · ${label} · CPU ${percent(data?.cpu?.percent)} · 内存 ${percent(data?.memory?.percent)}`}
    tabIndex={editing ? -1 : undefined} onClick={(event) => { if (!event.detail && !editing) onOpen(); }}>
    <span className="server-widget-title"><StatusDot state={state} />服务器</span>
    <span className="server-widget-metrics" aria-hidden="true">
      <span><ServerRing value={data?.cpu?.percent} label="CPU" /><span>CPU</span></span>
      <span><ServerRing value={data?.memory?.percent} label="内存" /><span>内存</span></span>
    </span>
  </button>;
}
