"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { IconBack, IconChevron } from "./Icons";
import { useBeauty } from "@/lib/beauty";
import { adaptTint } from "@/lib/tint-adapt";
import { useStore } from "@/lib/store";
import { useClockDate } from "./useClockDate";
import { WallScreen } from "./glass/Wall";
import { NativePage, NativeSegments, NativeSheet, NativeSwitch } from "./NativePage";

const DRAWER_EVENT = "echo-settings-drawers";
function openDrawers(): string[] {
  return history.state?.echoSettingsDrawers?.path === location.pathname
    ? history.state.echoSettingsDrawers.titles : [];
}

export function useSettingsReturn() {
  const path = usePathname();
  const [fromSettings, setFromSettings] = useState(false);
  useEffect(() => {
    const sync = () => setFromSettings(new URLSearchParams(location.search).get("from") === "settings");
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [path]);
  return { back: fromSettings ? "/settings" : "/", backLabel: fromSettings ? "设置" : "桌面" };
}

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
  lead,
  right,
  children,
  footer,
  glass,
  page,
  back,
  backLabel,
  compactTitle,
}: {
  title: string;
  sub?: React.ReactNode;
  /** 聊天顶栏：返回键右边的按钮 */
  lead?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** 有壁纸 + 玻璃标题栏（聊天页）；样式跟「美化」走 */
  glass?: boolean;
  page?: "chat";
  back?: string;
  backLabel?: string;
  compactTitle?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const goBack = () => {
    if (page === "chat") return router.replace("/");
    if (window.history.length > 1) router.back();
    else router.push(back || "/");
  };
  if (glass) return <GlassShell page={page} title={title} sub={sub} lead={lead} right={right} footer={footer} onBack={goBack}>{children}</GlassShell>;
  const settingsBack = path === "/settings" ? () => {
    if (openDrawers().length) router.back();
    else router.push("/");
  } : undefined;
  return <NativePage title={title} sub={sub} right={right} footer={footer} back={back} backLabel={backLabel} onBack={settingsBack} compactTitle={compactTitle}>{children}</NativePage>;
}

/** 聊天页同款顶栏（44 高、返回在左、标题居中 17px、右侧按钮）。放在 `.ec-page .ec-nav-glass` 里就是聊天页的样子，乐会唱片架也用它。 */
export function NavBar({ title, sub, lead, right, onBack }: {
  title: string; sub?: React.ReactNode; lead?: React.ReactNode; right?: React.ReactNode; onBack: () => void;
}) {
  return (
    <div className="ec-navbar">
      <div className="ec-nav-side ec-nav-lead">
        <button type="button" className="back ec-nav-btn ec-nav-icon" aria-label="返回" onClick={onBack}><IconBack size={22} /></button>
        {lead}
      </div>
      <div className="ec-nav-center">
        <h1 className="ec-nav-title">{title}</h1>
        {sub}
      </div>
      <div className="ec-nav-side ec-nav-trail">{right}</div>
    </div>
  );
}

