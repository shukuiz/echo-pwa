"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { Envelope, Paper, PaperSwatch, Stamp } from "@/components/mail/Stationery";
import { characterName, mailApi, mailChanged } from "@/lib/mail";
import {
  allEnvelopes, allPapers, allStamps, envelopeNames, kitOf, paperNames, setIds, stampNames, stationerySets,
  type Stationery, type StationerySet,
} from "@/lib/stationery";
import { MailError, MailNav, Segments } from "../parts";

const DRAFT = "echo-mail-draft-v1";
type Draft = { subject: string; body: string; ps: string; kit: Stationery; mode: "now" | "slow" };
const empty = (): Draft => ({ subject: "", body: "", ps: "", kit: kitOf("wenyi"), mode: "now" });

/** 当前套放前面，其余跟在后面，方便混搭 */
const ordered = (list: string[], set: StationerySet) =>
  [...list.filter(id => id.startsWith(set)), ...list.filter(id => !id.startsWith(set))];

function Picker<T extends string>({ title, items, value, onChange, render, name }: {
  title: string; items: T[]; value: T; onChange: (value: T) => void; render: (id: T) => React.ReactNode; name: (id: T) => string;
}) {
  return <section className="mail-picker">
    <h2 className="mail-section-title">{title} · {name(value)}</h2>
    <div className="mail-picker-row" role="radiogroup" aria-label={title}>
      {items.map(id => <button type="button" key={id} role="radio" aria-checked={value === id} aria-label={name(id)} onClick={() => onChange(id)}>
        {render(id)}<span>{name(id)}</span>
      </button>)}
    </div>
  </section>;
}

export default function WriteLetterPage() {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(empty);
  const [step, setStep] = useState<"write" | "dress">("write");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const loaded = useRef(false);
  const [him, setHim] = useState("他");

  useEffect(() => {
    try { const saved = JSON.parse(localStorage.getItem(DRAFT) || "null"); if (saved?.kit) setDraft({ ...empty(), ...saved }); } catch {}
    loaded.current = true;
    setHim(characterName());
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    try { localStorage.setItem(DRAFT, JSON.stringify(draft)); } catch {}
  }, [draft]);

  const set = (patch: Partial<Draft>) => setDraft(value => ({ ...value, ...patch }));
  const kit = draft.kit;
  const setKit = (patch: Partial<Stationery>) => set({ kit: { ...kit, ...patch } });

  async function send() {
    setError("");
    setSending(true);
    try {
      await mailApi.send({ subject: draft.subject, body: draft.body, ps: draft.ps, mode: draft.mode, stationery: kit });
      try { localStorage.removeItem(DRAFT); } catch {}
      mailChanged();
      setSent(true);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.setTimeout(() => router.replace("/mail?tab=history"), reduce ? 700 : 1500);
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  }

  const blank = !draft.body.trim();
  return <main className="mail-page mail-compose">
    <MailNav>
      {step === "write"
        ? <button className="mail-nav-text" disabled={blank} onClick={() => setStep("dress")}>下一步</button>
        : <button className="mail-nav-text" onClick={() => setStep("write")}>改信</button>}
    </MailNav>
    <h1 className="mail-title">{step === "write" ? "写信" : "装进信封"}</h1>
    <div className="mail-wrap">
      {step === "write" ? <>
        <Paper paper={kit.paper} className="mail-compose-paper">
          <input className="lp-field lp-field-title" aria-label="标题，可以空着" placeholder="标题（可以空着）" maxLength={40}
            value={draft.subject} onChange={e => set({ subject: e.target.value })} />
          <textarea className="lp-field lp-field-body lp-ruled" aria-label="信的正文" placeholder={"亲爱的：\n\n想跟你说……"} maxLength={10000}
            value={draft.body} onChange={e => set({ body: e.target.value })} />
          <input className="lp-field lp-field-ps" aria-label="附言，可以空着" placeholder="P.S.（可以空着）" maxLength={1000}
            value={draft.ps} onChange={e => set({ ps: e.target.value })} />
        </Paper>
        <p className="mail-hint">草稿会自动存在这台手机上。写好点「下一步」挑信纸、信封和邮票。</p>
        <button className="mail-primary" disabled={blank} onClick={() => setStep("dress")}>下一步 · 装信封</button>
      </> : <>
        <div className={`mail-compose-preview${sent ? " is-sent" : ""}`} aria-live="polite">
          <Envelope id={kit.envelope} stamp={kit.stamp} from="你" to={him} date="寄出" />
          {sent && <p className="mail-sent-note">{draft.mode === "now" ? "寄出去啦，马上送到 ✉️" : "寄出去啦，信在路上慢慢走 ✉️"}</p>}
        </div>
        <h2 className="mail-section-title">选一套</h2>
        <div className="mail-sets" role="radiogroup" aria-label="信纸风格">
          {setIds.map(id => <button type="button" key={id} role="radio" aria-checked={kit.set === id} onClick={() => set({ kit: kitOf(id) })}>
            <PaperSwatch paper={stationerySets[id].papers[0]} />
            <span><strong>{stationerySets[id].name}</strong><small>{stationerySets[id].hint}</small></span>
          </button>)}
        </div>
        <p className="mail-hint">选一套会把信纸、信封、邮票换成配套的；下面也可以单独换，混着搭。</p>
        <Picker title="信纸" items={ordered(allPapers, kit.set)} value={kit.paper} onChange={paper => setKit({ paper })}
          name={id => paperNames[id] || id} render={id => <PaperSwatch paper={id} />} />
        <Picker title="信封" items={ordered(allEnvelopes, kit.set)} value={kit.envelope} onChange={envelope => setKit({ envelope })}
          name={id => envelopeNames[id] || id} render={id => <span className="mail-picker-envelope"><Envelope id={id} stamp={kit.stamp} /></span>} />
        <Picker title="邮票" items={ordered(allStamps, kit.set)} value={kit.stamp} onChange={stamp => setKit({ stamp })}
          name={id => stampNames[id] || id} render={id => <Stamp id={id} size={44} />} />
        <h2 className="mail-section-title">怎么寄</h2>
        <Segments label="寄法" options={[["now", "立刻送到"], ["slow", "慢慢寄"]]} value={draft.mode} onChange={mode => set({ mode })} />
        <p className="mail-hint">{draft.mode === "now" ? `马上送到，${him}读完就提笔回你。` : `随机 1–4 小时后送到；夜里 0–8 点送不了，会等到早上 8 点。送到后${him}才会回信。`}</p>
        <MailError error={error} />
        <button className="mail-primary" disabled={sending || blank} onClick={() => void send()}>
          <GIcon n="send" s={18} /> {sending ? (sent ? "已寄出" : "正在寄…") : "寄出"}
        </button>
      </>}
    </div>
  </main>;
}
