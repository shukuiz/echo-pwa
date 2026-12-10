"use client";

import { flushSync } from "react-dom";
import { NativeSwitch } from "@/components/NativePage";
import { haptic } from "@/lib/haptic";
import type { Settings } from "@/lib/model";
import { useStore } from "@/lib/store";
import { SettingsGroup } from "../SettingsList";
import SettingsScreen from "../SettingsScreen";

type InteractionSettings = Pick<Settings, "patMySuffix" | "patEchoSuffix" | "patEchoEnabled" | "hapticFeedback">;

export default function InteractionPage() {
  const { ready, settings, set } = useStore();
  const update = (patch: InteractionSettings) => set("settings", current => ({ ...current, ...patch }));

  return <SettingsScreen title="互动">
    <SettingsGroup title="拍一拍" footer="双击祂的头像就是拍一拍，祂会接着回你。">
      <SuffixField label="我拍祂的后缀" value={settings.patMySuffix ?? "的脑袋"} disabled={!ready}
        onChange={patMySuffix => update({ patMySuffix })} />
      <SuffixField label="祂拍我的后缀" value={settings.patEchoSuffix ?? "的小脸"} disabled={!ready}
        onChange={patEchoSuffix => update({ patEchoSuffix })} />
      <div className="ios-row">
        <span className="ios-row-text">祂会主动拍我</span>
        <NativeSwitch label="祂会主动拍我" checked={settings.patEchoEnabled !== false} disabled={!ready}
          onChange={patEchoEnabled => update({ patEchoEnabled })} />
      </div>
    </SettingsGroup>
    <SettingsGroup title="触感" footer="需要 iOS 18 及以上。">
      <div className="ios-row">
        <span className="ios-row-text">触感反馈</span>
        <NativeSwitch label="触感反馈" checked={settings.hapticFeedback !== false} disabled={!ready} hapticFeedback={false}
          onChange={hapticFeedback => {
            if (!hapticFeedback) haptic();
            // Activating the native switch must stay in the click's synchronous call chain.
            flushSync(() => update({ hapticFeedback }));
            if (hapticFeedback) haptic();
          }} />
      </div>
    </SettingsGroup>
  </SettingsScreen>;
}

function SuffixField({ label, value, disabled, onChange }: {
  label: string; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  return <label className="ios-row">
    <span className="ios-row-text">{label}</span>
    <input type="text" value={value} maxLength={40} disabled={disabled} placeholder="留空"
      className="min-h-11 w-1/2 min-w-0 bg-transparent text-end text-[var(--ios-secondary)] placeholder:text-[var(--ios-secondary)] focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2"
      onChange={event => onChange(event.target.value)} />
  </label>;
}
