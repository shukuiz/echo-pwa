"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { formatMailDate, mailPaperDate, letterPreview, mailApi, mailChanged, mailReasons, type Letter, type MailLength, type MailQuota, type PendingLetter } from "@/lib/mail";
import { MailError, MailNav, MailSheet, QuotaLine, Segments, Toggle } from "./parts";

function MailRow({ letter, open, onOpen, onStar, onRemove }: {
  letter: Letter; open: boolean; onOpen: (open: boolean) => void; onStar: () => void; onRemove: () => void;
}) {
  const start = useRef<{ x: number; y: number }>();
  const suppress = useRef(false);
  return <div className="mail-swipe" data-open={open}>
    {open && <div className="mail-swipe-actions">
      <button onClick={onStar}>{letter.starred ? "取消收藏" : "收藏"}</button>
      <button onClick={onRemove}>删除</button>
    </div>}
    <Link href={`/mail/${letter.id}`} className="mail-letter-row" data-unread={!letter.read} onTouchStart={e => {
      const touch = e.touches[0];
      start.current = { x: touch.clientX, y: touch.clientY };
      suppress.current = false;
    }} onTouchEnd={e => {
      if (!start.current) return;
      const dx = e.changedTouches[0].clientX - start.current.x;
      const dy = e.changedTouches[0].clientY - start.current.y;
      if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) { suppress.current = true; onOpen(dx < 0); }
      start.current = undefined;
    }} onClick={e => {
      if (suppress.current || open) { e.preventDefault(); if (!suppress.current) onOpen(false); }
      suppress.current = false;
    }} onKeyDown={e => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); onOpen(e.key === "ArrowLeft"); }
    }}>
      <span className="mail-unread" aria-label={letter.read ? undefined : "未读"} />
      <div className="mail-row-main">
        <div className="mail-row-title"><h2>{letter.subject}</h2><time>{formatMailDate(letter.created_at, { month: "numeric", day: "numeric" })}</time></div>
        <p>{letterPreview(letter)}</p>
        <span className="mail-tag">{mailReasons[letter.reason]}</span>
        {letter.send_status === "failed" && <span className="mail-tag mail-failed">未送达 · 点开重发</span>}
        {letter.starred && <GIcon n="star" s={13} className="mail-star" />}
      </div>
    </Link>
  </div>;
}

