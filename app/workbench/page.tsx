"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { NativePage } from "@/components/NativePage";
import { useSettingsReturn } from "@/components/Chrome";
import SkillImport from "@/components/chat/SkillImport";
import { peekRead } from "@/lib/read-cache";
import { api, type EchoSkill } from "@/lib/api";
import { exportSkill } from "@/lib/skill-import";
import { downloadFile } from "@/lib/stickers";

export default function Workbench() {
  const returnTo = useSettingsReturn();
  const [skills, setSkills] = useState<EchoSkill[]>(() => peekRead<{ skills: EchoSkill[] }>("/api/skills")?.skills.filter(s => !s.builtin) ?? []);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<EchoSkill>();
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.getSkills().then(({ skills }) => setSkills(skills.filter((s) => !s.builtin))).catch((e) => setError(e.message)); }, []);
  async function edit() {
    if (!editing || !editing.name.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const { skills } = await api.saveSkill(editing);
      setSkills(skills.filter((s) => !s.builtin)); setEditing(undefined);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    setBusy(true); setError("");
    try { await api.deleteSkill(id); setSkills((list) => list.filter((s) => s.id !== id)); setDeleting(""); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <NativePage title="我的技能" className="ep-settings" {...returnTo}>
    <section className="ep-page-card ep-surface ep-form">
      {importing ? <SkillImport onBack={() => setImporting(false)} onDone={(next) => { setSkills(next); setImporting(false); }} /> : <>
        <button className="ep-item" type="button" onClick={() => setImporting(true)}>＋ 导入技能</button>
        {skills.map((skill) => <div key={skill.id} className="ep-item">
          <strong>{skill.name}</strong>
          <small>{skill.desc}</small>
          {editing?.id === skill.id ? <form className="ep-field-row" onSubmit={(e) => { e.preventDefault(); void edit(); }}>
            <input className="ep-field" aria-label="技能名称" value={editing.name} maxLength={80} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <button type="submit" disabled={busy || !editing.name.trim()}>保存</button><button type="button" onClick={() => setEditing(undefined)}>取消</button>
          </form> : deleting === skill.id ? <div className="ep-field-row"><span>删除这项技能？</span><button type="button" disabled={busy} onClick={() => void remove(skill.id)}>删除</button><button type="button" onClick={() => setDeleting("")}>取消</button></div>
            : <div className="ep-menu-actions">
              <Link href={`/chat?skill=${encodeURIComponent(skill.id)}`}>使用</Link>
              <button type="button" onClick={() => setEditing(skill)}>改名</button>
              <button type="button" onClick={() => downloadFile(exportSkill(skill), `${skill.name.replace(/[\\/:*?"<>|]/g, "_")}-SKILL.md`)}>导出</button>
              <button type="button" onClick={() => setDeleting(skill.id)}>删除</button>
            </div>}
        </div>)}
        {error && <p role="alert">{error}</p>}
      </>}
    </section>
  </NativePage>;
}
