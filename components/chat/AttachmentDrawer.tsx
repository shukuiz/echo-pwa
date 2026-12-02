"use client";

import { useEffect, useState } from "react";
import type { EchoSkill } from "@/lib/api";
import { ExpressionIcon } from "./ExpressionIcons";
import SkillImport from "./SkillImport";

const key = "echo-my-skills-open";

export default function AttachmentDrawer({ photo, camera, file, skills, onSkills, select }: {
  photo: () => void; camera: () => void; file: () => void; skills: EchoSkill[]; onSkills: (skills: EchoSkill[]) => void; select: (skill: EchoSkill) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [importing, setImporting] = useState(false);
  useEffect(() => { try { setExpanded(localStorage.getItem(key) === "1"); } catch {} }, []);
  const available = skills.filter((s) => !s.builtin && s.enabled !== false);
  if (importing) return <SkillImport onBack={() => setImporting(false)} onDone={(next) => {
    onSkills(next); setImporting(false); setExpanded(true);
    try { localStorage.setItem(key, "1"); } catch {}
  }} />;
  return <>
    <div className="ep-actions">
      {([["image", "照片", photo], ["camera", "拍照", camera], ["file", "文件", file]] as const).map(([icon, title, action]) =>
        <button type="button" key={title} onClick={action}><ExpressionIcon name={icon} />{title}</button>)}
    </div>
    <div className="ep-scroll ep-form">
      {available.length > 0 && <button type="button" className="ep-summary" aria-expanded={expanded} onClick={() => {
        setExpanded(!expanded);
        try { localStorage.setItem(key, expanded ? "0" : "1"); } catch {}
      }}><strong>我的技能</strong><span>{available.length} 项</span><ExpressionIcon name="chevron" size={17} /></button>}
      {expanded && available.map((skill) => <button type="button" className="ep-item" key={skill.id} onClick={() => select(skill)}><strong>{skill.name}</strong><small>{skill.desc}</small></button>)}
      {(expanded || !available.length) && <button type="button" className="ep-item ep-icon-text" onClick={() => setImporting(true)}><ExpressionIcon name="plus" size={18} />导入技能</button>}
    </div>
  </>;
}