export default function InboxPage() {
  const [letters, setLetters] = useState<Letter[]>();
  const [pending, setPending] = useState<PendingLetter[]>([]);
  const [quota, setQuota] = useState<MailQuota>();
  const [tab, setTab] = useState<"inbox" | "pending">("inbox");
  const [sheet, setSheet] = useState(false);
  const [swipe, setSwipe] = useState<string>();
  const [form, setForm] = useState({ letter_request: "", length: "normal" as MailLength, sendEmail: true });
  const [working, setWorking] = useState<PendingLetter["reason"]>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const refreshId = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    try {
      const [list, queue, capacity] = await Promise.all([mailApi.list(), mailApi.pending(), mailApi.quota()]);
      if (id !== refreshId.current) return;
      setLetters(list.letters);
      setPending(queue);
      setQuota(capacity);
    } catch (err) { if (id === refreshId.current) setError((err as Error).message); }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    const revision = refreshId;
    return () => { window.clearInterval(timer); revision.current++; };
  }, [refresh]);

  async function create(job?: PendingLetter) {
    setError("");
    setMessage("");
    setSheet(false);
    setWorking(job?.reason || "request");
    try {
      const result = await mailApi.request(job ? { pendingId: job.id } : form);
      if (result.pending) {
        setTab("pending");
        setMessage("已放进待寄。");
      } else {
        setTab("inbox");
        mailChanged();
      }
      if (!job) setForm({ letter_request: "", length: "normal", sendEmail: form.sendEmail });
    } catch (err) {
      setError((err as Error).message);
      if (!job) setSheet(true);
    } finally {
      setWorking(undefined);
      void refresh();
    }
  }

  async function change(action: () => Promise<unknown>) {
    setError("");
    try {
      await action();
      setSwipe(undefined);
      mailChanged();
      await refresh();
    } catch (err) { setError((err as Error).message); }
  }

  const months = new Map<string, Letter[]>();
  for (const letter of letters || []) {
    const key = formatMailDate(letter.created_at, { year: "numeric", month: "numeric" });
    const month = months.get(key) ?? [];
    months.set(key, [...month, letter]);
  }
  const writing = working || pending.find(row => row.writing)?.reason;
  const displayYear = (at: number) => formatMailDate(at, { year: "numeric" });
  return <main className="mail-page">
    <MailNav inbox>
      <button className="mail-icon-button" aria-label="请它写" onClick={() => { setError(""); setSheet(true); }}><GIcon n="pen" s={22} /></button>
      <Link className="mail-icon-button" aria-label="邮局设置" href="/mail/settings"><GIcon n="gear" s={23} /></Link>
    </MailNav>
    <h1 className="mail-title">邮局</h1>
    <div className="mail-wrap">
      <Segments label="邮局分栏" options={[["inbox", "信箱"], ["pending", pending.length ? `待寄 · ${pending.length}` : "待寄"]]} value={tab} onChange={setTab} />
      {writing && <div className="mail-writing" role="status"><GIcon n="pen" s={18} />它在写一封信…<span>{mailReasons[writing]}</span></div>}
      {!sheet && <MailError error={error} />}
      {tab === "inbox" ? <>
        {letters?.length === 0 && <p className="mail-empty">还没有信，它在想写什么</p>}
        {[...months].map(([month, rows]) => <section key={month}>
          <h2 className="mail-section-title">{displayYear(rows[0].created_at) !== displayYear(Date.now()) ? displayYear(rows[0].created_at) : ""}{mailPaperDate(rows[0].created_at, false)}</h2>
          <div className="mail-group">
            {rows.map(letter => <MailRow key={letter.id} letter={letter} open={swipe === letter.id} onOpen={open => setSwipe(open ? letter.id : undefined)}
              onStar={() => void change(() => mailApi.patch(letter.id, { starred: !letter.starred }))}
              onRemove={() => { if (window.confirm("删除这封信？")) void change(() => mailApi.remove(letter.id)); }} />)}
          </div>
        </section>)}
      </> : <>
        {message && <p className="mail-hint" role="status">{message}</p>}
        {pending.length ? <div className="mail-group mail-pending-list">{pending.map(row => <div key={row.id} className="mail-setting-row mail-pending">
          <div><strong>{mailReasons[row.reason]}</strong><p>{row.writing ? "正在写…" : `预计 ${formatMailDate(row.due_at, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}`}</p></div>
          {!row.writing && <div className="mail-pending-actions">
            <button onClick={() => void change(() => mailApi.cancel(row.id))}>取消</button>
            <button disabled={!!writing} onClick={() => void create(row)}>现在就写</button>
          </div>}
        </div>)}</div> : <p className="mail-empty">没有待寄的信</p>}
        <QuotaLine quota={quota} />
      </>}
    </div>
    {sheet && <MailSheet title="请它写一封" onClose={() => { setSheet(false); setError(""); }}>
      <form onSubmit={e => { e.preventDefault(); void create(); }}>
        <textarea aria-label="想读什么？可以空着" placeholder="想读什么？可以空着" maxLength={3000} value={form.letter_request}
          onChange={e => setForm({ ...form, letter_request: e.target.value })} />
        <p className="mail-hint">比如：写写我们第一次一起听的那首歌</p>
        <h2 className="mail-section-title">长度</h2>
        <Segments label="长度" options={[["short", "短一点"], ["normal", "平常"], ["long", "长信"]]} value={form.length}
          onChange={length => setForm({ ...form, length })} />
        <div className="mail-group mail-sheet-switch"><div className="mail-setting-row">写好后寄到邮箱
          <Toggle label="写好后寄到邮箱" checked={form.sendEmail} onChange={sendEmail => setForm({ ...form, sendEmail })} />
        </div></div>
        <p className="mail-hint">关掉就只留在邮局里</p>
        <MailError error={error} />
        <button className="mail-primary" disabled={!!writing}>请它写</button>
        <QuotaLine quota={quota} />
      </form>
    </MailSheet>}
  </main>;
}
