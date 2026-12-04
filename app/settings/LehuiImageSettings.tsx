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

  async function save(clearKey = false) {
    if (!settings || saving) return;
    setSaving(true);
    setMessage("");
    try {
      const { baseUrl, model, size, prompt } = settings;
      setSettings(await lehuiApi.saveSettings({ baseUrl, model, size, prompt, apiKey: key.trim() || undefined, clearKey }));
      setKey("");
      setMessage(clearKey ? "已清除生图 Key" : "乐会生图设置已保存");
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
      <label className="block space-y-1 text-[13px] text-mute">
        <span className="block">生图提示词模板</span>
        <textarea className={inputClass} rows={5} value={settings.prompt} maxLength={5000}
          onChange={event => setSettings({ ...settings, prompt: event.target.value })} />
        <span className="block">可用 {"{世界名}"}、{"{场景描述}"}、{"{歌曲名}"} 作为占位符。</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="press rounded-xl bg-ink px-4 py-2 text-sm text-white" disabled={saving} type="submit">{saving ? "保存中…" : "保存生图设置"}</button>
        {settings.hasKey && <button className="press rounded-xl bg-fog px-4 py-2 text-sm" disabled={saving} type="button" onClick={() => void save(true)}>清除 Key</button>}
      </div>
    </>}
    {message && <p className="text-[13px] text-mute" role="status">{message}</p>}
  </form>;
}
