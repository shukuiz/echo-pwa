"use client";
// 悬浮球：哪一页都在，拖到左右两边贴住；点开是四个标签页
//   日志：这一窗每条对话花了多少 tokens（用 Codex 时顶上是额度）
//   预设：一点就换模型预设
//   世界书：这一窗注入哪几本
import type { ModelPreset, Msg } from "@/lib/model";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Worldbook } from "@/lib/api";
import { useBeauty } from "@/lib/beauty";
import { DEFAULT_BALL, saveBall, useBall } from "@/lib/ball";
import { sourceLabel, speedText } from "@/lib/presets";
import { charNameOf, useStore } from "@/lib/store";
import { avgCacheRate, cacheRate, fmtK, fmtRate } from "@/lib/tokens";
import { QuotaStrip, UsageBar, useCodexLimits } from "@/components/tokens/parts";
import BallFace from "./BallFace";
import { FloatingLyrics, VinylProgress, useOverlayViewport } from "./FloatingLyrics";
import { useMusic } from "@/components/music/MusicProvider";
import { LyricSettings } from "@/components/music/LyricSettings";
import { useCloudPlaybackLyrics } from "@/lib/cloud-player";
import { LONG_PRESS_MS, clampOverlay, exceedsDragThreshold, placeOverlay, pressAction, type Point, type Viewport } from "@/lib/floating-lyrics";
import { useLyricPreferences } from "@/lib/lyric-preferences";
import ModelTab from "./ModelTab";
import { currentConnection, connectionForPreset, setWindowModel, useWindowModel } from "@/lib/window-model";

type Tab = "log" | "preset" | "book" | "model";
const HIDE_ON = ["/login"];
const lehuiControls = ".topbar button, .lehui-nav button, .work-back, .hotspot, .date-controls, .sound, .work-composer";

export function lehuiDockTop(x: number, y: number, size: number, view: Viewport,
  controls: Pick<DOMRectReadOnly, "left" | "right" | "top" | "bottom">[]) {
  const min = view.y + 64;
  const max = Math.max(min, view.y + view.height - size - 55);
  const preferred = Math.max(min, Math.min(max, y));
  const gap = 6;
  const blocked = controls
    .filter(rect => rect.right + gap > x && rect.left - gap < x + size && rect.bottom > rect.top)
    .map(rect => ({ from: rect.top - gap - size, to: rect.bottom + gap }));
  const valid = (top: number) => top >= min && top <= max && !blocked.some(({ from, to }) => top > from && top < to);
  if (valid(preferred)) return preferred;
  return [min, max, ...blocked.flatMap(({ from, to }) => [from, to])]
    .filter(valid).sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))[0] ?? preferred;
}

