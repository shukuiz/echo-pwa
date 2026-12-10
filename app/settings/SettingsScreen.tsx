import type { ReactNode } from "react";
import { PageShell } from "@/components/Chrome";
import "./settings-list.css";

export default function SettingsScreen({ title, children, footer }: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return <PageShell title={title} back="/settings" backLabel="设置" compactTitle footer={footer}>
    <div className="settings-screen">{children}</div>
  </PageShell>;
}

export function SettingsLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div role="status" className="space-y-2 text-sm text-mute">
    <p>{message}</p>
    <button type="button" className="btn-ghost min-h-11 px-4" onClick={onRetry}>重新加载</button>
  </div>;
}
