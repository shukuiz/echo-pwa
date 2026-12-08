"use client";

import { useSettingsReturn } from "@/components/Chrome";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NativeChevron, NativeIcon, NativePage, NativeSegments, NativeSheet } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { DEFAULT_WP, DESKTOP_WP } from "@/components/glass/GlassRoot";
import { engine } from "@/components/glass/engine";
import { useUndo } from "@/components/useUndo";
import { DEFAULT_ACCENT, PRESETS, SLIDERS, type Beauty, useBeauty } from "@/lib/beauty";
import { DESKTOP_COLORS, desktopHex } from "@/lib/desktop";
import { storeDesktopWallpaper } from "@/lib/desktop-images";
import { useBlobUrl } from "@/lib/idb";
import { useStore } from "@/lib/store";
import DesktopSettings, { RangeRow, SwitchRow } from "./DesktopSettings";

type Section = "desktop" | "wall" | "font" | "colors" | "glass";
const OPEN_KEY = "echo-beauty-open-v1";
const themes = [
  { value: "glass", title: "液态玻璃", detail: "折射身后的壁纸，边缘有一道光" },
  { value: "real", title: "仿真", detail: "像 iPhone 一样柔和，不用 WebGL" },
] as const;

function BeautyRow({ icon, title, value, href, onClick }: { icon: string; title: string; value?: string; href?: string; onClick?: () => void }) {
  const label = <><NativeIcon name={icon} /><span className="ios-row-text">{title}</span><span className="ios-value">{value}<NativeChevron /></span></>;
  return href ? <Link className="ios-row" href={href}>{label}</Link> : <button className="ios-row" onClick={onClick}>{label}</button>;
}

function Selection<T extends string>({ value, title, detail, selected, onSelect }: {
  value: T; title: string; detail?: string; selected: T; onSelect: (value: T) => void;
}) {
  return <button className="ios-row ios-selection" aria-pressed={selected === value} onClick={() => onSelect(value)}>
    <span className="ios-row-text">{title}{detail && <small>{detail}</small>}</span>
    {selected === value && <GIcon n="check" s={18} w={2.6} />}
  </button>;
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  return <label className="ios-row"><span className="ios-row-text">{label}</span><input key={value} className="ios-color-field" aria-label={label}
    defaultValue={value} maxLength={7} spellCheck={false} autoCapitalize="off" onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
    onBlur={(e) => {
      const color = `#${e.currentTarget.value.trim().replace(/^#/, "")}`;
      if (desktopHex(color)) onChange(color.toLowerCase());
      else e.currentTarget.value = value;
    }} /></label>;
}

