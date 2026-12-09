"use client";

import { useRef, useState } from "react";
import { cleanVoiceText } from "@/lib/voice-worldbook";
import { decodeText } from "@/lib/erbian/text";
import { mixCard, randomMix, rerollMix, styles, type MixRow, type MixStyle } from "@/lib/erbian/random";
import type { SavedMix } from "@/lib/erbian/db";
import { Actions, Group, Icon, TitleBar } from "./Controls";

export function ImportSource({ back, preview }: { back: () => void; preview: (text: string, title: string) => void }) {
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  return <>
    <TitleBar title="读我的" back={back} backLabel="听" />
    <div className="eb-content">
      <label className="eb-field">标题<input value={title} maxLength={120} onChange={event => setTitle(event.target.value)} placeholder="可以留空" /></label>
      <label className="eb-field">正文<textarea rows={11} value={cleanVoiceText(text)} onChange={event => setText(event.target.value)} placeholder="把想听的文字贴在这里" /></label>
      <input ref={file} hidden type="file" accept=".txt,text/plain" onChange={async event => {
        const selected = event.target.files?.[0];
        event.target.value = "";
        if (!selected) return;
        setError("");
        try {
          if (selected.size > 3 * 1024 * 1024) throw new Error("TXT 超过 3 MB，请分开导入");
          const content = decodeText(await selected.arrayBuffer());
          if (!content.trim()) throw new Error("这个文件里没有文字");
          setText(content); setTitle(selected.name.replace(/\.txt$/i, "").slice(0, 120));
        } catch (err) { setError((err as Error).message); }
      }} />
      {error && <p role="alert">{error}</p>}
    </div>
    <Actions>
      <button className="eb-primary" disabled={!text.trim()} onClick={() => preview(text, title)}>看看再读</button>
      <button className="eb-secondary" onClick={() => file.current?.click()}>导入 TXT</button>
    </Actions>
  </>;
}

export type WritingRequest = { tags: string; style: string; length: string };
export function WriteSource({ back, generate }: { back: () => void; generate: (request: WritingRequest) => void }) {
  const [detailed, setDetailed] = useState(false);
  const [idea, setIdea] = useState("");
  const [must, setMust] = useState("");
  const [avoid, setAvoid] = useState("");
  const [ending, setEnding] = useState("");
  const [length, setLength] = useState("五分钟");
  const [style, setStyle] = useState<MixStyle>("温馨童话");
  function run() {
    const tags = [idea.trim(), ...(detailed ? [must.trim() && `必须出现：${must.trim()}`,
      avoid.trim() && `不想出现：${avoid.trim()}`, ending.trim() && `结局偏好：${ending.trim()}`] : [])].filter(Boolean).join("\n");
    if (tags) generate({ tags, style, length: detailed ? length : "五分钟" });
  }
  return <>
    <TitleBar title="让祂写一篇" back={back} backLabel="听" />
    <div className="eb-content">
      <div className="eb-segmented">
        <button aria-pressed={!detailed} onClick={() => setDetailed(false)}>快速</button>
        <button aria-pressed={detailed} onClick={() => setDetailed(true)}>详细</button>
      </div>
      <label className="eb-field">想听什么<textarea rows={4} value={idea} onChange={event => setIdea(event.target.value)} placeholder="一句话就可以" /></label>
      {detailed && <>
        <label className="eb-field">必须出现<input value={must} onChange={event => setMust(event.target.value)} /></label>
        <label className="eb-field">不想出现<input value={avoid} onChange={event => setAvoid(event.target.value)} /></label>
        <label className="eb-field">结局偏好<input value={ending} onChange={event => setEnding(event.target.value)} /></label>
        <label className="eb-row">长度<select value={length} onChange={event => setLength(event.target.value)}>{["五分钟", "十分钟", "二十分钟"].map(item => <option key={item}>{item}</option>)}</select></label>
      </>}
      <label className="eb-row">风格<select value={style} onChange={event => setStyle(event.target.value as MixStyle)}>{styles.map(item => <option key={item}>{item}</option>)}</select></label>
    </div>
    <Actions><button className="eb-primary" disabled={!idea.trim() && !(detailed && (must.trim() || avoid.trim() || ending.trim()))} onClick={run}>生成故事</button></Actions>
  </>;
}

export function MixSource({ back, initial, save, generate, direct }: {
  back: () => void; initial?: SavedMix; save: (mix: SavedMix) => void;
  generate: (request: WritingRequest) => void; direct: (title: string, text: string) => void;
}) {
  const [style, setStyle] = useState<MixStyle>(initial?.style || "温馨童话");
  const [rows, setRows] = useState<MixRow[]>(() => initial?.rows || randomMix("温馨童话"));
  const [saved, setSaved] = useState(false);
  const [id] = useState(() => initial?.id || crypto.randomUUID());
  const card = mixCard(rows);
  return <>
    <TitleBar title="随机拼" back={back} backLabel="听" action={<button onClick={() => { setRows(rerollMix(style, rows)); setSaved(false); }}>全部换</button>} />
    <div className="eb-content eb-mix">
      <div className="eb-segmented" aria-label="故事风格">
        {styles.map(item => <button key={item} aria-pressed={style === item} onClick={() => {
          if (item !== style) { setStyle(item); setRows(randomMix(item)); setSaved(false); }
        }}>{item}</button>)}
      </div>
      <Group>
        {rows.map((row, index) => <div className="eb-row eb-mix-row" key={row.label}>
          <span>{row.label}</span>
          <span className="eb-value">{row.value}</span>
          <button className="eb-icon-button" title={row.locked ? "解锁" : "锁定"} aria-label={`${row.locked ? "解锁" : "锁定"}${row.label}`} aria-pressed={row.locked}
            onClick={() => { setRows(rows.map((item, i) => index === i ? { ...item, locked: !item.locked } : item)); setSaved(false); }}>
            <Icon name="lock" size={16} />
          </button>
          <button className="eb-icon-button" title="换一个" aria-label={`换一个${row.label}`} disabled={row.locked}
            onClick={() => { setRows(rerollMix(style, rows, index)); setSaved(false); }}><Icon name="retry" size={17} /></button>
        </div>)}
      </Group>
      <Group title="设定卡">
        <div className="eb-card-text">{card}</div>
        <button className="eb-row" disabled={saved} onClick={() => { save({ id, style, rows }); setSaved(true); }}>{saved ? "已存入素材库" : "存入素材库"}</button>
      </Group>
    </div>
    <Actions>
      <button className="eb-primary" onClick={() => generate({ tags: card, style, length: rows.find(row => row.label === "长度")?.value || "五分钟" })}>扩写成完整故事</button>
      <button className="eb-secondary" onClick={() => direct(rows[0]?.value || "设定卡", card)}>直接读设定卡</button>
    </Actions>
  </>;
}
