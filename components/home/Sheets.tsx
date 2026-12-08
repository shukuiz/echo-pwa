"use client";

import { CharName } from "@/lib/store";
import { MUSIC_WIDGETS, type MusicWidgetStyle } from "@/lib/music-widget";
import { useEffect, useState, type ComponentProps } from "react";
import Link from "next/link";
import { APPS, AppId, WT, WidgetItem, WidgetSize, WidgetType } from "@/lib/beauty";
import { NativeSwitch } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { whilePageVisible } from "@/lib/page-visibility";
import type { ChatWindow } from "@/lib/api";
import type { RGB } from "@/lib/color";
import { CHAT_WIDGET_STYLES, chatWidgetSize, DEFAULT_CHAT_WIDGET, DEFAULT_CHAT_WIDGET_APPEARANCE, type ChatWidgetAppearance, type ChatWidgetStyle } from "@/lib/chat-widget";
import { isMedia } from "./widgets";
import { DesktopGlyph } from "./DesktopIcons";
import { ChatWidgetPreview } from "./ChatWidget";
import { DEFAULT_GLASS_CLOCK, type GlassClockSettings } from "@/lib/glassclock";
import { GlassClock } from "./GlassClock";

/** 底部面板：挂载后下一帧再加 .on，才有上滑动画 */
export function GSheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const [shown, setShown] = useState(false);
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) setMounted(true);
    else setShown(false);
    let finished = false;
    return whilePageVisible(() => {
      if (finished) return () => {};
      if (open) {
        let frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => { finished = true; setShown(true); });
        });
        return () => cancelAnimationFrame(frame);
      }
      const timer = setTimeout(() => { finished = true; setMounted(false); }, 320);
      return () => clearTimeout(timer);
    });
  }, [open]);
  if (!mounted) return null;
  return (
    <>
      {open && <div className="gmask" onClick={onClose} />}
      <div className={`gsheet ${shown ? "on" : ""}`} role="dialog"><div className="grab" />{children}</div>
    </>
  );
}

