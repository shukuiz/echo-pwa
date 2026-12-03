"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { formatMailDate, mailPaperDate, letterParagraphs, mailApi, mailChanged, type Letter } from "@/lib/mail";
import { MailError, MailNav } from "../parts";

export default function ReadMailPage({ params }: { params: { id: string } }) {
  const id = params.id;
  const router = useRouter();
  const [letter, setLetter] = useState<Letter>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    let active = true;
    void mailApi.get(id).then(async result => {
      if (!active) return;
      setLetter(result);
      if (!result.read) await mailApi.patch(id, { read: true });
      if (!result.read) mailChanged();
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [id]);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return <main className="mail-page mail-paper">
    <MailNav>{letter && <div className="mail-more">
      <button className="mail-icon-button" aria-label="信件操作" aria-expanded={menu} onClick={() => setMenu(!menu)}><GIcon n="more" s={22} /></button>
      {menu && <div className="mail-menu">
        <button disabled={busy} onClick={() => { if (window.confirm("删除这封信？")) void perform(async () => {
          await mailApi.remove(id);
          mailChanged();
          router.replace("/mail");
        }); }}>删除这封信</button>
      </div>}
    </div>}</MailNav>
    <MailError error={error} />
    {letter && <>
      <article className="mail-reading">
        <header>
          <p className="mail-letter-head">{[
            mailPaperDate(letter.created_at),
            letter.meta.weekday, letter.meta.timeOfDay, letter.meta.weather,
          ].filter(Boolean).join(" · ")}</p>
          <h1>{letter.subject}</h1>
          <div className="mail-rule" />
        </header>
        <div className="mail-prose">{letterParagraphs(letter).map((part, index) => <p key={index}>{part}</p>)}</div>
        <p className="mail-signature">{letter.signature}</p>
        {letter.ps && <p className="mail-ps"><span>P.S.</span> {letter.ps}</p>}
      </article>
      {letter.send_status === "failed" && !error && letter.error && <p className="mail-delivery-note">{letter.error}</p>}
      <footer className="mail-reading-actions">
        <button disabled={busy} aria-pressed={letter.starred} onClick={() => void perform(async () => setLetter(await mailApi.patch(id, { starred: !letter.starred })))}>
          <GIcon n="star" s={23} />{letter.starred ? "已收藏" : "收藏"}
        </button>
        <Link href={`/chat?letter=${encodeURIComponent(id)}`}><GIcon n="chat" s={23} />在聊天里提起</Link>
        {letter.send_status === "failed" ?
          <button disabled={busy} onClick={() => void perform(async () => {
            const result = await mailApi.resend(id);
            setLetter(result);
            setError(result.error);
          })}><GIcon n="mail" s={23} />{busy ? "正在处理…" : "未送达 · 点重发"}</button> :
          <div><GIcon n="mail" s={23} />{letter.send_status === "sent" && letter.sent_at ?
            `已寄出 ${formatMailDate(letter.sent_at, { hour: "numeric", minute: "2-digit", hour12: false })}` : "仅存邮局"}</div>}
      </footer>
    </>}
  </main>;
}
