"use client";

import { useEffect, useRef, useState } from "react";
import { SettingsDrawer } from "@/components/Chrome";
import { NativeSwitch } from "@/components/NativePage";
import { api, type EventideSettings as EventideOptions } from "@/lib/api";
import { useStore } from "@/lib/store";

const switches = [
  { key: "enabled", label: "身体状态（晚潮）" },
  { key: "adult", label: "成人模式" },
] as const;

function EventideOptionsBody() {
  const { toast } = useStore();
  const [saved, setSaved] = useState<EventideOptions | null>();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    let active = true;
    api.getSettings().then(config => {
      if (active) setSaved(config.eventide ?? null);
    }).catch(() => { if (active) setSaved(null); });
    return () => { active = false; };
  }, []);

  async function save(key: keyof EventideOptions, value: boolean) {
    if (!saved || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const config = await api.saveSettings({ eventide: { [key]: value } });
      if (!config.eventide) throw new Error("新版 Echo 后端接通后才能保存晚潮设置");
      setSaved(config.eventide);
    } catch (error) {
      toast((error as Error).message || "晚潮设置没存上");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <>
    {switches.map(({ key, label }) => <div key={key} className="flex min-h-12 items-center justify-between gap-3">
      <span className="text-[15px]">{label}</span>
      <NativeSwitch label={label} checked={saved?.[key] ?? true} disabled={!saved || busy} onChange={value => void save(key, value)} />
    </div>)}
    <p className="mt-2 text-[13px] leading-relaxed text-mute">
      {saved === null ? "晚潮设置暂时读不到，请确认新版 Echo 后端已接通。" : "接通晚潮服务后，角色会在聊天中参考自己的身体周期。"}
    </p>
  </>;
}

export default function EventideSettings() {
  return <SettingsDrawer title="身体状态"><EventideOptionsBody /></SettingsDrawer>;
}
