"use client";

import { useEffect, useRef, useState } from "react";
import { SettingsDrawer } from "@/components/Chrome";
import { NativeSwitch } from "@/components/NativePage";
import { api, type EventideSettings as EventideOptions, type EventideState } from "@/lib/api";
import { useStore } from "@/lib/store";

const switches = [
  { key: "enabled", label: "身体状态（晚潮）" },
  { key: "adult", label: "成人模式" },
  { key: "dreams", label: "梦境" },
] as const;

function EventideOptionsBody({ open }: { open: boolean }) {
  const { toast } = useStore();
  const [saved, setSaved] = useState<EventideOptions | null>();
  const [bodyState, setBodyState] = useState<EventideState | null>();
  const [callWords, setCallWords] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    let active = true;
    api.getSettings().then(config => {
      if (active) {
        setSaved(config.eventide ?? null);
        setCallWords(config.eventide?.callWords ?? "");
      }
    }).catch(() => { if (active) setSaved(null); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!open || !saved?.enabled) return;
    let active = true;
    setBodyState(undefined);
    api.getEventideState().then(result => { if (active) setBodyState(result); })
      .catch(() => { if (active) setBodyState(null); });
    return () => { active = false; };
  }, [open, saved?.enabled]);

  async function save(patch: Partial<EventideOptions>) {
    if (!saved || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const config = await api.saveSettings({ eventide: patch });
      if (!config.eventide) throw new Error("新版 Echo 后端接通后才能保存晚潮设置");
      if ("callWords" in patch) {
        if (config.eventide.callWords === undefined) throw new Error("新版 Echo 后端接通后才能保存称呼触发词");
        setCallWords(config.eventide.callWords);
      }
      setSaved(config.eventide);
    } catch (error) {
      toast((error as Error).message || "晚潮设置没存上");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <div className="text-[var(--ios-text)]">
    {switches.map(({ key, label }) => <div key={key} className="flex min-h-12 items-center justify-between gap-3 border-b border-[var(--ios-separator)]">
      <span className="text-[15px]">{label}</span>
      <NativeSwitch label={label} checked={saved?.[key] ?? true} disabled={!saved || busy || (key === "dreams" && (!saved.enabled || saved.dreams === undefined))} onChange={value => void save({ [key]: value })} />
    </div>)}
    <p className="mt-2 text-[13px] leading-relaxed text-[var(--ios-secondary)]">梦境随主动消息发送，遵守免打扰和发送上限。</p>
    <form className="mt-4" onSubmit={event => { event.preventDefault(); void save({ callWords: callWords.trim() }); }}>
      <label htmlFor="eventide-call-words" className="text-[15px]">称呼触发词</label>
      <div className="mt-2 flex items-center gap-2">
        <input id="eventide-call-words" className="ios-field h-11 min-w-0 flex-1 rounded-[10px] bg-[var(--ios-fill)] px-3 text-base"
          value={callWords} maxLength={500} aria-describedby="eventide-call-help"
          disabled={busy || saved?.callWords === undefined} onChange={event => setCallWords(event.target.value)} />
        <button type="submit" className="min-h-11 rounded-[10px] bg-[var(--ios-action)] px-4 text-sm font-semibold text-[var(--ios-action-text)] disabled:opacity-40"
          disabled={busy || saved?.callWords === undefined || callWords.trim() === saved.callWords}>保存</button>
      </div>
      <p id="eventide-call-help" className="mt-2 text-[13px] text-[var(--ios-secondary)]">可留空。多个称呼用逗号分隔。</p>
    </form>
    {saved === null && <p className="mt-4 text-[13px] text-[var(--ios-secondary)]">晚潮设置暂时读不到，请确认新版 Echo 后端已接通。</p>}
    {saved?.enabled && <section aria-label="当前身体状态" className="mt-4 rounded-xl bg-[var(--ios-fill)] px-3.5 py-3">
      {bodyState?.cycle ? <>
        <h3 className="text-[15px] font-semibold">{bodyState.cycle}</h3>
        <dl className="mt-2">
          {bodyState.levels.map(({ label, level }) => <div key={label} className="flex items-center justify-between gap-3 border-t border-[var(--ios-separator)] py-1.5 text-[13px]">
            <dt>{label}</dt><dd className="text-[var(--ios-secondary)]">{level}</dd>
          </div>)}
          {bodyState.activeEvent && <div className="flex items-center justify-between gap-3 border-t border-[var(--ios-separator)] pt-2 text-[13px]">
            <dt className="shrink-0">当前事件</dt><dd className="text-right">{bodyState.activeEvent}</dd>
          </div>}
        </dl>
      </> : <p role="status" className="text-[13px] text-[var(--ios-secondary)]">
        {bodyState === undefined ? "正在读取身体状态…" : bodyState === null ? "晚潮服务暂时不可用。" : "聊一轮后就能看到身体状态。"}
      </p>}
    </section>}
  </div>;
}

export default function EventideSettings() {
  const [open, setOpen] = useState(false);
  return <SettingsDrawer title="身体状态" onOpenChange={setOpen}><EventideOptionsBody open={open} /></SettingsDrawer>;
}
