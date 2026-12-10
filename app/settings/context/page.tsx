"use client";

import { useState } from "react";
import { PageShell } from "@/components/Chrome";
import { GIcon } from "@/components/glass/Wall";
import { NativeSwitch } from "@/components/NativePage";
import { CharName } from "@/lib/store";
import { readRecap, rebuildRecap, saveRecapSettings, type RecapSettings, type RecapSettingsPatch } from "@/lib/recap";
import { SettingsGroup, SettingsLink } from "../SettingsList";
import RecapLoadState from "./RecapLoadState";
import { useRecap } from "./useRecap";
import "./recap.css";

const PROVIDERS = [
  { id: "agy", title: "反重力" },
  { id: "siliconflow", title: "硅基流动" },
] as const;

export default function ContextSettingsPage() {
  const { recap, busy, loadError, writeError, reload, update } = useRecap();
  const [starting, setStarting] = useState(false);

  function save(patch: RecapSettingsPatch) {
    return update(async () => {
      await saveRecapSettings(patch);
      return readRecap();
    });
  }

  async function catchUp(windowId: string) {
    setStarting(true);
    try {
      await update(() => rebuildRecap(windowId, "catch-up"));
    } finally {
      setStarting(false);
    }
  }

  const settings = recap?.settings;
  const latestFailure = recap?.failures.at(-1);
  const arranging = starting || recap?.pending;

  return <PageShell title="上下文与换窗" back="/settings" backLabel="设置" compactTitle>
    {!recap || !settings ? <RecapLoadState error={loadError} onRetry={reload} /> : <div className="settings-screen recap-context">
      {(recap.uncoveredCount > 0 || latestFailure || arranging) && <div className="recap-backlog">
        <p role="status">{recap.uncoveredCount > 0
          ? `有 ${recap.uncoveredCount} 条没整理上${latestFailure ? `（上次失败：${latestFailure.error}）` : ""}`
          : arranging ? "正在整理小本本…"
          : `上次整理失败（${latestFailure?.error}）`}</p>
        <button type="button" className="recap-inline-action" disabled={busy || arranging || !settings.enabled}
          onClick={() => void catchUp(recap.windowId)}>{arranging ? "整理中…" : "一次补整理"}</button>
      </div>}
      {(loadError || writeError) && <p className="recap-notice" role="alert">{writeError || loadError}</p>}

      <SettingsGroup title="本窗前情" footer={<>每聊 30 条，把前面的重点整理进小本本，回你之前<CharName />会先翻一眼。</>}>
        <div className="ios-row">
          <span className="ios-row-text">本窗前情</span>
          <NativeSwitch label="本窗前情" checked={settings.enabled} disabled={busy} onChange={(enabled) => void save({ enabled })} />
        </div>
        <SettingsLink href="/settings/context/recap">查看和修改</SettingsLink>
      </SettingsGroup>

      <SettingsGroup title="整理用的模型">
        <div role="radiogroup" aria-label="整理用的模型">
          {PROVIDERS.map(({ id, title }) => <label key={id} className="ios-row recap-provider">
            <input type="radio" name="recap-provider" className="sr-only" checked={settings.provider === id} disabled={busy}
              onChange={() => void save({ provider: id })} />
            <span className="ios-row-text">{title}<small>{id === "agy" ? "免费额度，用完先用旧的" : settings.siliconflowModel}</small></span>
            {settings.provider === id && <GIcon n="check" s={18} w={2.5} />}
          </label>)}
        </div>
        <ModelFields settings={settings} keyTail={recap.siliconflowKeyTail} busy={busy} onSave={save}
          key={`${settings.provider}:${settings.agyModel}:${settings.siliconflowModel}:${recap.siliconflowKeyTail}`} />
      </SettingsGroup>

      <SettingsGroup title="换窗提醒">
        <div className="ios-row">
          <span className="ios-row-text">超过 300 条提醒我</span>
          <NativeSwitch label="超过 300 条提醒我" checked={settings.remind300} disabled={busy} onChange={(remind300) => void save({ remind300 })} />
        </div>
        <div className="ios-row">
          <span className="ios-row-text">这一窗</span>
          <span className="ios-value tabular-nums">{recap.messageCount} 条</span>
        </div>
      </SettingsGroup>
    </div>}
  </PageShell>;
}

function ModelFields({ settings, keyTail, busy, onSave }: {
  settings: RecapSettings;
  keyTail: string | null;
  busy: boolean;
  onSave: (patch: RecapSettingsPatch) => Promise<boolean>;
}) {
  const siliconflow = settings.provider === "siliconflow";
  const modelField = siliconflow ? "siliconflowModel" : "agyModel";
  const [model, setModel] = useState(settings[modelField]);
  const [apiKey, setApiKey] = useState("");
  const modelChanged = model.trim() !== settings[modelField];
  const keyChanged = siliconflow && !!apiKey.trim();
  const canSave = !busy && !!model.trim() && (modelChanged || keyChanged);

  async function save() {
    if (!canSave) return;
    const saved = await onSave({
      ...(modelChanged ? { [modelField]: model.trim() } : {}),
      ...(keyChanged ? { siliconflowKey: apiKey.trim() } : {}),
    });
    if (saved) setApiKey("");
  }

  return <form className="recap-model-fields" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    {siliconflow && <label className="ios-row recap-field-row">
      <span>API Key</span>
      <input type="password" className="recap-input" value={apiKey} autoComplete="off" spellCheck={false}
        placeholder={keyTail ? `•••• ${keyTail}` : "输入 API Key"} disabled={busy} onChange={(event) => setApiKey(event.target.value)} />
    </label>}
    <label className="ios-row recap-field-row">
      <span>模型名</span>
      <input type="text" className="recap-input" value={model} maxLength={200} autoCapitalize="none" spellCheck={false}
        disabled={busy} onChange={(event) => setModel(event.target.value)} />
    </label>
    {(modelChanged || keyChanged) && <div className="ios-row recap-save-row">
      <button type="submit" className="recap-inline-action" disabled={!canSave}>{busy ? "保存中…" : "保存"}</button>
    </div>}
  </form>;
}
