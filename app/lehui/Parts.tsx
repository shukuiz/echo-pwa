import type { FormEvent, ReactNode } from "react";

const icons = {
  needle: <><circle cx="9" cy="14" r="6" /><circle cx="9" cy="14" r="1.3" /><path d="M19 3v9l-5 4" /><circle cx="19" cy="3" r="1" /></>,
  up: <path d="M12 19V5m-6 6 6-6 6 6" strokeWidth="2.2" />,
  private: <><path d="M12 4a6 6 0 0 1 6 6c0 2.5-1.4 3.8-2.4 5v2H8.4v-2C7.4 13.8 6 12.5 6 10a6 6 0 0 1 6-6Zm-2.5 16h5M4 4l16 16" /></>,
  check: <path d="m6 12.5 4 4 8-9" strokeWidth="2.6" />,
  down: <path d="m5 9 7 7 7-7" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1m2 7.7-1 1a4 4 0 0 1-5.7-5.7l3-3a4 4 0 0 1 5.7 0" />,
  shelf: <><rect x="4" y="4" width="13" height="14" rx="1.5" /><circle cx="17" cy="11" r="5" /><path d="M3 21h18" /></>,
  back: <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />,
  disc: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5.7" /><circle cx="12" cy="12" r="1.4" /></>,
  workshop: <><rect x="3.5" y="5" width="12" height="14" rx="2" /><circle cx="9.5" cy="12" r="2.5" /><path d="M19.5 8v8m-2-4h4" /></>,
  play: <path fill="currentColor" stroke="none" d="M8 4.8a.8.8 0 0 0-1.2.7v13a.8.8 0 0 0 1.2.7l10.5-6.5a.8.8 0 0 0 0-1.4Z" />,
  pause: <path d="M9 5v14m6-14v14" strokeWidth="2.6" />,
  sliders: <><path d="M4 7h8m4 0h4M4 12h3m4 0h9M4 17h10m4 0h2" /><circle cx="14" cy="7" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="16" cy="17" r="2" /></>,
  loop: <path d="M5 10V8a2 2 0 0 1 2-2h12m-3-3 3 3-3 3m3 5v2a2 2 0 0 1-2 2H5m3 3-3-3 3-3m3-3 1-1v3" />,
  send: <path d="m4 4 16 8-16 8 3.5-8L4 4Zm3.5 8H20" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  note: <><path d="M9 18V5l12-2v13M9 8l12-2" /><ellipse cx="6" cy="18" rx="3" ry="2.5" /><ellipse cx="18" cy="16" rx="3" ry="2.5" /></>,
};

export function Icon({ name, className = "" }: { name: keyof typeof icons; className?: string }) {
  return <svg className={`icon ${className}`} aria-hidden="true" viewBox="0 0 24 24">{icons[name]}</svg>;
}

export function Topbar({ back, title, dark, right }: { back: () => void; title?: string; dark?: boolean; right?: ReactNode }) {
  return <header className={`topbar ${dark ? "dark-top" : ""}`}>
    <button className="circle" type="button" aria-label="返回" onClick={back}><Icon name="back" /></button>
    {title && <h1>{title}</h1>}
    {right && <div className="top-right">{right}</div>}
  </header>;
}

export function Entry({ value, onChange, submit, placeholder, disabled }: {
  value: string; onChange: (value: string) => void; submit: () => void; placeholder: string; disabled?: boolean;
}) {
  function send(event: FormEvent) {
    event.preventDefault();
    if (!disabled && value.trim()) submit();
  }
  return <form className="entry" onSubmit={send}>
    <input value={value} onChange={event => onChange(event.target.value)} aria-label={placeholder}
      placeholder={placeholder} maxLength={2500} enterKeyHint="send" />
    <button type="submit" className="circle" aria-label="发送" disabled={disabled || !value.trim()}><Icon name="send" /></button>
  </form>;
}
