"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { haptic } from "@/lib/haptic";
import { GIcon } from "./glass/Wall";

export function NativePage({ title, sub, right, footer, back = "/", backLabel = "桌面", onBack, className = "", compactTitle = false, children }: {
  title: string; sub?: ReactNode; right?: ReactNode; footer?: ReactNode; back?: string; backLabel?: string;
  onBack?: () => void; className?: string; compactTitle?: boolean; children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const bar = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (compactTitle) return;
    const measure = () => {
      if (heading.current && bar.current) setCollapsed(heading.current.getBoundingClientRect().bottom <= bar.current.getBoundingClientRect().bottom);
    };
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    measure();
    return () => { window.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); };
  }, [compactTitle]);
  const label = <><GIcon n="back" s={28} w={2.4} />{backLabel}</>;
  return <div className={`ios-page ${className}`}>
    <header ref={bar} className="ios-nav">
      {onBack ? <button className="ios-back" onClick={onBack}>{label}</button> : <Link className="ios-back" href={back}>{label}</Link>}
      {compactTitle ? <h1 className="ios-small-title">{title}</h1> : collapsed && <strong className="ios-small-title" aria-hidden>{title}</strong>}
      <div className="ios-nav-actions">{right}</div>
    </header>
    <main className="ios-main">
      {!compactTitle && <h1 ref={heading} className="ios-title">{title}</h1>}
      {sub && <div className="ios-subtitle">{sub}</div>}
      {children}
    </main>
    {footer}
  </div>;
}

export function NativeIconButton({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return <button className="ios-icon-button" aria-label={label} onClick={onClick}><GIcon n={icon} s={22} /></button>;
}

export function NativeSearch({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder: string }) {
  return <div className="ios-search">
    <GIcon n="search" s={17} />
    <input type="search" aria-label={label} value={value} placeholder={placeholder} enterKeyHint="search" onChange={(e) => onChange(e.target.value)} />
    {value && <button className="ios-icon-button" aria-label="清空搜索" onClick={() => onChange("")}><GIcon n="x" s={17} /></button>}
  </div>;
}

export function NativeSegments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (value: T) => void;
}) {
  return <div className="ios-segments" role="group" aria-label={label}>
    {options.map((item) => <button key={item.value} aria-pressed={value === item.value} disabled={item.disabled} onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>;
}

export function NativeSwitch({ label, checked, onChange, disabled, hapticFeedback = true }: {
  label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean; hapticFeedback?: boolean;
}) {
  return <button type="button" className="ios-switch" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => {
    if (hapticFeedback) haptic();
    onChange(!checked);
  }}><span /></button>;
}

export function NativeIcon({ name, file = false }: { name: string; file?: boolean }) {
  return <span className={file ? "ios-file-icon" : "ios-row-icon"}><GIcon n={name} s={file ? 21 : 18} w={2} /></span>;
}

export function NativeChevron() { return <GIcon className="ios-chevron" n="right" s={13} w={2.6} />; }

export function NativeEmpty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return <div className="ios-empty">
    <GIcon n={icon} s={48} /><h2>{title}</h2>{children && <p>{children}</p>}
  </div>;
}

export function NativeSheet({ title, onClose, children, className = "" }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDivElement>(null);
  const swipe = useRef<number | null>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <div className={`ios-sheet-wrap ${className}`}>
    <button className="ios-sheet-mask" aria-label="关闭面板" onClick={onClose} />
    <div ref={dialog} tabIndex={-1} className="ios-sheet" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="ios-sheet-top" onTouchStart={(e) => { swipe.current = e.touches[0]?.clientY ?? null; }}
        onTouchEnd={(e) => {
          const start = swipe.current; swipe.current = null;
          const end = e.changedTouches[0]?.clientY;
          if (start != null && end != null && end - start > 60) onClose();
        }}>
        <div className="ios-sheet-grab" />
        <header><h2>{title}</h2><NativeIconButton label="关闭" icon="x" onClick={onClose} /></header>
      </div>
      {children}
    </div>
  </div>;
}
