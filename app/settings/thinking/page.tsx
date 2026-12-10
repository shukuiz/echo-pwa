"use client";

import { Toggle } from "@/components/Chrome";
import { useStore } from "@/lib/store";
import ThinkingSettings, { type ThinkTarget } from "../ThinkingSettings";
import SettingsScreen, { SettingsLoadError } from "../SettingsScreen";
import { SettingsGroup } from "../SettingsList";
import { connectionChoices, connectionIsCurrent } from "../chat-connections";
import { useSettingsSnapshot } from "../useSettingsSnapshot";

export default function ThinkingPage() {
  const { settings, set, ready } = useStore();
  const { config, error, reload, setConfig } = useSettingsSnapshot();
  const targets = config ? connectionChoices(config)
    .filter((c) => c.kind !== "official" || !!c.keyMask || connectionIsCurrent(c, config))
    .map((c): ThinkTarget => ({
      key: c.kind === "official" ? `official:${c.provider}` : c.kind === "custom" ? `custom:${c.id}` : "codex",
      name: c.name, kind: c.kind, provider: c.kind === "official" ? c.provider : c.kind,
      id: c.kind === "custom" ? c.id : undefined, model: c.model, current: connectionIsCurrent(c, config),
    })) : [];

  return <SettingsScreen title="思考">
    {config ? <div className="ios-group">
      <ThinkingSettings config={config} targets={targets} onSaved={(next) => {
        setConfig(next);
        set("settings", (current) => ({ ...current, presets: next.presets, officialThinking: next.officialThinking, codexThinking: next.codex?.thinking }));
      }} />
    </div> : error ? <SettingsLoadError message={error} onRetry={reload} /> : null}
    {ready && (config || error) && <SettingsGroup title="思考翻译" footer="模型用英文思考时，展开那一下自动翻成中文，用的是免费翻译接口，不花 token。不展开就不翻，翻不出来就照旧显示原文。">
      <div className="ios-row justify-between">
        <span className="ios-row-text">展开思考框时翻成中文</span>
        <Toggle label="思考翻译" on={settings.thinkTranslate !== false} onChange={(v) => set("settings", (s) => ({ ...s, thinkTranslate: v }))} />
      </div>
    </SettingsGroup>}
  </SettingsScreen>;
}
