"use client";

import { useState } from "react";
import { api, ECHO_AUTH_ENABLED } from "@/lib/api";
import { squareImage } from "@/lib/image";
import { useStore, charNameOf } from "@/lib/store";
import SettingsScreen, { SettingsLoadError } from "../SettingsScreen";
import { SettingsGroup } from "../SettingsList";
import { useSettingsSnapshot } from "../useSettingsSnapshot";

type AvatarField = "avatarMe" | "avatarEcho";

export default function AvatarsPage() {
  const { settings, set, toast } = useStore();
  const { config, setConfig, error, reload } = useSettingsSnapshot();
  const [savingName, setSavingName] = useState(false);
  const [editing, setEditing] = useState(false);
  const source = config ?? (error && !ECHO_AUTH_ENABLED ? settings : undefined);

  async function saveName(value: string) {
    setEditing(false);
    const name = value.trim();
    if (!source || name === source.charName) return;
    setSavingName(true);
    try {
      const saved = await api.saveSettings({ charName: name });
      const charName = saved.charName ?? name;
      setConfig((current) => current ? { ...current, charName } : saved);
      set("settings", (current) => ({ ...current, charName }));
    } catch {
      toast("角色名没存上");
    } finally { setSavingName(false); }
  }

  function updateAvatar(field: AvatarField, value: string) {
    setConfig((current) => current ? { ...current, [field]: value } : current);
    set("settings", (current) => ({ ...current, [field]: value }));
  }

  return <SettingsScreen title="头像和名字">
    {source ? <>
      <SettingsGroup title="头像">
        <div className="grid grid-cols-2 gap-4 p-4">
          <AvatarPicker label="我的头像" field="avatarMe" value={source.avatarMe ?? ""} onChange={updateAvatar} />
          <AvatarPicker label={`${charNameOf(source)}的头像`} field="avatarEcho" value={source.avatarEcho ?? ""} onChange={updateAvatar} />
        </div>
      </SettingsGroup>
      <SettingsGroup title="名字" footer="界面上显示的角色名称，空着就是「祂」。">
        {editing ? <div className="ios-row">
          <label htmlFor="character-name" className="shrink-0">角色名称</label>
          <input id="character-name" autoFocus className="ios-field min-h-11 min-w-0 flex-1 text-right" maxLength={20}
            defaultValue={source.charName} placeholder="祂" onBlur={(event) => void saveName(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        </div> : <button type="button" className="ios-row settings-link" disabled={savingName} onClick={() => setEditing(true)}>
          <span className="ios-row-text">角色名称</span>
          <span className="ios-value">{charNameOf(source)}</span>
        </button>}
      </SettingsGroup>
    </> : error ? <SettingsLoadError message={error} onRetry={reload} /> : null}
  </SettingsScreen>;
}

function AvatarPicker({ label, field, value, onChange }: {
  label: string;
  field: AvatarField;
  value: string;
  onChange: (field: AvatarField, value: string) => void;
}) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);

  async function change(file?: File) {
    if (busy) return;
    setBusy(true);
    try {
      const next = file ? await squareImage(file) : "";
      onChange(field, next);
      try {
        await api.saveSettings({ [field]: next });
      } catch (error) {
        if (!ECHO_AUTH_ENABLED && (error as { status?: number }).status === 0) return;
        onChange(field, value);
        toast((error as Error).message || "头像没保存成功");
      }
    } catch (error) {
      toast((error as Error).message || "图片读取失败");
    } finally {
      setBusy(false);
    }
  }

  return <div className="text-center">
    <label className="relative block cursor-pointer focus-within:outline focus-within:outline-2">
      {value ? <img src={value} alt="" className="mx-auto h-20 w-20 rounded-full object-cover" /> : <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-sakura/30 text-[12px] text-mute">选图</div>}
      <span className="mt-2 block text-[13px]">{label}</span>
      <input type="file" accept="image/*" aria-label={label} disabled={busy} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" onChange={(event) => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = "";
        if (file) void change(file);
      }} />
    </label>
    {value && <button type="button" disabled={busy} className="mt-1 ios-text-button text-[12px] text-mute underline" onClick={() => void change()}>清除</button>}
  </div>;
}
