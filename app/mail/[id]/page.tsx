"use client";

import { useCharName } from "@/lib/store";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { LetterEnvelope, LetterPaper, partyNames } from "@/components/mail/LetterView";
import { formatMailDate, isHers, mailApi, mailChanged, type AnyLetter, type HerLetter, type Letter } from "@/lib/mail";
import { MailError, MailNav } from "../parts";

const clock = (at: number) => formatMailDate(at, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

function HerStatus({ letter }: { letter: HerLetter }) {
  const him = useCharName();
  if (!letter.delivered_at) return <p className="mail-letter-status">信在路上 · 预计 {clock(letter.deliver_at)} 送到{him}手里</p>;
  const arrived = `${clock(letter.delivered_at)} 已送到`;
  if (letter.reply_status === "done" && letter.reply_id) return <p className="mail-letter-status">{arrived} · <Link href={`/mail/${letter.reply_id}`}>读{him}的回信 →</Link></p>;
  if (letter.reply_status === "failed") return <p className="mail-letter-status">{arrived} · 回信没写成，稍后会再试</p>;
  return <p className="mail-letter-status" role="status">{arrived} · {him}正在给你写回信…</p>;
}

export default function ReadMailPage({ params }: { params: { id: string } }) {
  const him = useCharName();
  const id = params.id;
  const router = useRouter();
  const [loaded, setLetter] = useState<AnyLetter>();
  const letter = loaded?.id === id ? loaded : undefined;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const marked = useRef(false);

  useEffect(() => {
    let active = true;
    marked.current = false;
    setError("");
    void mailApi.get(id).then(result => { if (active) setLetter(result); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [id]);

  // 已读不阻塞显示，放到后台
  useEffect(() => {
    if (!letter || isHers(letter) || letter.read || marked.current) return;
    marked.current = true;
    void mailApi.patch(id, { read: true }).then(() => mailChanged()).catch(() => {});
  }, [id, letter]);

  // 她的信还在路上 / 在等回信：隔一会儿看一眼
  const waiting = letter && isHers(letter) && letter.reply_status !== "done" && letter.reply_status !== "failed";
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void mailApi.refresh(id).then(setLetter).catch(() => {});
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [id, waiting]);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  const shown = letter;
  const names = shown && partyNames(shown, him);
  const mine = letter && !isHers(letter) ? letter as Letter : undefined;
  const replyTo = (letter && !isHers(letter) && letter.reply_to);
  return <main className="mail-page mail-reader">
    <MailNav>{shown && <div className="mail-more">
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
    {shown ? <div className="mail-reader-body">
      <div className="mail-reader-envelope"><LetterEnvelope letter={shown} /></div>
      <p className="mail-letter-route">{names?.from} 写给 {names?.to}
        {replyTo && <> · <Link href={`/mail/${replyTo}`}>回你的信 →</Link></>}</p>
      <div className="mail-reader-paper">
        <LetterPaper letter={letter}>
          <div className="mail-unfolding" role="status"><span />正在拆信…</div>
        </LetterPaper>
      </div>
      {letter && isHers(letter) && <HerStatus letter={letter} />}
      {mine?.send_status === "failed" && !error && mine.error && <p className="mail-delivery-note">{mine.error}</p>}
    </div> : !error && <div className="mail-unfolding mail-unfolding-page" role="status"><span />正在拆信…</div>}
    {letter && <footer className="mail-reading-actions">
      <button disabled={busy} aria-pressed={letter.starred} onClick={() => void perform(async () => setLetter(await mailApi.patch(id, { starred: !letter.starred }) as AnyLetter))}>
        <GIcon n="star" s={23} />{letter.starred ? "已收藏" : "收藏"}
      </button>
      <Link href={`/chat?letter=${encodeURIComponent(id)}`}><GIcon n="chat" s={23} />在聊天里提起</Link>
      {mine ? (mine.send_status === "failed" ?
        <button disabled={busy} onClick={() => void perform(async () => {
          const result = await mailApi.resend(id);
          setLetter(result);
          setError(result.error);
        })}><GIcon n="mail" s={23} />{busy ? "正在处理…" : "未送达 · 点重发"}</button> :
        <div><GIcon n="mail" s={23} />{mine.send_status === "sent" && mine.sent_at ?
          `已寄出 ${formatMailDate(mine.sent_at, { hour: "numeric", minute: "2-digit", hour12: false })}` : "仅存邮局"}</div>) :
        <Link href="/mail/write"><GIcon n="pen" s={23} />再写一封</Link>}
    </footer>}
  </main>;
}
