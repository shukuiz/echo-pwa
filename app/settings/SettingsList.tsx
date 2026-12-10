import Link from "next/link";
import type { ReactNode } from "react";
import { NativeChevron } from "@/components/NativePage";
import "./settings-list.css";

export function SettingsGroup({ title, children, footer }: {
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return <section className="settings-group">
    {title && <h2 className="ios-group-title">{title}</h2>}
    <div className="ios-group">{children}</div>
    {footer && <div className="settings-group-footer">{footer}</div>}
  </section>;
}

export function SettingsLink({ href, children, value }: {
  href: string;
  children: ReactNode;
  value?: ReactNode;
}) {
  return <Link href={href} className="ios-row settings-link">
    <span className="ios-row-text">{children}</span>
    <span className="ios-value">
      {value != null && <span className="settings-link-value">{value}</span>}
      <NativeChevron />
    </span>
  </Link>;
}