/** 玻璃版外壳：壁纸背景、状态栏字色跟着壁纸、标题栏是 CSS 玻璃（内容滚过去会被模糊） */
function GlassShell({ title, sub, lead, right, footer, onBack, children, page }: {
  page?: "chat";
  title: string; sub?: React.ReactNode; lead?: React.ReactNode; right?: React.ReactNode; footer?: React.ReactNode; onBack: () => void; children: React.ReactNode;
}) {
  const { settings, theme } = useStore();
  const { b } = useBeauty();
  const { mode, dim, blur } = b.chatWallpaper;
  const customWall = page === "chat" && (mode !== "desktop" || dim > 0 || blur > 0);
  const palette = customWall ? adaptTint("#808080", theme, 0) : undefined;
  const now = useClockDate(60_000, settings.showStatusBar !== false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const time = mounted ? `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}` : "";
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement.style;
    const key = "echo-keyboard-inset";
    const panelHeight = (height: number) => root.setProperty("--composer-panel-height", `${Math.max(160, Math.round(height))}px`);
    try { const stored = Number(localStorage.getItem(key)); if (stored > 100) panelHeight(stored); } catch {}
    let lastInset = 0;
    let frame = 0;
    const resize = () => {
      const focused = document.activeElement;
      const field = focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement;
      const withinChat = field && focused.closest(".chat-shell");
      const inset = Math.max(0, document.documentElement.clientHeight - viewport.height);
      if (viewport.scale === 1 && (withinChat || lastInset) && inset > 64) {
        root.setProperty("--chat-keyboard-height", `${Math.floor(viewport.height)}px`);
        root.setProperty("--chat-keyboard-top", `${Math.max(0, viewport.offsetTop)}px`);
        root.setProperty("--chat-keyboard-inset", `${Math.round(inset)}px`);
        if (focused instanceof HTMLTextAreaElement && focused.classList.contains("ec-input")) {
          panelHeight(inset);
          try { if (Math.abs(lastInset - inset) > 3) localStorage.setItem(key, String(inset)); } catch {}
        }
        lastInset = inset;
      } else {
        lastInset = 0;
        root.removeProperty("--chat-keyboard-height");
        root.removeProperty("--chat-keyboard-top");
        root.removeProperty("--chat-keyboard-inset");
      }
    };
    const onFocus = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(resize); };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onFocus);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onFocus);
      for (const name of ["--chat-keyboard-height", "--chat-keyboard-top", "--chat-keyboard-inset", "--composer-panel-height"]) root.removeProperty(name);
    };
  }, []);
  return (
    <WallScreen gl={false} fixed page={page} className={`chat-shell mx-auto flex w-full max-w-[430px] flex-col${page ? " ec-page" : ""}`}>
      {palette && <style>{`.echo-chat-wall .chat-shell { --chat-wall-surface: ${palette.surface}; --chat-wall-ink: ${palette.text}; --chat-wall-mute: ${palette.subtext}; }`}</style>}
      {page === "chat" ? (
        <div className="gstick ec-nav ec-nav-glass">
          {settings.showStatusBar !== false && (
            <div className="fake-sb flex h-11 items-center justify-between px-7 text-[15px] font-semibold" aria-hidden>
              <span className="tabular-nums">{time}</span>
              <span className="flex items-center gap-1.5 text-[12px]">5G <span className="bat" /></span>
            </div>
          )}
          <NavBar title={title} sub={sub} lead={lead} right={right} onBack={onBack} />
        </div>
      ) : (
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
      )}
      <main className={page === "chat" ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pb-3"}>{children}</main>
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

export function SettingsDrawer({ title, open, onOpenChange, children }: {
  title: string; open?: boolean; onOpenChange?: (open: boolean) => void; children: React.ReactNode;
}) {
  // 折叠着的区块不挂载内容：第一次展开才渲染、才发请求；之后收起也保留，不重复取
  const [seen, setSeen] = useState(!!open);
  const details = useRef<HTMLDetailsElement>(null);
  const fromHistory = useRef<boolean>();
  useEffect(() => {
    function sync() {
      const element = details.current;
      const restore = openDrawers().includes(title);
      if (!element || element.open === restore) return;
      fromHistory.current = restore;
      element.open = restore;
    }
    if (!open) sync();
    window.addEventListener("popstate", sync);
    window.addEventListener(DRAWER_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(DRAWER_EVENT, sync);
    };
  }, [open, title]);
  function toggle(event: React.SyntheticEvent<HTMLDetailsElement>) {
    const element = event.currentTarget;
    const restored = fromHistory.current === element.open;
    fromHistory.current = undefined;
    if (element.open) setSeen(true);
    onOpenChange?.(element.open);
    if (restored) return;
    const titles = openDrawers();
    const state = (next: string[]) => ({ ...history.state, echoSettingsDrawers: { path: location.pathname, titles: next } });
    if (element.open) {
      if (!titles.includes(title)) history.pushState(state([...titles, title]), "", location.href);
    } else if (titles.at(-1) === title) {
      history.back();
    } else if (titles.includes(title)) {
      history.replaceState(state(titles.filter(item => item !== title)), "", location.href);
      window.dispatchEvent(new Event(DRAWER_EVENT));
    }
  }
  return (
    <details ref={details} open={open} className="settings-drawer ios-group" onToggle={toggle}>
      <summary className="ios-row cursor-pointer list-none font-semibold">
        {title}
        <IconChevron size={18} className="drawer-chevron ml-auto shrink-0 text-mute" />
      </summary>
      <div className="border-t border-line p-4">{seen && children}</div>
    </details>
  );
}

