"use client";

import { useCharName } from "@/lib/store";
import { useEffect, useState, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";
import { mailApi, type MailSettings } from "@/lib/mail";
import { MailError, MailNav, MailSheet, Toggle } from "../parts";

type Editor = "email" | "senderName" | "resendKey" | "absentHours" | "weekday" | "anniversaries" |
  "dailyMax" | "weeklyMax" | "quiet" | "modelPresetId" | "prompt";
const labels: Record<Editor, string> = {
  email: "收件邮箱", senderName: "发件人名称", resendKey: "Resend API Key", absentHours: "你太久没来时",
  weekday: "星期几", anniversaries: "纪念日", dailyMax: "每天最多", weeklyMax: "每周最多", quiet: "免打扰",
  modelPresetId: "模型", prompt: "提示词",
};
const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function Group({ label, children }: { label: string; children: ReactNode }) {
  return <section><h2 className="mail-section-title">{label}</h2><div className="mail-group">{children}</div></section>;
}

function SettingsEditor({ field, settings, onClose, onSave, busy, error }: {
  field: Editor; settings: MailSettings; onClose: () => void;
  onSave: (patch: Partial<MailSettings>) => void; busy: boolean; error: string;
}) {
  const him = useCharName();
  const [anniversaries, setAnniversaries] = useState(settings.anniversaries.map((row, id) => ({ ...row, id })));
  const [prompt, setPrompt] = useState(settings.prompt || settings.defaultPrompt);
  const textField = field === "email" || field === "senderName" || field === "resendKey";
  const numberField = field === "absentHours" || field === "dailyMax" || field === "weeklyMax";
  function submit(data: FormData) {
    const value = String(data.get("value") ?? "");
    if (field === "anniversaries") {
      const rows = anniversaries.map(({ name, date, repeat }) => ({ name, date, repeat }));
      return onSave({ anniversaries: rows });
    }
    if (field === "quiet") return onSave({ quietStart: String(data.get("start")), quietEnd: String(data.get("end")) });
    if (field === "prompt") return onSave({ prompt: prompt === settings.defaultPrompt ? "" : prompt });
    if (numberField || field === "weekday") return onSave({ [field]: Number(value) });
    if (field === "resendKey" && !value && !data.has("clear")) return onClose();
    onSave({ [field]: value });
  }

  return <MailSheet title={labels[field]} onClose={onClose}>
    <form className="mail-editor" onSubmit={e => { e.preventDefault(); submit(new FormData(e.currentTarget)); }}>
      {textField && <>
        <input aria-label={labels[field]} name="value" type={field === "email" ? "email" : field === "resendKey" ? "password" : "text"} autoComplete="off"
          defaultValue={field === "resendKey" ? "" : settings[field]}
          placeholder={field === "resendKey" ? settings.resendKey || "re_…" : field === "senderName" ? him : undefined} />
        {field === "resendKey" && <label className="mail-hint"><input type="checkbox" name="clear" /> 清空已保存的 Key</label>}
      </>}
      {numberField && <label className="mail-editor-line">
        <input name="value" type="number" aria-label={labels[field]} defaultValue={settings[field]} required min={1}
          max={field === "absentHours" ? 8760 : field === "dailyMax" ? 24 : 100} />
        {field === "absentHours" ? "小时" : "封"}
      </label>}
      {field === "weekday" && <select name="value" aria-label="星期几" defaultValue={settings.weekday}>
        {weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}
      </select>}
      {field === "modelPresetId" && <select name="value" aria-label="写信模型" defaultValue={settings.modelPresetId}>
        <option value="">跟随聊天模型</option>
        {settings.modelPresetId && !settings.modelPresets.some(model => model.id === settings.modelPresetId) && <option value={settings.modelPresetId}>原预设已删除</option>}
        {settings.modelPresets.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select>}
      {field === "quiet" && <>
        <label className="mail-editor-line">开始<input type="time" name="start" defaultValue={settings.quietStart} required /></label>
        <label className="mail-editor-line">结束<input type="time" name="end" defaultValue={settings.quietEnd} required /></label>
        <p className="mail-hint">开始和结束相同则关闭免打扰</p>
      </>}
      {field === "anniversaries" && <>
        {anniversaries.map(row => <div key={row.id} className="mail-anniversary">
          <input aria-label="纪念日名称" placeholder="名称" maxLength={80} required value={row.name}
            onChange={e => setAnniversaries(items => items.map(item => item.id === row.id ? { ...item, name: e.target.value } : item))} />
          <input aria-label="纪念日月日" placeholder="MM-DD" pattern="[0-9]{2}-[0-9]{2}" value={row.date} required
            onChange={e => setAnniversaries(items => items.map(item => item.id === row.id ? { ...item, date: e.target.value } : item))} />
          <div className="mail-editor-line">每年重复
            <Toggle label="每年重复" checked={row.repeat} onChange={repeat => setAnniversaries(items => items.map(item => item.id === row.id ? { ...item, repeat } : item))} />
            <button type="button" onClick={() => setAnniversaries(items => items.filter(item => item.id !== row.id))}>删除</button>
          </div>
        </div>)}
        <button type="button" className="mail-text-button" disabled={anniversaries.length >= 50} onClick={() =>
          setAnniversaries(items => [...items, { id: (items.at(-1)?.id ?? 0) + 1, name: "", date: "", repeat: true }])}>添加纪念日</button>
      </>}
      {field === "prompt" && <>
        <textarea className="mail-prompt" aria-label="写信提示词" maxLength={40000} value={prompt} onChange={e => setPrompt(e.target.value)} />
        <button className="mail-text-button" type="button" onClick={() => setPrompt(settings.defaultPrompt)}>恢复默认</button>
      </>}
      <MailError error={error} />
      <button className="mail-primary" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
    </form>
  </MailSheet>;
}

export default function MailSettingsPage() {
  const him = useCharName();
  const [settings, setSettings] = useState<MailSettings>();
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void mailApi.settings().then(setSettings).catch(err => setError(err.message)); }, []);

  function open(field: Editor) {
    setError("");
    setStatus("");
    setEditor(field);
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try { await action(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  function save(patch: Partial<MailSettings>) {
    void perform(async () => {
      setSettings(await mailApi.save(patch));
      setEditor(undefined);
    });
  }

  function row(field: Editor, value: string) {
    return <button className="mail-setting-row" disabled={busy} onClick={() => open(field)}>
      {labels[field]}<span className="mail-setting-value"><span>{value}</span><GIcon n="right" s={13} /></span>
    </button>;
  }

  return <main className="mail-page mail-settings">
    <MailNav />
    <h1 className="mail-title">邮局设置</h1>
    <div className="mail-wrap">
      {!editor && <MailError error={error} />}
      {settings && <>
        <Group label="收信">
          {row("email", settings.email || "未设置")}
          {row("senderName", settings.senderName || him)}
          {row("resendKey", settings.resendKey || "未设置")}
          <button className="mail-setting-row mail-test" disabled={busy} onClick={() => void perform(async () => {
            await mailApi.test();
            setStatus("测试信已寄出");
          })}>发一封测试信</button>
        </Group>
        {status && <p className="mail-hint" role="status">{status}</p>}
        <Group label={`${him}什么时候写`}>
          <div className="mail-setting-row">允许{him}自己想写<Toggle label={`允许${him}自己想写`} checked={settings.allowSelf} onChange={allowSelf => { if (!busy) save({ allowSelf }); }} /></div>
          {row("absentHours", `${settings.absentHours} 小时`)}
          <div className="mail-setting-row">每周一封<Toggle label="每周一封" checked={settings.weekly} onChange={weekly => { if (!busy) save({ weekly }); }} /></div>
          {settings.weekly && row("weekday", weekdays[settings.weekday])}
          {row("anniversaries", `${settings.anniversaries.length} 个`)}
        </Group>
        <Group label="限制">
          {row("dailyMax", `${settings.dailyMax} 封`)}
          {row("weeklyMax", `${settings.weeklyMax} 封`)}
          {row("quiet", settings.quietStart === settings.quietEnd ? "关闭" : [settings.quietStart, settings.quietEnd].map(time => time.replace(/^0/, "")).join("–"))}
        </Group>
        <Group label="写信">
          {row("modelPresetId", settings.modelPresets.find(model => model.id === settings.modelPresetId)?.name || (settings.modelPresetId ? "原预设已删除" : "跟随聊天模型"))}
          {row("prompt", settings.prompt ? "自定义" : "默认")}
        </Group>
      </>}
    </div>
    {settings && editor && <SettingsEditor key={editor} field={editor} settings={settings} onSave={save} busy={busy}
      onClose={() => { setEditor(undefined); setError(""); }} error={error} />}
  </main>;
}