export default function FloatingBall() {
  const b = useBall();
  const view = useOverlayViewport();
  const { playing: cloudPlaying, lines, instrumental } = useCloudPlaybackLyrics();
  const { position: local } = useMusic();
  const playing = cloudPlaying || local.playing;
  const prefs = useLyricPreferences();
  const [lyricSettings, setLyricSettings] = useState(false);
  const longTimer = useRef<ReturnType<typeof setTimeout>>();
  const path = usePathname();
  const lehui = path === "/lehui";
  const { b: beauty } = useBeauty();
  const desktop = path === "/";
  const inner = !desktop && !path?.startsWith("/chat");
  const { ready } = useStore();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("log");
  const [faded, setFaded] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [lehuiTop, setLehuiTop] = useState<number>();
  const start = useRef<{ point: Point; moved: boolean; long: boolean; t: number } | null>(null);
  const fadeTimer = useRef<ReturnType<typeof setTimeout>>();

  const wake = () => {
    setFaded(false);
    clearTimeout(fadeTimer.current);
    if (b.autoFade) fadeTimer.current = setTimeout(() => setFaded(true), 3000);
  };
  useEffect(() => {
    wake();
    return () => clearTimeout(fadeTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.autoFade]);

  useEffect(() => {
    setLyricSettings(false);
    setDrag(null);
    return () => { clearTimeout(longTimer.current); start.current = null; };
  }, [path]);
  useEffect(() => {
    if (!lyricSettings) return;
    const dismiss = (event: KeyboardEvent) => { if (event.key === "Escape") setLyricSettings(false); };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [lyricSettings]);

  const size = Math.max(44, b.size);
  const y = inner && b.y === DEFAULT_BALL.y ? (lehui ? .64 : .855) : b.y;
  const parked = lehui ? 6 : inner && !playing ? -Math.round(size * .48) : 10;
  const dock = {
    x: b.side === "left" ? parked : view.width - parked - size,
    y: view.height * y - size / 2,
  };
  const dockX = dock.x + view.x, dockY = dock.y + view.y;

  useEffect(() => {
    if (!lehui || !ready || !b.enabled) return;
    const page = document.querySelector(".lehui");
    if (!page) return;
    let frame = 0;
    const resize = new ResizeObserver(schedule);
    const hotspotPositions = new MutationObserver(schedule);
    let hotspotArea: Element | null = null;
    function measure() {
      frame = 0;
      const controls = Array.from(page!.querySelectorAll(lehuiControls), node => node.getBoundingClientRect());
      const story = page!.querySelector(".story");
      const storyBox = story?.getBoundingClientRect();
      const dialogue = story && storyBox ? Array.from(story.querySelectorAll("button.dialogue"), node => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return { left, right, top: Math.max(top, storyBox.top), bottom: Math.min(bottom, storyBox.bottom) };
      }) : [];
      setLehuiTop(lehuiDockTop(dockX, dockY, size, view, [...controls, ...dialogue]));
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    const observeLayout = () => {
      const area = page.querySelector(".hotspots");
      if (area !== hotspotArea) {
        hotspotPositions.disconnect();
        if (area) hotspotPositions.observe(area, { subtree: true, attributes: true, attributeFilter: ["style"] });
        hotspotArea = area;
      }
      page.querySelectorAll(".hotspots, .story, .date-controls, .work-composer").forEach(node => resize.observe(node));
      schedule();
    };
    const observer = new MutationObserver(observeLayout);
    resize.observe(page);
    observer.observe(page, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["data-view", "data-kb", "hidden"] });
    page.addEventListener("scroll", schedule, true);
    observeLayout();
    return () => {
      resize.disconnect();
      observer.disconnect();
      hotspotPositions.disconnect();
      page.removeEventListener("scroll", schedule, true);
      cancelAnimationFrame(frame);
    };
  }, [lehui, ready, b.enabled, size, dockX, dockY, view]);

  if (!ready || !b.enabled || HIDE_ON.some((p) => path?.startsWith(p))) return null;

  const reduced = desktop && beauty.desktop.tint.reduceTransparency;
  const ball = { width: size, height: size, ...(drag ?? (lehui ? { x: dockX, y: lehuiTop ?? dockY } : dock)) };
  const openLyricSettings = () => {
    navigator.vibrate?.(10);
    setLyricSettings(true);
  };
  const onDown = (e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const gesture = { point: { x: e.clientX, y: e.clientY }, moved: false, long: false, t: performance.now() };
    start.current = gesture;
    wake();
    longTimer.current = setTimeout(() => {
      if (start.current !== gesture || gesture.moved) return;
      gesture.long = true;
      openLyricSettings();
    }, LONG_PRESS_MS);
  };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!e.isPrimary || !s || s.long) return;
    if (!s.moved && !exceedsDragThreshold(s.point, { x: e.clientX, y: e.clientY })) return;
    s.moved = true;
    clearTimeout(longTimer.current);
    setDrag(clampOverlay({ x: e.clientX - size / 2, y: e.clientY - size / 2 }, ball, view));
  };
  const onUp = (e: React.PointerEvent) => {
    if (!e.isPrimary) return;
    const s = start.current;
    start.current = null;
    clearTimeout(longTimer.current);
    if (!s) return;
    const action = pressAction(s.point, { x: e.clientX, y: e.clientY }, performance.now() - s.t, s.moved, s.long);
    if (action === "tap") setOpen(true);
    if (action === "long") openLyricSettings();
    if (action === "drag") {
      const viewportX = lehui ? view.x : 0, viewportY = lehui ? view.y : 0;
      saveBall({ side: e.clientX < viewportX + view.width / 2 ? "left" : "right",
        y: Math.min(.9, Math.max(.1, (e.clientY - viewportY) / view.height)) });
      setDrag(null);
      wake();
    }
  };
  const settingsWidth = Math.min(view.width - 20, 306);
  const settingsHeight = Math.min(view.height - 20, 276);
  const settingsPos = placeOverlay(ball, { width: settingsWidth, height: settingsHeight }, view);
  const style = { left: ball.x, top: ball.y };
  return (
    <>
      <div className={`ball-wrap ${desktop ? "desk-ball" : inner ? "ball-inner" : ""} ${beauty.desktop.tint.reduceTransparency ? "ball-reduce" : ""} ${drag ? "dragging" : ""} ${playing ? "ball-playing" : ""}`} style={{ ...style, opacity: open ? 0 : reduced ? 1 : faded ? Math.min(0.4, b.opacity) : b.opacity }}>
        <button type="button" aria-label="打开悬浮球" onClick={(e) => { if (!e.detail) setOpen(true); }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { clearTimeout(longTimer.current); start.current = null; setDrag(null); }}>
          <BallFace style={playing ? "vinyl" : b.style} customKey={b.customKey} size={size} spinning={playing || b.style === "vinyl"} />
          {desktop && !playing && b.style !== "glass" && <span className="ball-tint-overlay" />}
          {playing && <VinylProgress localProgress={cloudPlaying ? undefined : local.duration ? local.time / local.duration : 0} />}
        </button>
      </div>
      {!open && cloudPlaying && prefs.enabled && (lines.length > 0 || instrumental) &&
        <FloatingLyrics ball={ball} view={view} lines={lines} instrumental={instrumental} />}
      {lyricSettings && !open && <>
        <div className="floating-lyric-mask" onClick={() => setLyricSettings(false)} />
        <div className="floating-lyric-panel" role="dialog" aria-label="悬浮歌词设置"
          style={{ left: settingsPos.x, top: settingsPos.y, width: settingsWidth, maxHeight: settingsHeight }}>
          <LyricSettings />
        </div>
      </>}
      {open && <BallPanel tab={tab} setTab={setTab} onClose={() => { setOpen(false); wake(); }} />}
    </>
  );
}

