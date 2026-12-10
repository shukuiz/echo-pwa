"use client";

import { Segmented } from "@/components/Chrome";
import { useBall } from "@/lib/ball";
import { useStore } from "@/lib/store";
import { SettingsGroup, SettingsLink } from "../SettingsList";
import SettingsScreen from "../SettingsScreen";

export default function AppearancePage() {
  const { ready, theme, set } = useStore();
  const ball = useBall();
  const ballName = { glass: "玻璃", snow: "雪花", vinyl: "液体唱片", custom: "自己的图" }[ball.style];

  return <SettingsScreen title="聊天外观">
    {ready && <div className="ios-group">
      <Segmented value={theme} onChange={(value) => set("theme", value)}
        options={[{ value: "light", label: "浅色" }, { value: "dark", label: "深色" }]} />
    </div>}
    <SettingsGroup title="样式">
      <SettingsLink href="/beauty?from=settings">打开美化</SettingsLink>
      <SettingsLink href="/settings/ball" value={ball.enabled ? ballName : "已关"}>悬浮球</SettingsLink>
    </SettingsGroup>
  </SettingsScreen>;
}