export default function BeautyPage() {
  const { b, setB, ready, dirty, beginDraft, endDraft, save, discard } = useBeauty();
  const { toast } = useStore();
  const router = useRouter();
  const { back: returnPath, backLabel } = useSettingsReturn();
  const [section, setSection] = useState<Section>();
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const [wallBusy, setWallBusy] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const undo = useUndo();

  useEffect(() => { beginDraft(); return () => endDraft(false); }, [beginDraft, endDraft]);
  useEffect(() => {
    try {
      const old = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
      if (Array.isArray(old)) setOpen(old.filter((id): id is string => typeof id === "string"));
    } catch {}
  }, []);

  function toggleOpen(id: string, shown: boolean) {
    setOpen((previous) => {
      const next = shown ? [...new Set([...previous, id])] : previous.filter((entry) => entry !== id);
      try { localStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  function move(next?: Section) {
    setSection(next);
    window.scrollTo(0, 0);
  }

  async function doSave(leave = false) {
    if (saving || !ready) return;
    setSaving(true);
    try {
      const result = await save();
      if (!result.local) { toast("保存失败，请检查本机储存空间"); return; }
      toast(result.cloud === "ok" ? "已保存" : "已保存在本机，云端备份稍后再试");
      if (leave) router.push(returnPath);
    } finally { setSaving(false); }
  }

  const saveButton = <button className="ios-beauty-save" aria-label="保存美化设置" disabled={!ready || saving || !dirty || wallBusy} onClick={() => doSave()}>
    {saving ? "保存中…" : "保存"}
  </button>;
  const userWp = useBlobUrl(b.wallpaperKey === null ? undefined : b.wallpaperKey ?? "wp:user");
  const wallName = b.wp === "user" && userWp ? "自选" : b.desktop.referenceWall ? "涂鸦" : "默认";
  const tintName = DESKTOP_COLORS.find(([, color]) => color === b.desktop.tint.color)?.[0] || b.desktop.tint.color;
  const fontName = b.font === "sys" ? "系统字体" : b.songOrig ? "IPA 原始字体" : "霞鹜新致宋";

  const page = (title: string, content: ReactNode) =>
    <NativePage key={title} title={title} backLabel="美化" onBack={() => move()} right={saveButton} footer={undo.notice}>{content}</NativePage>;

  if (section === "desktop") return <DesktopSettings onBack={() => move()} save={saveButton} />;
  if (section === "wall") return page("壁纸", <>
    <div className="ios-wallpapers">
      {[[DEFAULT_WP, "默认"], [DESKTOP_WP, "涂鸦"]].map(([source, name], i) => <button className="ios-wallpaper" key={source}
        aria-pressed={b.wp === "default" && Boolean(b.desktop.referenceWall) === Boolean(i)} onClick={() => setB((p) => ({
          wp: "default", desktop: { ...p.desktop, referenceWall: i ? true : undefined },
        }))}><img src={source} alt="" /><span>{name}</span></button>)}
      {userWp && <button className="ios-wallpaper" aria-pressed={b.wp === "user"} onClick={() => setB({ wp: "user" })}><img src={userWp} alt="" /><span>自选</span></button>}
    </div>
    <div className="ios-group ios-spaced">
      <BeautyRow icon="image" title={wallBusy ? "正在读取壁纸…" : "从照片选壁纸"} onClick={() => { if (!wallBusy) upload.current?.click(); }} />
      {userWp && <button className="ios-row" disabled={wallBusy} onClick={() => {
        const previous = { wp: b.wp, wallpaperKey: b.wallpaperKey };
        setB({ wp: "default", wallpaperKey: null });
        undo.enqueue({ label: "已移除自选壁纸", commit: () => {}, restore: () => setB((p) => p.wallpaperKey === null ? previous : {}) });
      }}><NativeIcon name="trash" /><span className="ios-row-text">移除自选壁纸</span></button>}
    </div>
    <input type="file" accept="image/*" hidden ref={upload} onChange={async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      setWallBusy(true);
      try { setB({ wp: "user", wallpaperKey: await storeDesktopWallpaper(file) }); }
      catch { toast("壁纸读取失败，请换一张图片"); }
      finally { setWallBusy(false); }
    }} />
  </>);
  if (section === "font") return page("字体", <>
    <div className="ios-group ios-spaced">
      <Selection value="sys" title="系统字体" selected={b.font} onSelect={(font) => setB({ font })} />
      <Selection value="song" title="霞鹜新致宋" selected={b.font} onSelect={(font) => setB({ font })} />
    </div>
    {b.font === "song" && <div className="ios-group ios-spaced"><SwitchRow label="使用本机 IPA 原始字体" value={b.songOrig} onChange={(songOrig) => setB({ songOrig })} /></div>}
    <p className="ios-caption ios-spaced">字体应用在桌面和聊天。霞鹜新致宋衍生自 IPA 字体，<a className="underline" href="/fonts/LICENSE-IPA-1.0.md">查看授权</a>。</p>
  </>);
  if (section === "colors") return page("聊天颜色", <>
    <div className="ios-group ios-spaced">
      <ColorField label="主色" value={b.accent} onChange={(accent) => setB({ accent })} />
      <button className="ios-row" onClick={() => setB({ accent: DEFAULT_ACCENT })}>恢复默认主色</button>
      <ColorField label="玻璃色调" value={b.tint} onChange={(tint) => setB({ tint })} />
      <RangeRow label="染色浓度" max={80} value={b.P.tint} suffix="" onChange={(tint) => setB((p) => ({ P: { ...p.P, tint }, preset: null }))} />
      <ColorField label="我的气泡色" value={b.me} onChange={(me) => setB({ me, bubMode: "tint" })} />
      <SwitchRow label="我的气泡带色" value={b.bubMode === "tint"} onChange={(on) => setB({ bubMode: on ? "tint" : "glass" })} />
      <SwitchRow label="自定义字色" value={b.inkMode === "custom"} onChange={(on) => setB({ inkMode: on ? "custom" : "auto" })} />
      {b.inkMode === "custom" && <ColorField label="字色" value={b.inkColor} onChange={(inkColor) => setB({ inkColor })} />}
      <SwitchRow label="气泡独立字色" value={b.meInkMode === "custom"} onChange={(on) => setB({ meInkMode: on ? "custom" : "follow" })} />
      {b.meInkMode === "custom" && <ColorField label="我的气泡字色" value={b.meInkColor} onChange={(meInkColor) => setB({ meInkColor })} />}
    </div>
  </>);
  if (section === "glass") return page("液态玻璃", <>
    <NativeSegments label="玻璃预设" value={b.preset ?? "custom"} options={[
      { value: "mist", label: "雾窗" }, { value: "clear", label: "清透" }, { value: "frost", label: "磨砂" },
    ]} onChange={(preset) => { if (preset !== "custom") setB({ preset, P: { ...PRESETS[preset] } }); }} />
    <div className="ios-group ios-spaced">
      {SLIDERS.map(([key, label, max]) => <RangeRow key={key} label={label} max={max} value={b.P[key]} suffix=""
        onChange={(value) => setB((p) => ({ P: { ...p.P, [key]: value }, preset: null }))} />)}
      <SwitchRow label="水波动效" value={Boolean(b.motion)} onChange={(on) => setB({ motion: on ? 1 : 0 })} />
    </div>
    <h2 className="ios-group-title">玻璃画质</h2>
    <div className="ios-group">
      {([["auto", "自动"], ["hd", "高清"], ["balanced", "均衡"], ["css", "省电"]] as [Beauty["quality"], string][]).map(([value, title]) =>
        <Selection key={value} value={value} title={title} selected={b.quality} onSelect={(quality) => { setB({ quality }); engine.resetGuard(); }} />)}
    </div>
  </>);

  return <NativePage title="美化" right={saveButton} backLabel={backLabel} onBack={() => dirty ? setLeaving(true) : router.push(returnPath)}>
    <div className="ios-beauty-preview" aria-label="聊天预览">
      <p>今天也要好好的</p><p>嗯，会的</p>
    </div>
    <h2 className="ios-group-title">页面</h2>
    <div className="ios-group">
      <BeautyRow title="聊天美化" icon="chat" href="/beauty/chat-css" />
      <BeautyRow title="心声纸条" icon="note" href="/beauty/inner-voice" />
      <BeautyRow title="壁纸" icon="image" value={wallName} onClick={() => move("wall")} />
    </div>
    <h2 className="ios-group-title ios-group-title-inset">桌面小组件风格</h2>
    <div className="ios-group">
      {themes.map(({ value, title, detail }) => <Selection key={value} value={value} title={title} detail={detail} selected={b.theme} onSelect={(theme) => setB({ theme })} />)}
    </div>
    <div className="ios-group ios-beauty-slider"><RangeRow label="透明度" value={b.wA} onChange={(wA) => setB({ wA })} /></div>
    <h2 className="ios-group-title ios-group-title-inset">颜色与字体</h2>
    <div className="ios-group">
      <BeautyRow title="桌面" icon="palette" value={tintName} onClick={() => move("desktop")} />
      <BeautyRow title="字体" icon="type" value={fontName} onClick={() => move("font")} />
    </div>
    <details className="ios-group ios-spaced ios-disclosure" open={open.includes("look")} onToggle={(e) => toggleOpen("look", e.currentTarget.open)}>
      <summary className="ios-row"><NativeIcon name="gear" /><span className="ios-row-text">更多外观设置</span><NativeChevron /></summary>
      <BeautyRow title="聊天颜色" icon="palette" onClick={() => move("colors")} />
      {b.theme === "glass" ? <BeautyRow title="玻璃参数" icon="drop" onClick={() => move("glass")} /> :
        <SwitchRow label="小组件使用实色" value={b.mat === "solid"} onChange={(on) => setB({ mat: on ? "solid" : "frost" })} />}
    </details>
    {leaving && <NativeSheet title="改动还没保存" onClose={() => setLeaving(false)}>
      <div className="ios-form">
        <button className="ios-button" disabled={saving} onClick={() => doSave(true)}>保存并返回</button>
        <button className="ios-text-button" onClick={() => { discard(); router.push(returnPath); }}>放弃改动并返回</button>
        <button className="ios-text-button" onClick={() => setLeaving(false)}>继续编辑</button>
      </div>
    </NativeSheet>}
  </NativePage>;
}
