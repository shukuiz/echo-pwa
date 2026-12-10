"use client";

import { useEffect, useRef, useState } from "react";
import { NativePage, NativeSegments, NativeSwitch } from "@/components/NativePage";
import { jsonFetch } from "@/lib/api";
import { cowatchAPI, CowatchLoading, useCowatchRead, type CowatchSettings } from "../shared";

const levels: { value: CowatchSettings["level"]; label: string }[] = [
  { value: "mute", label: "静音" }, { value: "quiet", label: "安静" },
  { value: "sometimes", label: "偶尔" }, { value: "chatty", label: "话痨" },
];
const switches = [
  { key: "microphone", label: "让祂听见我说话" },
  { key: "readJapanese", label: "朗读日语" },
  { key: "rememberPlot", label: "记住剧情" },
] as const;
const url = cowatchAPI + "/settings";

function Controls({ initial }: { initial: CowatchSettings }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  async function save(patch: Partial<CowatchSettings>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setSaving(true);
    try {
      const next = await jsonFetch<CowatchSettings>(url, {
        method: "PUT", body: JSON.stringify(patch), signal: controller.signal, redirect: "error",
      });
      if (!controller.signal.aborted) setValue(next);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "保存失败");
    } finally {
      request.current = undefined;
      if (!controller.signal.aborted) setSaving(false);
    }
  }
  return <>
    <section className="cowatch-section">
      <h2 className="ios-group-title">开口频率</h2>
      <NativeSegments label="开口频率" value={value.level} options={levels.map(level => ({ ...level, disabled: saving }))}
        onChange={level => { if (level !== value.level) void save({ level }); }} />
    </section>
    <div className="ios-group">
      {switches.map(({ key, label }) => <div className="ios-row" key={key}>
        <span className="ios-row-text">{label}</span>
        <NativeSwitch label={label} checked={value[key]} disabled={saving} onChange={enabled => void save({ [key]: enabled })} />
      </div>)}
    </div>
    {error && <p className="ios-caption cowatch-feedback" role="alert">{error}</p>}
  </>;
}

export default function CowatchSettingsPage() {
  const { data, error, retry } = useCowatchRead<CowatchSettings>(url);
  return <NativePage title="共看设置" className="cowatch-page" back="/cowatch" backLabel="记录">
    {data ? <Controls key={JSON.stringify(data)} initial={data} /> : <CowatchLoading error={error} retry={retry} />}
  </NativePage>;
}
