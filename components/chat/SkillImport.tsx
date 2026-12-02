"use client";

import { useRef, useState } from "react";
import { api, type EchoSkill } from "@/lib/api";
import { githubSkill, skillFiles, parseSkill } from "@/lib/skill-import";

export default function SkillImport({ onDone, onBack }: { onDone: (skills: EchoSkill[]) => void; onBack: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [draft, setDraft] = useState<ReturnType<typeof parseSkill>[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load(read: () => Promise<typeof draft>) {
    setBusy(true); setError("");
    try { setDraft(await read()); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function store() {
    setBusy(true); setError("");
    let remaining = draft;
    let skills: EchoSkill[] = [];
    try {
      while (remaining.length) {
        ({ skills } = await api.saveSkill(remaining[0]));
        remaining = remaining.slice(1);
      }
      onDone(skills.filter((s) => !s.builtin));
    } catch (e) { setDraft(remaining); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="ep-heading"><button type="button" onClick={onBack}>返回</button><strong>导入技能</strong><span /></div>
    <div className="ep-scroll ep-form">
      <input ref={input} hidden type="file" accept=".md,.zip" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void load(() => skillFiles(file));
      }} />
      <button className="ep-item" type="button" disabled={busy} onClick={() => input.current?.click()}>选 SKILL.md 或 ZIP</button>
      <form className="ep-field-row" onSubmit={(e) => { e.preventDefault(); void load(() => githubSkill(link)); }}>
        <input className="ep-field" type="url" aria-label="GitHub 技能链接" placeholder="GitHub 链接" value={link} onChange={(e) => setLink(e.target.value)} />
        <button type="submit" disabled={busy || !link.trim()}>读取</button>
      </form>
      {draft.map((s, i) => <div key={i} className="ep-item"><strong>{s.name}</strong><small>{s.desc}</small></div>)}
      {draft.length > 0 && <button className="ep-primary" type="button" disabled={busy} onClick={() => void store()}>导入 {draft.length} 项技能</button>}
      {busy && <p role="status">处理中…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </>;
}
