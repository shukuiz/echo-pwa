"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { whilePageVisible } from "@/lib/page-visibility";
import type { Msg } from "@/lib/model";
import { disablePush, enablePush, getPushState, PUSH_CHANGED, pushErrorMessage, type PushState } from "@/lib/push";

type AlertMessage = Pick<Msg, "id" | "text"> & { windowId?: string };
let audioContext: AudioContext | undefined;

function playTone(type: "soft" | "bell" | "tap") {
  try {
    const Context = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    audioContext ??= new Context();
    if (audioContext.state === "suspended") void audioContext.resume().catch(() => {});
    const now = audioContext.currentTime;
    const frequencies = type === "bell" ? [880, 1174] : type === "tap" ? [520] : [660, 880];
    frequencies.forEach((frequency, index) => {
      const oscillator = audioContext!.createOscillator();
      const gain = audioContext!.createGain();
      oscillator.type = type === "tap" ? "sine" : "triangle";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, now + index * .09);
      gain.gain.exponentialRampToValueAtTime(.07, now + index * .09 + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, now + index * .09 + (type === "tap" ? .12 : .24));
      oscillator.connect(gain).connect(audioContext!.destination);
      oscillator.start(now + index * .09);
      oscillator.stop(now + index * .09 + .26);
    });
  } catch {}
}

export function MessageAlerts() {
  const { messages, chatWindowId, ready, historyReady, settings, refreshChatHistory } = useStore();
  const pathname = usePathname();
  const router = useRouter();
  const known = useRef<Map<string, string>>(new Map());
  const openedAt = useRef(Date.now());
  const lastWindow = useRef<string>();
  const [notice, setNotice] = useState<AlertMessage | null>(null);
  const hideTimer = useRef<number>();

  useEffect(() => {
    if (!ready || !historyReady) return;
    const windowKey = chatWindowId ?? "local";
    const sameWindow = lastWindow.current === windowKey;
    if (!sameWindow) known.current.clear();
    lastWindow.current = windowKey;
    const seen = new Map<string, string>();
    const query = new URLSearchParams(location.search);
    const viewing = pathname === "/chat" && (!query.get("window") || query.get("window") === chatWindowId)
      || pathname === "/chat/windows" && !!chatWindowId && query.get("id") === chatWindowId;
    if (viewing) setNotice(null);
    for (const message of messages) {
      const previous = known.current.get(message.id);
      const completed = message.role === "echo" && message.status === "done"
        && (previous === "streaming" || (!previous && sameWindow && (message.at ?? 0) >= openedAt.current));
      if (completed && !viewing && !document.hidden) {
        if (settings.messageBanner) {
          setNotice({ id: message.id, windowId: chatWindowId, text: message.text.slice(0, 180) });
          window.clearTimeout(hideTimer.current);
          hideTimer.current = window.setTimeout(() => setNotice(null), 5500);
        }
        if (settings.messageSound) playTone(settings.messageSoundType ?? "soft");
      }
      seen.set(message.id, message.status ?? "done");
    }
    known.current = seen;
  }, [messages, chatWindowId, historyReady, pathname, ready, settings.messageBanner, settings.messageSound, settings.messageSoundType]);

  useEffect(() => {
    if (!ready || pathname === "/chat") return;
    return whilePageVisible(() => {
      const controller = new AbortController();
      const refresh = () => { void refreshChatHistory(controller.signal).catch(() => {}); };
      refresh();
      window.addEventListener("online", refresh);
      const timer = window.setInterval(refresh, 10_000);
      return () => {
        controller.abort();
        window.removeEventListener("online", refresh);
        window.clearInterval(timer);
      };
    });
  }, [pathname, ready, refreshChatHistory]);

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  if (!notice) return null;
  return <button type="button" className="echo-message-alert" onClick={() => {
    const query = new URLSearchParams({ focus: notice.id });
    if (notice.windowId) { query.set("widget", "1"); query.set("window", notice.windowId); }
    setNotice(null);
    router.push(`/chat?${query}`);
  }}>
    <b>新消息</b><span>{notice.text || "收到一条新消息"}</span>
  </button>;
}

export function MessageAlertSettings() {
  const { settings, set } = useStore();
  const [push, setPush] = useState<PushState>();
  const [pushError, setPushError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const refreshPush = useCallback(() => {
    const ticket = ++request.current;
    void getPushState().then(value => { if (ticket === request.current) setPush(value); })
      .catch(error => { if (ticket === request.current) setPushError(pushErrorMessage(error)); });
  }, []);
  useEffect(() => {
    refreshPush();
    window.addEventListener(PUSH_CHANGED, refreshPush);
    return () => { request.current++; window.removeEventListener(PUSH_CHANGED, refreshPush); };
  }, [refreshPush]);
  async function updatePush(enable: boolean) {
    setBusy(true); setPushError("");
    try { if (enable) await enablePush(); else await disablePush(); }
    catch (error) { setPushError(pushErrorMessage(error)); }
    finally { refreshPush(); setBusy(false); }
  }
  const update = (patch: Partial<typeof settings>) => set("settings", current => ({ ...current, ...patch }));
  return <div className="divide-y divide-line">
    <div className="space-y-2 px-4 py-3">
      <b className="text-[14px]">系统推送</b>
      {push?.supported && <p className="text-[13px] text-mute">系统{push.permission === "granted" ? "已允许" : push.permission === "denied" ? "未允许" : "未选择"} · 本机{push.subscribed ? "已订阅" : "未订阅"} · 服务器{push.registered ? "已登记" : "未登记"}</p>}
      {(pushError || (push?.supported && push.error)) && <p role="alert" className="text-[13px]">{pushError || (push?.supported && push.error)}</p>}
      {push?.supported && <div className="flex flex-wrap gap-2">
        {(!push.enabled || !push.registered) && <button type="button" className="btn-ghost min-h-11 px-4" disabled={busy || push.permission === "denied"} onClick={() => void updatePush(true)}>{push.enabled ? "重新开启" : "开启系统推送"}</button>}
        {(push.enabled || push.subscribed) && <button type="button" className="btn-ghost min-h-11 px-4" disabled={busy} onClick={() => void updatePush(false)}>关闭系统推送</button>}
      </div>}
      {push && !push.supported && <p className="text-[13px] text-mute">{push.reason}</p>}
    </div>
    <label className="flex min-h-12 items-center justify-between gap-4 px-4"><span>应用内横幅</span><input type="checkbox" checked={settings.messageBanner} onChange={e => update({ messageBanner: e.target.checked })} /></label>
    <label className="flex min-h-12 items-center justify-between gap-4 px-4"><span>提示音</span><input type="checkbox" checked={settings.messageSound} onChange={e => update({ messageSound: e.target.checked })} /></label>
    <div className="flex items-center gap-2 px-4 py-3">
      <select aria-label="提示音" className="field min-h-11 flex-1" value={settings.messageSoundType} onChange={e => update({ messageSoundType: e.target.value as typeof settings.messageSoundType })}>
        <option value="soft">轻柔</option><option value="bell">清脆</option><option value="tap">短音</option>
      </select>
      <button type="button" className="btn-ghost min-h-11 px-4" onClick={() => playTone(settings.messageSoundType)}>试听</button>
    </div>
  </div>;
}
