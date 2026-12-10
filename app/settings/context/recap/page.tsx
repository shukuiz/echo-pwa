"use client";

import { useState } from "react";
import { PageShell } from "@/components/Chrome";
import { rebuildRecap, saveRecap, type RecapEdit, type RecapSections } from "@/lib/recap";
import RecapLoadState from "../RecapLoadState";
import { useRecap } from "../useRecap";
import "../recap.css";

const SECTIONS: { key: keyof RecapSections; title: string }[] = [
  { key: "events", title: "正在发生的事" },
  { key: "state", title: "她最近的状态" },
  { key: "promises", title: "约好的事 · 没说完的话" },
  { key: "quotes", title: "关键原句" },
];

const updateTime = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export default function RecapPage() {
  const { recap, busy, loadError, writeError, reload, update } = useRecap();
  const [draft, setDraft] = useState<RecapEdit | null>(null);
  const latestFailure = recap?.failures.at(-1);
  const hasNotes = !!recap?.text;

  async function editOrSave() {
    if (!recap) return;
    if (!draft) {
      setDraft({ windowId: recap.windowId, version: recap.version, sections: { ...recap.sections } });
      return;
    }
    if (await update(() => saveRecap(draft))) setDraft(null);
  }

  return <PageShell title="小本本" back="/settings/context" backLabel="返回" compactTitle
    right={(hasNotes || draft) && <button type="button" className="recap-header-action"
      disabled={busy || recap?.pending} onClick={() => void editOrSave()}>{draft ? (busy ? "保存中…" : "完成") : "编辑"}</button>}>
    {!recap ? <RecapLoadState error={loadError} onRetry={reload} /> : <div className="recap-notebook">
      {(loadError || writeError || latestFailure) && <p className="recap-notice" role="alert">
        {writeError || loadError || `上次失败：${latestFailure?.error}`}
      </p>}
      {hasNotes || draft ? <>
        {recap.updatedAt !== null && <p className="recap-meta">更新于 {updateTime.format(recap.updatedAt)} · 记到第 {recap.coveredCount} 条</p>}
        {SECTIONS.map(({ key, title }) => <section key={key} className="ios-card recap-note">
          {draft ? <label className="recap-note-field">
            <span className="ios-caption">{title}</span>
            <textarea className="ios-field" rows={3} value={draft.sections[key]} disabled={busy}
              onChange={(event) => {
                const value = event.target.value;
                setDraft((current) => current && { ...current, sections: { ...current.sections, [key]: value } });
              }} />
          </label> : <>
            <h2 className="ios-caption">{title}</h2>
            <p className="recap-note-copy">{recap.sections[key] || "—"}</p>
          </>}
        </section>)}
      </> : <p className="recap-meta">聊到 60 条以后会开始记</p>}
      {draft ? <button type="button" className="recap-notebook-action" disabled={busy}
        onClick={() => { setDraft(null); reload(); }}>取消编辑</button> :
        <button type="button" className="recap-notebook-action" disabled={busy || recap.pending || !recap.settings.enabled || recap.messageCount <= 30}
          onClick={() => void update(() => rebuildRecap(recap.windowId, "rebuild"))}>
          {busy || recap.pending ? "整理中…" : "现在重新整理"}
        </button>}
    </div>}
  </PageShell>;
}
