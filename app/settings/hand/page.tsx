"use client";

import { useState } from "react";
import { Segmented } from "@/components/Chrome";
import { NativeSwitch } from "@/components/NativePage";
import { IconCode, IconHand, IconWand } from "@/components/Icons";
import { api } from "@/lib/api";
import type { Hand, Settings } from "@/lib/model";
import { useStore } from "@/lib/store";
import SettingsScreen, { SettingsLoadError } from "../SettingsScreen";
import { useSettingsSnapshot } from "../useSettingsSnapshot";

export default function HandSettingsPage() {
  const { set, toast } = useStore();
  const { config: settings, setConfig, error, reload } = useSettingsSnapshot();
  const [saving, setSaving] = useState(false);

  async function upd(patch: Partial<Pick<Settings, "codexEnabled" | "claudeEnabled" | "defaultHand">>) {
    if (!settings || saving) return;
    const next = { ...settings, ...patch };
    if (next.defaultHand === "codex" && !next.codexEnabled && next.claudeEnabled) patch.defaultHand = "claude";
    if (next.defaultHand === "claude" && !next.claudeEnabled && next.codexEnabled) patch.defaultHand = "codex";
    setSaving(true);
    try {
      const saved = await api.saveSettings(patch);
      const { codexEnabled, claudeEnabled, defaultHand } = saved;
      setConfig(saved);
      set("settings", (current) => ({ ...current, codexEnabled, claudeEnabled, defaultHand }));
    } catch (cause) {
      toast((cause as Error).message || "保存失败");
    } finally { setSaving(false); }
  }

  if (!settings) return <SettingsScreen title="动手入口">
    {error && <SettingsLoadError message={error} onRetry={reload} />}
  </SettingsScreen>;

  const noneEnabled = !settings.codexEnabled && !settings.claudeEnabled;

  return <SettingsScreen title="动手入口">
    <div className="ios-group settings-flush divide-y divide-line">
      <Row icon={<IconCode size={20} />} title="Codex" sub={settings.codexEnabled ? "已启用" : "已关闭"}>
        <NativeSwitch disabled={saving} label="启用 Codex" checked={settings.codexEnabled} onChange={(v) => upd({ codexEnabled: v })} />
      </Row>
      <Row icon={<IconWand size={20} />} title="Claude Code" sub={settings.claudeEnabled ? "已启用" : "已关闭"}>
        <NativeSwitch disabled={saving} label="启用 Claude Code" checked={settings.claudeEnabled} onChange={(v) => upd({ claudeEnabled: v })} />
      </Row>
      <div className="space-y-2 p-4">
        <p className="flex items-center gap-1.5 text-[14px] text-mute"><IconHand size={16} /> 当前默认动手入口</p>
        {noneEnabled ? (
          <p className="rounded-2xl bg-fog px-4 py-3 text-[15px] text-mute">两个入口都关闭了，MCP 工具全部走 API，不碰后端。</p>
        ) : (
          <Segmented<Hand>
            value={settings.defaultHand}
            onChange={(v) => upd({ defaultHand: v })}
            options={[
              { value: "codex", label: "Codex", disabled: saving || !settings.codexEnabled },
              { value: "claude", label: "Claude Code", disabled: saving || !settings.claudeEnabled },
            ]}
          />
        )}
        <p className="text-[12px] text-mute">开启任一入口后，MCP 工具自动交给后端执行；都关闭则只用 API。</p>
      </div>
    </div>
  </SettingsScreen>;
}

function Row({ icon, title, sub, children }: { icon: React.ReactNode; title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 p-4">
      <span className="orb h-10 w-10 shrink-0">{icon}</span>
      <div className="flex-1">
        <p className="text-[16px] font-medium">{title}</p>
        <p className="text-[13px] text-mute">{sub}</p>
      </div>
      {children}
    </div>
  );
}