function Seg<T extends string>({ value, opts, onChange }: { value: T; opts: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {opts.map(([v, l]) => <button key={v} className={v === value ? "on" : ""} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

type ChatPreviewLook = Omit<ComponentProps<typeof ChatWidgetPreview>, "style">;

function ChatStyleChoices({ value, look, onChoose }: { value?: ChatWidgetStyle; look: ChatPreviewLook; onChoose: (style: ChatWidgetStyle) => void }) {
  return <div className="chat-widget-choices">
    {CHAT_WIDGET_STYLES.map(({ id, name, dimensions }) => (
      <button key={id} type="button" aria-pressed={value ? value === id : undefined}
        aria-label={`${value ? "" : "添加"}${id.toUpperCase()} ${name} ${dimensions}`}
        onClick={() => onChoose(id)}>
        <ChatWidgetPreview style={id} {...look} />
        <span>{id.toUpperCase()} {name} <small>{dimensions}</small></span>
      </button>
    ))}
  </div>;
}

function MusicStyleChoices({ current, onChoose }: {
  current?: Pick<WidgetItem, "musicStyle" | "size">;
  onChoose: (style: MusicWidgetStyle, size: WidgetSize) => void;
}) {
  return <div className="music-widget-choices">
    {MUSIC_WIDGETS.map(({ id, name, size, dimensions }) =>
      <button key={id + size} type="button" aria-pressed={current ? (current.musicStyle ?? "a") === id && current.size === size : undefined}
        onClick={() => onChoose(id, size)}>
        <span className={`music-widget-sample music-widget-${id}`} aria-hidden="true"><GIcon n={id === "b" ? "music-list" : "music"} s={19} /></span>
        <span>{id.toUpperCase()} · {name}<small>{dimensions}</small></span>
      </button>)}
  </div>;
}

export function AddSheet({ open, removed, chatPreview, onClose, onAdd, onAddApp }: {
  open: boolean; removed: AppId[]; chatPreview: ChatPreviewLook; onClose: () => void;
  onAdd: (t: WidgetType, s: WidgetSize, chatStyle?: ChatWidgetStyle, musicStyle?: MusicWidgetStyle) => void; onAddApp: (a: AppId) => void;
}) {
  return (
    <GSheet open={open} onClose={onClose}>
      <div className="sh-h"><b><GIcon n="apps" s={20} w={2} />添加小组件</b><button onClick={onClose}>好了</button></div>
      <div className="addl">
        {(Object.keys(WT) as WidgetType[]).map((k) => {
          if (k === "chat") return <section key={k} className="sec chat-widget-add">
            <h4>聊天</h4>
            <ChatStyleChoices look={chatPreview} onChoose={(style) => onAdd("chat", chatWidgetSize(style), style)} />
          </section>;
          if (k === "music" || k === "cloudmusic") return <section key={k} className="sec">
            <h4>{WT[k].n}</h4>
            <MusicStyleChoices onChoose={(style, size) => onAdd(k, size, undefined, style)} />
          </section>;
          const t = WT[k];
          const sizes: [WidgetSize, string][] = k === "glassclock" ? [["m", "添加"]] : k === "server" ? [["s", "添加"]] : k === "calendar" ? [["s", "2×2"], ["m", "4×2"]] : [["s", "小"], ["m", "中"], ["l", "大"]];
          return (
            <div key={k} className="addr" style={{ "--c1": t.c[0], "--c2": t.c[1] } as React.CSSProperties}>
              <div className="ai">{k === "glassclock" ? <span className="glass-clock-thumb" aria-hidden="true">1<i />46</span> : <DesktopGlyph name={t.i} size={22} weight={2} />}</div>
              <div className="tx"><b>{t.n}</b><small>{t.d}</small></div>
              <div className="szs">
                {sizes.map(([s, l]) => (
                  <button key={s} aria-label={k === "glassclock" ? "添加玻璃时钟" : k === "server" ? "添加服务器小组件" : k === "calendar" ? `添加 ${l} 日历` : `添加${l}号${t.n}`} onClick={() => onAdd(k, s)}>{l}</button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {removed.length > 0 && (
        <div className="sec" style={{ marginTop: 12 }}>
          <h4>移走的应用</h4>
          <div className="addl">
            {removed.map((a) => (
              <div key={a} className="addr" style={{ "--c1": "#cfd7e2", "--c2": "#97a5b7", padding: "6px 0" } as React.CSSProperties}>
                <div className="ai"><DesktopGlyph name={APPS[a].i} size={22} weight={2} /></div>
                <div className="tx"><b>{APPS[a].n}</b></div>
                <div className="szs"><button onClick={() => onAddApp(a)}>放回</button></div>
              </div>
            ))}
          </div>
        </div>
      )}
    </GSheet>
  );
}

function ClockSettings({ settings, onChange }: { settings: GlassClockSettings; onChange: (settings: GlassClockSettings) => void }) {
  const set = <K extends keyof GlassClockSettings>(key: K, value: GlassClockSettings[K]) => onChange({ ...settings, [key]: value });
  const slider = (key: "size" | "stretch" | "width" | "spacing" | "frost" | "tint", name: string,
    min: number, max: number, step: number, unit = "") => (
    <label className="brow clock-slider"><span>{name}</span>
      <input type="range" min={min} max={max} step={step} value={settings[key]} onChange={(e) => set(key, +e.target.value)} />
      <output>{settings[key]}{unit}</output>
    </label>
  );
  return <>
    <div className="clock-sheet-preview"><GlassClock settings={settings} sample /></div>
    <div className="sec">
      <h4>数字</h4>
      {slider("size", "大小", 60, 160, 1, "%")}
      {slider("stretch", "拉长", 1, 2.6, .05, "×")}
      {slider("width", "字宽", .5, 1.2, .01, "×")}
      {slider("spacing", "字距", -10, 20, 1)}
      <h4>粗细</h4>
      <Seg value={settings.weight} opts={[["thin", "细"], ["regular", "常规"], ["bold", "粗"]]} onChange={(v) => set("weight", v)} />
      <h4>对齐</h4>
      <Seg value={settings.align} opts={[["left", "左"], ["center", "中"], ["right", "右"]]} onChange={(v) => set("align", v)} />
      <h4>时间格式</h4>
      <Seg value={String(settings.hours)} opts={[["12", "12 小时"], ["24", "24 小时"]]} onChange={(v) => set("hours", v === "24" ? 24 : 12)} />
      <label className="tgl"><span>日期行</span><input type="checkbox" checked={settings.date} onChange={(e) => set("date", e.target.checked)} /><i /></label>
      {settings.date && <label className="clock-decoration">日期装饰<input className="fld" value={settings.decoration} maxLength={48}
        placeholder="例如 ✿✿✿✿" onChange={(e) => set("decoration", Array.from(e.target.value).slice(0, 24).join(""))} /></label>}
    </div>
    <div className="sec">
      <h4>玻璃</h4>
      {slider("frost", "磨砂", 0, 100, 1, "%")}
      {slider("tint", "染色", 0, 100, 1, "%")}
      <label className="tgl"><span>色散</span><input type="checkbox" checked={settings.dispersion} onChange={(e) => set("dispersion", e.target.checked)} /><i /></label>
    </div>
  </>;
}

export function WidgetSheet({ w, globalA, tintColor, desktopTintStrength = 70, desktopTintOpacity = 62, desktopReduceTransparency = false, wallpaper, chatWindows, activeChatWindow, onClose, onChange, onPick, onDelete }: {
  w: WidgetItem | null; globalA: number; tintColor: string; desktopTintStrength?: number; desktopTintOpacity?: number; desktopReduceTransparency?: boolean; onClose: () => void;
  wallpaper?: RGB;
  chatWindows: readonly ChatWindow[]; activeChatWindow: string | null;
  onChange: (patch: Partial<WidgetItem>) => void;
  onPick: (what: "photos" | "gif" | "bgimg") => void;
  onDelete: () => void;
}) {
  const open = !!w;
  // 关面板动画期间保留最后一次的内容
  const [last, setLast] = useState<WidgetItem | null>(w);
  useEffect(() => { if (w) setLast(w); }, [w]);
  const x = w || last;
  if (!x) return <GSheet open={false} onClose={onClose}>{null}</GSheet>;
  const T = WT[x.type], media = x.type === "photo" || x.type === "gif";
  if (x.type === "chat") {
    const chat = x.chat ?? DEFAULT_CHAT_WIDGET;
    const effectiveOpacity = desktopReduceTransparency ? 100 : desktopTintOpacity;
    const appearance = chat.appearance ?? { ...DEFAULT_CHAT_WIDGET_APPEARANCE, color: tintColor, strength: desktopTintStrength, opacity: effectiveOpacity };
    const follows = appearance.mode === "desktop";
    const look = { appearance, tintColor, desktopTintStrength, desktopTintOpacity, solid: desktopReduceTransparency, wallpaper };
    const updateAppearance = (patch: Partial<ChatWidgetAppearance>) => onChange({ chat: { ...chat, appearance: { ...appearance, ...patch } } });
    return (
      <GSheet open={open} onClose={onClose}>
        <div className="sh-h"><b><GIcon n={T.i} s={20} w={2} />{T.n}</b><button onClick={onClose}>完成</button></div>
        <div className="sec">
          <h4>样式</h4>
          <ChatStyleChoices value={chat.style} look={look} onChoose={(style) => onChange({ size: chatWidgetSize(style), chat: { ...chat, style } })} />
        </div>
        <div className="sec">
          <h4>玻璃外观</h4>
          <div className="chat-widget-live-preview">
            <ChatWidgetPreview style={chat.style} {...look} />
          </div>
          <label className="chat-widget-binding">染色
            <select className="fld" value={appearance.mode} onChange={event => {
              const mode = event.target.value as ChatWidgetAppearance["mode"];
              updateAppearance({ mode, ...(!chat.appearance && mode === "custom" ? { strength: 70 } : {}) });
            }}>
              <option value="desktop">跟随桌面</option>
              <option value="custom">自定义颜色</option>
              <option value="none">不染色</option>
            </select>
          </label>
          {appearance.mode === "custom" && <label className="brow">颜色 <input type="color" value={appearance.color}
            onChange={event => updateAppearance({ color: event.target.value })} /></label>}
          <label className="brow clock-slider"><span>染色强度</span>
            <input type="range" min="0" max="100" value={follows ? desktopTintStrength : appearance.strength} disabled={appearance.mode !== "custom"}
              onChange={event => updateAppearance({ strength: +event.target.value })} /><output>{follows ? desktopTintStrength : appearance.strength}%</output>
          </label>
          <label className="brow clock-slider"><span>透明度</span>
            <input type="range" min="0" max="100" value={desktopReduceTransparency ? 0 : 100 - (follows ? desktopTintOpacity : appearance.opacity)} disabled={follows || desktopReduceTransparency}
              onChange={event => updateAppearance({ opacity: 100 - +event.target.value })} /><output>{desktopReduceTransparency ? 0 : 100 - (follows ? desktopTintOpacity : appearance.opacity)}%</output>
          </label>
        </div>
        <div className="sec">
          <label className="chat-widget-binding">绑定会话
            <select className="fld" value={chat.windowId ?? ""} onChange={(event) =>
              onChange({ chat: { ...chat, windowId: event.target.value || null, lastSeen: undefined } })}>
              <option value="">当前聊天（随换窗）</option>
              {chat.windowId && !chatWindows.some((window) => window.id === chat.windowId) &&
                <option value={chat.windowId}>窗口 {chat.windowId}</option>}
              {chatWindows.map(({ id, title }) => <option key={id} value={id}>{title}{id === activeChatWindow ? "（当前）" : "（历史）"}</option>)}
            </select>
          </label>
          <label className="tgl chat-widget-privacy">
            <span>显示消息内容</span><input type="checkbox" checked={chat.showMessages}
              onChange={(event) => onChange({ chat: { ...chat, showMessages: event.target.checked } })} /><i />
          </label>
        </div>
        <button className="gbtn red chat-widget-delete" onClick={onDelete}><GIcon n="trash" s={18} w={2} />删除这个小组件</button>
      </GSheet>
    );
  }
  if (x.type === "glassclock") return (
    <GSheet open={open} onClose={onClose}>
      <div className="sh-h"><b><GIcon n={T.i} s={20} w={2} />{T.n}</b><button onClick={onClose}>完成</button></div>
      <ClockSettings settings={x.glassClock ?? DEFAULT_GLASS_CLOCK} onChange={(glassClock) => onChange({ glassClock })} />
      <button className="gbtn red" onClick={onDelete}><GIcon n="trash" s={18} w={2} />删除这个小组件</button>
    </GSheet>
  );
  if (x.type === "music" || x.type === "cloudmusic") return (
    <GSheet open={open} onClose={onClose}>
      <div className="sh-h"><b><GIcon n="music" s={20} />{T.n}</b><button onClick={onClose}>完成</button></div>
      <div className="sec"><h4>样式</h4><MusicStyleChoices current={x} onChoose={(musicStyle, size) => onChange({ musicStyle, size })} /></div>
      <div className="sec music-widget-settings-row"><span>显示歌词</span>
        <NativeSwitch label="显示歌词" checked={x.musicShowLyrics !== false} onChange={musicShowLyrics => onChange({ musicShowLyrics })} />
      </div>
      <button className="gbtn red" onClick={onDelete}><GIcon n="trash" s={18} />删除这个小组件</button>
    </GSheet>
  );
  if (x.type === "server") return (
    <GSheet open={open} onClose={onClose}>
      <div className="sh-h"><b><DesktopGlyph name={T.i} size={20} weight={2} />{T.n}</b><button onClick={onClose}>完成</button></div>
      <button className="gbtn red" onClick={onDelete}><GIcon n="trash" s={18} w={2} />删除这个小组件</button>
    </GSheet>
  );
  const fol = x.op == null, op = Math.round(fol ? globalA : (x.op as number));
  const shell = !(isMedia(x) || (x.bg === "image" && x.img));

  let content: React.ReactNode = null;
  if (x.type === "clock") content = <Seg value={x.style || "analog"} opts={[["analog", "指针"], ["flip", "翻页"], ["digital", "数字"]]} onChange={(v) => onChange({ style: v })} />;
  if (x.type === "photo") content = <><button className="gbtn" onClick={() => onPick("photos")}><GIcon n="image" s={18} w={2} />选择照片（可多选）</button><p className="hint">现在 {(x.photos || []).length} 张，多于一张时每 4 秒换一张。照片存在这台设备里，不会被玻璃扭曲，只有边上一圈光</p></>;
  if (x.type === "gif") content = <><button className="gbtn" onClick={() => onPick("gif")}><GIcon n="film" s={18} w={2} />选择 GIF 或短视频</button><p className="hint">视频会静音循环播放，存在这台设备里</p></>;
  if (x.type === "note") content = <textarea className="fld" value={x.text ?? ""} placeholder="写点什么…" onChange={(e) => onChange({ text: e.target.value })} />;
  if (x.type === "countdown") content = <><input className="fld" value={x.title || ""} placeholder="名字，比如 生日" maxLength={40} onChange={(e) => onChange({ title: e.target.value })} /><div style={{ height: 8 }} /><input className="fld" type="date" value={x.date || ""} onChange={(e) => onChange({ date: e.target.value })} /></>;
  if (x.type === "remind") content = <p className="hint" style={{ margin: 0 }}>自动显示「记事提醒」里最近一条没做完的事。<Link href="/reminders" style={{ color: "#e0496d" }}>去记事提醒 ›</Link></p>;
  if (x.type === "echo") content = <p className="hint" style={{ margin: 0 }}>自动显示 <CharName /> 的头像和最新一条消息，点一下进聊天</p>;
  if (x.type === "calendar") content = <p className="hint" style={{ margin: 0 }}>周一开头，今天会圈出来。点日期可以选中。</p>;

  return (
    <GSheet open={open} onClose={onClose}>
      <div className="sh-h"><b><GIcon n={T.i} s={20} w={2} />{T.n}</b><button onClick={onClose}>完成</button></div>
      <div className="sec"><h4>尺寸</h4><Seg value={x.size} opts={[["s", "小 2×2"], ["m", "中 4×2"], ["l", "大 4×4"]]} onChange={(v) => onChange({ size: v })} /></div>
      {!media && (
        <div className="sec">
          <h4>背景</h4>
          <Seg value={x.bg} opts={[["glass", "玻璃"], ["solid", "纯色"], ["image", "图片"]]} onChange={(v) => { if (v === "image" && !x.img) onPick("bgimg"); else onChange({ bg: v }); }} />
          {x.bg === "solid" && (
            <label className="lbl2"><input type="color" value={x.color || "#ffe3ea"} onChange={(e) => onChange({ color: e.target.value })} />点色块换颜色，字会自动变深或变浅</label>
          )}
          {x.bg === "image" && <button className="gbtn" style={{ marginTop: 10 }} onClick={() => onPick("bgimg")}><GIcon n="image" s={18} w={2} />换一张背景图</button>}
        </div>
      )}
      <div className="sec">
        <h4>透明度</h4>
        {shell ? (
          <>
            <label className="tgl"><span>默认跟随全局（{globalA}%）</span><input type="checkbox" checked={fol} onChange={(e) => onChange({ op: e.target.checked ? null : globalA })} /><i /></label>
            <div className={`brow ${fol ? "dim" : ""}`} style={{ marginTop: 6 }}>
              <span>透明度</span>
              <input type="range" min={0} max={100} value={op} aria-label="这个小组件的透明度" onChange={(e) => onChange({ op: +e.target.value })} />
              <output>{op}%</output>
            </div>
            <p className="hint" style={{ marginTop: 4 }}>只改底板，{x.bg === "solid" ? "纯色背景会一起变淡" : "上面的字会自动换深浅"}</p>
          </>
        ) : <p className="hint" style={{ margin: 0 }}>{x.bg === "image" ? "图片背景" : "照片和动图"}本身保持不透明，不跟透明度走</p>}
      </div>
      {content && <div className="sec"><h4>内容</h4>{content}</div>}
      <button className="gbtn red" onClick={onDelete}><GIcon n="trash" s={18} w={2} />删除这个小组件</button>
    </GSheet>
  );
}
