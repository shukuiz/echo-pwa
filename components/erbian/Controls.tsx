"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";
import type { TimerSetting } from "@/lib/erbian/model";

export function Icon({ name, size = 22 }: { name: string; size?: number }) {
  return <span className="eb-icon" aria-hidden><GIcon n={name} s={size} w={1.8} /></span>;
}

export function Dice() {
  return <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <path strokeLinecap="round" strokeWidth="2.6" d="M9 9h.01m6 0h.01m-6 6h.01m6 0h.01" />
  </svg>;
}

export function TitleBar({ title, back, backLabel = "返回", action }: {
  title: string; back: () => void; backLabel?: string; action?: ReactNode;
}) {
  return <header className="eb-nav">
    <button onClick={back}><span className="eb-back-chevron" aria-hidden />{backLabel}</button>
    <h1>{title}</h1>
    <div className="eb-nav-end">{action}</div>
  </header>;
}

export function Row({ label, value, onClick, disabled }: { label: ReactNode; value?: ReactNode; onClick?: () => void; disabled?: boolean }) {
  const contents = <><span>{label}</span>{value != null && <span className="eb-value">{value}</span>}{onClick && <span className="eb-chevron" aria-hidden />}</>;
  return onClick ? <button className="eb-row" onClick={onClick} disabled={disabled}>{contents}</button> : <div className="eb-row">{contents}</div>;
}

export function Toggle({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className="eb-row">
    <span>{label}</span>
    <input className="eb-switch" type="checkbox" role="switch" checked={value} disabled={disabled} onChange={event => onChange(event.target.checked)} />
  </label>;
}

export function Group({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return <section className="eb-group">
    {title && <h2>{title}</h2>}
    <div className="eb-group-card">{children}</div>
    {footer && <p className="eb-group-note">{footer}</p>}
  </section>;
}

export function Actions({ children }: { children: ReactNode }) {
  return <div className="eb-actions">{children}</div>;
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="eb-sheet" aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="eb-grabber" aria-hidden />
    <header><h2>{title}</h2><button type="button" onClick={onClose}>关闭</button></header>
    {children}
  </dialog>;
}

export function TimerSelect({ timer, onChange }: { timer: TimerSetting; onChange: (timer: TimerSetting) => void }) {
  return <select aria-label="计时器" value={timer} onChange={event => {
    const value = event.target.value;
    onChange(value === "off" || value === "end" ? value : Number(value));
  }}>
    <option value="off">关闭</option>
    {[10, 15, 20, 30, 45, 60].map(minutes => <option key={minutes} value={minutes}>{minutes} 分钟</option>)}
    <option value="end">读完这篇</option>
  </select>;
}

export function RoleAvatar({ name, avatar }: { name: string; avatar: string }) {
  return <span className="eb-avatar" aria-hidden>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {avatar ? <img src={avatar} alt="" /> : Array.from(name)[0] || "祂"}
  </span>;
}
