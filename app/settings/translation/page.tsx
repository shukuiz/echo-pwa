"use client";

import { useState } from "react";
import { NativeSegments } from "@/components/NativePage";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import SettingsScreen from "../SettingsScreen";
import { useSettingsSnapshot } from "../useSettingsSnapshot";
import { TRANSLATION_OPTIONS, type TranslationDisplay } from "../translation-options";

export default function TranslationPage() {
  const { settings, ready, set, toast } = useStore();
  const { config, setConfig, error } = useSettingsSnapshot();
  const [saving, setSaving] = useState(false);
  const selected = config?.translateShow ?? settings.translateShow;

  async function update(value: TranslationDisplay) {
    if (saving || value === selected) return;
    if (!config?.translateShow) {
      set("settings", (current) => ({ ...current, translateShow: value }));
      return;
    }
    setSaving(true);
    try {
      const saved = await api.saveSettings({ translateShow: value });
      const next = saved.translateShow ?? value;
      setConfig({ ...config, translateShow: next });
      set("settings", (current) => ({ ...current, translateShow: next }));
    } catch (cause) {
      toast((cause as Error).message || "保存失败");
    } finally { setSaving(false); }
  }

  return <SettingsScreen title="翻译显示">
    {ready && (config || error) && <div className="ios-group">
      <NativeSegments label="翻译显示" value={selected} onChange={update}
        options={TRANSLATION_OPTIONS.map((option) => ({ ...option, disabled: saving }))} />
    </div>}
  </SettingsScreen>;
}
