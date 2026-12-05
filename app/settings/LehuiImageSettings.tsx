"use client";

import { useEffect, useState, type FormEvent } from "react";
import { lehuiApi, type ImageSettings } from "@/lib/lehui";

const fields = [
  { key: "baseUrl", label: "Base URL", placeholder: "https://api.siliconflow.cn/v1" },
  { key: "model", label: "模型", placeholder: "Kwai-Kolors/Kolors" },
  { key: "size", label: "图片尺寸", placeholder: "1024x1024" },
] as const;
const inputClass = "w-full rounded-xl bg-fog px-3 py-2 text-[16px] text-ink";

export default function LehuiImageSettings() {
  const [settings, setSettings] = useState<ImageSettings>();
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    lehuiApi.settings().then(result => { if (live) setSettings(result); }, cause => {
      if (live) setMessage(cause instanceof Error ? cause.message : "读取生图设置失败");
    });
    return () => { live = false; };
  }, []);

  async function save(clearKey = false, restoreRules = false) {
    if (!settings || saving) return;
    setSaving(true);
    setMessage("");
    try {
      const { baseUrl, model, size, channel, style } = settings;
      const rules = restoreRules ? settings.styles.find(preset => preset.id === style)?.rules || "" : settings.rules;
      setSettings(await lehuiApi.saveSettings({ baseUrl, model, size, channel, style, rules,
        apiKey: channel === "compatible" ? key.trim() || undefined : undefined, clearKey }));
      setKey("");
      setMessage(clearKey ? "已清除生图 Key" : restoreRules ? "已恢复并保存默认写词规则" : "乐会生图设置已保存");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return <form className="space-y-3" onSubmit={submit}>
    {settings && <>
      <label className="block space-y-1 text-[13px] text-mute">
        <span className="block">生图通道</span>
        <select className={inputClass} value={settings.channel}
          onChange={event => setSettings({ ...settings, channel: event.target.value === "compatible" ? "compatible" : "codex" })}>
          <option value="codex">本机 Codex（默认）</option>
          <option value="compatible">OpenAI 兼容接口</option>
        </select>
      </label>
      {settings.channel === "compatible" && <>
        {fields.map(field => <label key={field.key} className="block space-y-1 text-[13px] text-mute">
          <span className="block">{field.label}</span>
          <input className={inputClass} value={settings[field.key]} placeholder={field.placeholder} autoCapitalize="none"
            spellCheck={false} onChange={event => setSettings({ ...settings, [field.key]: event.target.value })} required />
        </label>)}
        <label className="block space-y-1 text-[13px] text-mute">
          <span className="block">API Key</span>
          <input className={inputClass} type="password" autoComplete="off" value={key}
            placeholder={settings.hasKey ? "已保存，留空可沿用" : "填入生图服务的 API Key"}
            onChange={event => setKey(event.target.value)} />
        </label>
      </>}
      <label className="block space-y-1 text-[13px] text-mute">
        <span className="block">风格预设</span>
        <select className={inputClass} value={settings.style} onChange={event => {
          const preset = settings.styles.find(item => item.id === event.target.value);
          if (preset) setSettings({ ...settings, style: preset.id, rules: preset.rules });
        }}>
          {settings.styles.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-[13px] text-mute">
        <span className="block">写词规则</span>
        <textarea className={inputClass} rows={14} value={settings.rules} maxLength={5000}
          onChange={event => setSettings({ ...settings, rules: event.target.value })} />
        <span className="block">请让聊天模型输出八行。可用 {"{歌名}"}、{"{歌手}"}、{"{世界名}"}、{"{场景描述}"}、{"{聊天记录}"}。</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="press rounded-xl bg-ink px-4 py-2 text-sm text-white" disabled={saving} type="submit">{saving ? "保存中…" : "保存生图设置"}</button>
        <button className="press rounded-xl bg-fog px-4 py-2 text-sm" disabled={saving} type="button" onClick={() => void save(false, true)}>恢复默认写词规则</button>
        {settings.channel === "compatible" && settings.hasKey && <button className="press rounded-xl bg-fog px-4 py-2 text-sm" disabled={saving} type="button" onClick={() => void save(true)}>清除 Key</button>}
      </div>
    </>}
    {message && <p className="text-[13px] text-mute" role="status">{message}</p>}
  </form>;
}
