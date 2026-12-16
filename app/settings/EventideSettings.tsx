"use client";

import { useEffect, useRef, useState } from "react";
import { NativeSwitch } from "@/components/NativePage";
import { api, type EventideSettings as EventideOptions, type EventideState, type MoodSettings } from "@/lib/api";
import { useStore } from "@/lib/store";

type Options = { mood: MoodSettings; eventide: EventideOptions };
type Patch = { mood?: Partial<MoodSettings>; eventide?: Partial<EventideOptions> };

export default function EventideSettings() {
  const { toast } = useStore();
  const [saved, setSaved] = useState<Options | null>();
  const [bodyState, setBodyState] = useState<EventideState | null>();
  const [callWords, setCallWords] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    let active = true;
    api.getSettings().then(config => {
      if (active) {
        setSaved(config.mood && config.eventide ? { mood: config.mood, eventide: config.eventide } : null);
        setCallWords(config.eventide?.callWords ?? "");
      }
    }).catch(() => { if (active) setSaved(null); });
    return () => { active = false; };
  }, []);

  const eventideOn = saved?.mood.engine === "eventide";
  useEffect(() => {
    if (!eventideOn) return;
    let active = true;
    setBodyState(undefined);
    api.getEventideState().then(result => { if (active) setBodyState(result); })
      .catch(() => { if (active) setBodyState(null); });
    return () => { active = false; };
  }, [eventideOn]);

  async function save(patch: Patch) {
    if (!saved || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const config = await api.saveSettings(patch);
      if (!config.mood || !config.eventide) throw new Error("新版 Echo 后端接通后才能保存情绪设置");
      if (patch.eventide?.callWords !== undefined) setCallWords(config.eventide.callWords ?? "");
      setSaved({ mood: config.mood, eventide: config.eventide });
    } catch (error) {
      toast((error as Error).message || "情绪设置没存上");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (saved === undefined) return null;
  if (saved === null) return <p role="status" className="text-[13px] text-[var(--ios-secondary)]">情绪设置暂时读不到，请确认新版 Echo 后端已接通。</p>;

  return <div className="text-[var(--ios-text)]">
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-[var(--ios-separator)]">
      <label htmlFor="mood-engine" className="text-[15px]">情绪引擎</label>
      <select id="mood-engine" className="ios-field rounded-[10px] bg-[var(--ios-fill)] px-3 py-2 text-base"
        value={saved.mood.engine} disabled={busy}
        onChange={event => void save({ mood: { engine: event.target.value as MoodSettings["engine"] } })}>
        <option value="affect">新引擎</option>
        <option value="eventide">晚潮</option>
        <option value="off">关</option>
      </select>
    </div>
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-[var(--ios-separator)]">
      <span className="text-[15px]">直白表达</span>
      <NativeSwitch label="直白表达" checked={eventideOn ? saved.eventide.adult : saved.mood.explicit}
        disabled={busy} onChange={value => void save(
          eventideOn ? { eventide: { adult: value } } : { mood: { explicit: value } }
        )} />
    </div>
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-[var(--ios-separator)]">
      <span className="text-[15px]">梦境</span>
      <NativeSwitch label="梦境" checked={saved.eventide.dreams ?? true} disabled={busy}
        onChange={value => void save({ eventide: { dreams: value } })} />
    </div>
    <p className="mt-2 text-[13px] leading-relaxed text-[var(--ios-secondary)]">新引擎让聊天和线下接着同一份心情。梦境可单独开关，随主动消息发送，遵守免打扰和发送上限。</p>
    {eventideOn && <form className="mt-4" onSubmit={event => { event.preventDefault(); void save({ eventide: { callWords: callWords.trim() } }); }}>
      <label htmlFor="eventide-call-words" className="text-[15px]">称呼触发词</label>
      <div className="mt-2 flex items-center gap-2">
        <input id="eventide-call-words" className="ios-field h-11 min-w-0 flex-1 rounded-[10px] bg-[var(--ios-fill)] px-3 text-base"
          value={callWords} maxLength={500} aria-describedby="eventide-call-help"
          disabled={busy || saved.eventide.callWords === undefined} onChange={event => setCallWords(event.target.value)} />
        <button type="submit" className="min-h-11 rounded-[10px] bg-[var(--ios-action)] px-4 text-sm font-semibold text-[var(--ios-action-text)] disabled:opacity-40"
          disabled={busy || saved.eventide.callWords === undefined || callWords.trim() === saved.eventide.callWords}>保存</button>
      </div>
      <p id="eventide-call-help" className="mt-2 text-[13px] text-[var(--ios-secondary)]">可留空。多个称呼用逗号分隔。</p>
    </form>}
    {eventideOn && <section aria-label="当前身体状态" className="mt-4 rounded-xl bg-[var(--ios-fill)] px-3.5 py-3">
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
