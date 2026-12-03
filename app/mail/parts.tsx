"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";
import type { MailQuota } from "@/lib/mail";

export function MailNav({ inbox = false, children }: { inbox?: boolean; children?: ReactNode }) {
  return <nav className="mail-nav">
    <Link href={inbox ? "/" : "/mail"} className="mail-back"><GIcon n="back" s={26} w={2.4} />{inbox ? "桌面" : "邮局"}</Link>
    <div className="mail-nav-actions">{children}</div>
  </nav>;
}

export function Segments<T extends string>({ options, value, onChange, label }: {
  options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (value: T) => void; label: string;
}) {
  return <div className="mail-segments" role="group" aria-label={label}>
    {options.map(([id, caption]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{caption}</button>)}
  </div>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return <button type="button" role="switch" className="mail-toggle" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function QuotaLine({ quota }: { quota?: MailQuota }) {
  return quota ? <p className="mail-quota">今天还能寄 {quota.today} 封 · 本周还能寄 {quota.week} 封</p> : null;
}

export function MailSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="mail-sheet" aria-label={title}
    onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="mail-sheet-content">
      <div className="mail-grab" />
      <div className="mail-sheet-nav"><button type="button" onClick={onClose}>取消</button><strong>{title}</strong><span /></div>
      {children}
    </div>
  </dialog>;
}

export function MailError({ error }: { error: string }) {
  return error ? <p className="mail-error" role="alert">{error}</p> : null;
}