function BallPanel({ tab, setTab, onClose }: { tab: Tab; setTab: (t: Tab) => void; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = panel.current;
    if (!viewport || !element || tab !== "model") return;
    const resize = () => {
      const inset = Math.max(0, document.documentElement.clientHeight - viewport.height - viewport.offsetTop);
      const keyboard = viewport.scale === 1 && inset > 64 && element.contains(document.activeElement);
      element.style.setProperty("--ep-ball-keyboard", keyboard ? `${inset}px` : "0px");
    };
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      element.style.removeProperty("--ep-ball-keyboard");
    };
  }, [tab]);
  return (
    <>
      <div className="ball-mask" onClick={onClose} />
      <div ref={panel} className="ball-panel ep-surface" role="dialog" aria-label="悬浮球">
        <div className="ball-tabs">
          {([["log", "日志"], ["preset", "预设"], ["book", "世界书"], ["model", "模型"]] as const).map(([k, l]) => (
            <button key={k} type="button" className={`ball-tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>
          ))}
          <span className="flex-1" />
          <button type="button" className="ball-tab" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        <div className="ball-body">
          {tab === "log" ? <LogTab onClose={onClose} /> : tab === "preset" ? <PresetTab onClose={onClose} /> : tab === "book" ? <BookTab onClose={onClose} /> : <ModelTab />}
        </div>
      </div>
    </>
  );
}

function LogTab({ onClose }: { onClose: () => void }) {
  const { messages, settings } = useStore();
  const router = useRouter();
  const cn = charNameOf(settings);
  const codex = settings.apiMode === "codex";
  const { lim, err } = useCodexLimits(codex);
  const [openId, setOpenId] = useState<string | null>(null);
  // 每条对话：TA 的回复带着用量；她的那条显示「发出去的」（算在下一条回复的输入里）
  const rows = useMemo(() => {
    const out: { m: Msg; prevUser?: Msg }[] = [];
    let lastUser: Msg | undefined;
    for (const m of messages) {
      if (m.role === "user") lastUser = m;
      else if (m.usage) out.push({ m, prevUser: lastUser });
    }
    return out.reverse().slice(0, 40);
  }, [messages]);
  const avgHit = avgCacheRate(rows.map(({ m }) => m.usage!));

  function jump(id: string) {
    onClose();
    if (!location.pathname.startsWith("/chat")) router.push("/chat");
    setTimeout(() => document.querySelector(`[data-mid="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 350);
  }

  return (
    <>
      {codex && <QuotaStrip lim={lim} err={err} />}
      <div className="ball-sec">这一窗的对话<small>{rows.length} 条有记录{avgHit === undefined ? "" : ` · 缓存命中 ${fmtRate(avgHit)}`}</small></div>
      {rows.length === 0 && <p className="tk-empty">还没有记录。更新后发的消息会在这里显示每条花了多少 tokens</p>}
      {rows.map(({ m }) => {
        const u = m.usage!;
        const isOpen = openId === m.id;
        return (
          <div key={m.id} className={`tk-row ${isOpen ? "open" : ""}`}>
            <button type="button" className="tk-row-head" onClick={() => setOpenId(isOpen ? null : m.id)}>
              <span className="tk-who">{cn.slice(0, 1)}</span>
              <span className="t">
                <span>{m.text.replace(/\s+/g, " ").slice(0, 40) || "（没有正文）"}</span>
                <small>↑{fmtK(u.in)}　↓{fmtK(u.out)}{u.real ? `　缓存 ${fmtRate(cacheRate(u))}` : "　估算"}</small>
              </span>
              <i className="tk-chev" />
            </button>
            {isOpen && (
              <div className="tk-detail">
                <UsageBar u={u} />
                <div className="tk-acts">
                  <button type="button" onClick={() => jump(m.id)}>跳到这条</button>
                  <Link href={`/tokens?msg=${encodeURIComponent(m.id)}`} onClick={onClose}>看明细</Link>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <Link href="/tokens" className="ball-link" onClick={onClose}>打开 tokens 日志</Link>
    </>
  );
}

function PresetTab({ onClose }: { onClose: () => void }) {
  const { settings, toast, chatWindowId } = useStore();
  const selected = useWindowModel(chatWindowId);
  const chosen = selected ?? { model: settings.model, connection: currentConnection(settings) };
  function use(preset: ModelPreset) {
    const connection = connectionForPreset(preset);
    const saved = settings.presets.find((item) => item.id === preset.presetId);
    if (preset.mode === "custom" && !saved) { toast("这个预设用的连接已经删掉了"); return; }
    setWindowModel(chatWindowId, { connection, model: preset.model || saved?.model || "" });
    toast(`换成「${preset.name}」了`);
  }
  return (
    <>
      <div className="ball-sec">点一下就换<small>这一窗生效</small></div>
      {settings.modelPresets.length === 0 && <p className="tk-empty">还没有模型预设，去「管理预设」存几个常用的</p>}
      {settings.modelPresets.map((p) => {
        const on = chosen.connection === connectionForPreset(p) && (p.model ? chosen.model === p.model : selected ? !chosen.model : p.id === settings.activeModelPresetId);
        const sp = speedText(p);
        return (
          <button key={p.id} type="button" className={`mp-item ${on ? "on" : ""}`} onClick={() => use(p)}>
            <span className="t">
              <b>{p.name}</b><em>{p.model || "默认模型"}</em>
              <small>{p.note || sourceLabel(p, settings)}</small>
            </span>
            <span className="mp-speed">
              {on ? "使用中" : sp ? <><i className={(p.speed?.firstMs || 0) > 1500 ? "slow" : ""} />{sp}</> : ""}
            </span>
          </button>
        );
      })}
      <Link href="/settings/presets" className="ball-link" onClick={onClose}>管理预设 · 测速</Link>
    </>
  );
}

function BookTab({ onClose }: { onClose: () => void }) {
  const { toast } = useStore();
  const [books, setBooks] = useState<Worldbook[] | null>(null);
  const [active, setActive] = useState<string[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => {
    api.getWorldbooks().then((r) => { setBooks(r.books); setActive(r.active); }).catch(() => setBooks([]));
  }, []);
  async function toggle(id: string) {
    const next = active.includes(id) ? active.filter((x) => x !== id) : [...active, id];
    setActive(next);
    try { await api.setActiveWorldbooks(next); } catch (e) { toast((e as Error).message || "没存上"); setActive(active); }
  }
  const list = (books || []).filter((b) => !q.trim() || b.title.includes(q.trim()));
  const on = list.filter((b) => active.includes(b.id));
  const off = list.filter((b) => !active.includes(b.id));
  const onTokens = on.reduce((s, b) => s + b.tokens, 0);
  const row = (b: Worldbook) => (
    <div key={b.id} className="mp-item">
      <span className="wb-ic">{b.format.slice(0, 4).toUpperCase()}</span>
      <span className="t"><b>{b.title}</b><small>{b.format} · {b.entries.length} 条 · {fmtK(b.tokens)}</small></span>
      <button type="button" className={`tk-switch ${active.includes(b.id) ? "on" : ""}`} aria-label={`注入 ${b.title}`} aria-pressed={active.includes(b.id)} onClick={() => toggle(b.id)} />
    </div>
  );
  return (
    <>
      <input className="tk-input" placeholder="搜索世界书…" value={q} onChange={(e) => setQ(e.target.value)} />
      {books === null ? <p className="tk-empty">正在读…</p> : books.length === 0 ? <p className="tk-empty">还没有世界书，去世界书 app 导入</p> : (
        <>
          <div className="ball-sec">这一窗注入的<small>最多约 {fmtK(onTokens)} tokens</small></div>
          {on.length ? on.map(row) : <p className="tk-empty" style={{ padding: "8px 0" }}>还没勾</p>}
          {off.length > 0 && <div className="ball-sec">其他的<small>{off.length} 本</small></div>}
          {off.map(row)}
        </>
      )}
      <Link href="/worldbook" className="ball-link" onClick={onClose}>打开世界书 app</Link>
    </>
  );
}
