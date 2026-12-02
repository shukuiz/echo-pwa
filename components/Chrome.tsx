"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { IconBack, IconChevron } from "./Icons";
import { useStore } from "@/lib/store";
import { useClockDate } from "./useClockDate";
import { WallScreen } from "./glass/Wall";
import { NativePage, NativeSegments, NativeSheet, NativeSwitch } from "./NativePage";

/** 底部可点击 Home 指示条 */
export function HomeIndicator({ inline = false }: { inline?: boolean } = {}) {
  const router = useRouter();
  return (
    <button
      aria-label="回到桌面"
      onClick={() => router.push("/")}
      style={{ paddingBottom: "max(env(safe-area-inset-bottom), 4px)" }}
      className={`z-40 mx-auto flex w-full max-w-[430px] items-end justify-center pt-1.5 ${inline ? "shrink-0" : "fixed inset-x-0 bottom-0"}`}
    >
      <span className="mb-1 h-[5px] w-[134px] rounded-capsule bg-ink/70 transition active:scale-x-90 active:bg-rose" />
    </button>
  );
}

/** 共用内页导航，聊天仍使用对话自己的外壳。 */
export function PageShell({
  title,
  sub,
  right,
  children,
  footer,
  glass,
  page,
}: {
  title: string;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** 有壁纸 + 玻璃标题栏（聊天页）；样式跟「美化」走 */
  glass?: boolean;
  page?: "chat";
}) {
  const router = useRouter();
  const back = () => (window.history.length > 1 ? router.back() : router.push("/"));
  if (glass) return <GlassShell page={page} title={title} sub={sub} right={right} footer={footer} onBack={back}>{children}</GlassShell>;
  return <NativePage title={title} sub={sub} right={right} footer={footer}>{children}</NativePage>;
}

/** 玻璃版外壳：壁纸背景、状态栏字色跟着壁纸、标题栏是 CSS 玻璃（内容滚过去会被模糊） */
function GlassShell({ title, sub, right, footer, onBack, children, page }: {
  page?: "chat";
  title: string; sub?: React.ReactNode; right?: React.ReactNode; footer?: React.ReactNode; onBack: () => void; children: React.ReactNode;
}) {
  const { settings } = useStore();
  const now = useClockDate(60_000, settings.showStatusBar !== false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const time = mounted ? `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}` : "";
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement.style;
    const resize = () => {
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement && focused.closest(".chat-shell") && viewport.height + 64 < document.documentElement.clientHeight) {
        root.setProperty("--chat-keyboard-height", `${Math.floor(viewport.height)}px`);
        root.setProperty("--chat-keyboard-top", `${Math.max(0, viewport.offsetTop)}px`);
      } else {
        root.removeProperty("--chat-keyboard-height");
        root.removeProperty("--chat-keyboard-top");
      }
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    document.addEventListener("focusout", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      document.removeEventListener("focusout", resize);
      root.removeProperty("--chat-keyboard-height");
      root.removeProperty("--chat-keyboard-top");
    };
  }, []);
  return (
    <WallScreen gl={false} fixed page={page} className={`chat-shell mx-auto flex w-full max-w-[430px] flex-col${page ? " ec-page" : ""}`}>
      <div className={`gstick relative z-30 shrink-0 pt-[env(safe-area-inset-top)]${page ? " ec-nav" : ""}`}>
        {settings.showStatusBar !== false && (
          <div className="fake-sb flex h-11 items-center justify-between px-7 text-[15px] font-semibold" data-onwp aria-hidden>
            <span className="tabular-nums">{time}</span>
            <span className="flex items-center gap-1.5 text-[12px]">5G <span className="bat" /></span>
          </div>
        )}
        <div className="g cbar wbar" data-cssg data-tint="0.08">
          <button className={page ? "back ec-nav-btn" : "back"} aria-label="返回" onClick={onBack}><IconBack size={20} /></button>
          <div className="min-w-0 flex-1">
            <h1 className={`truncate text-[17px] font-semibold leading-tight${page ? " ec-nav-title" : ""}`}>{title}</h1>
            {sub}
          </div>
          {right}
        </div>
      </div>
      <main className={`min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pb-3${page ? " ec-list" : ""}`}>{children}</main>
      {footer}
      <HomeIndicator inline />
    </WallScreen>
  );
}

/** 底部弹出面板 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return open ? <NativeSheet title={title ?? "详情"} onClose={onClose}>{children}</NativeSheet> : null;
}

/** iOS 风格开关 */
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <NativeSwitch checked={on} label={label} onChange={onChange} />;
}

/** 分段选择器 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  return <NativeSegments label="筛选" value={value} options={options} onChange={onChange} />;
}

export function SettingsDrawer({ title, open, children }: { title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="settings-drawer ios-group">
      <summary className="ios-row cursor-pointer list-none font-semibold">
        {title}
        <IconChevron size={18} className="drawer-chevron ml-auto shrink-0 text-mute" />
      </summary>
      <div className="border-t border-line p-4">{children}</div>
    </details>
  );
}

