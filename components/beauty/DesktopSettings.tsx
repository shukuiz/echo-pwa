"use client";

import { useRef, useState } from "react";
import { NativeChevron, NativePage, NativeSegments, NativeSheet, NativeSwitch } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { useUndo } from "@/components/useUndo";
import { type Beauty, useBeauty } from "@/lib/beauty";
import { DESKTOP_COLORS, desktopHex, desktopName, type DesktopTint, type IconPreset } from "@/lib/desktop";
import { exportDesktopPreset, importDesktopPreset } from "@/lib/desktop-images";
import { useStore } from "@/lib/store";

export function RangeRow({ label, value, onChange, max = 100, suffix = "%", disabled }: {
  label: string; value: number; onChange: (v: number) => void; max?: number; suffix?: string; disabled?: boolean;
}) {
  return <label className="ios-row ios-range-row">
    <span>{label}</span>
    <input type="range" aria-label={label} aria-valuetext={`${value}${suffix}`} min={0} max={max} value={value} disabled={disabled}
      onChange={(e) => onChange(+e.target.value)}
      style={{ "--ios-range-value": `${value / max * 100}%` } as React.CSSProperties} />
    <output>{value}{suffix}</output>
  </label>;
}

export function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <div className="ios-row"><span className="ios-row-text">{label}</span><NativeSwitch label={label} checked={value} onChange={onChange} /></div>;
}

function snapshot(b: Beauty, id: string, name: string): IconPreset {
  const { tint, icons, folders, dock, pageCount } = b.desktop;
  return { id, name, tint, icons, folders, dock, pageCount, items: b.items, removed: b.removed };
}

function PresetDots({ color }: { color: string }) {
  return <span className="desk-preset-dots" aria-hidden style={{ "--preset-color": color } as React.CSSProperties}>
    {Array.from({ length: 9 }, (_, i) => <i key={i} />)}
  </span>;
}

export default function DesktopSettings({ onBack, save }: { onBack: () => void; save: React.ReactNode }) {
  const { b, setB } = useBeauty();
  const { toast } = useStore();
  const undo = useUndo();
  const { desktop } = b;
  const { tint, presets, activePreset } = desktop;
  const [colorOpen, setColorOpen] = useState(false);
  const [hex, setHex] = useState("");
  const [presetName, setPresetName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [includeWallpaper, setIncludeWallpaper] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  function updateTint(patch: Partial<DesktopTint>) {
    setB((p) => ({ desktop: { ...p.desktop, tint: { ...p.desktop.tint, ...patch } } }));
  }

  function apply(preset: IconPreset, saveNew = false) {
    setB((p) => ({
      items: preset.items, removed: preset.removed,
      ...(preset.wallpaper ? { wp: "user" as const, wallpaperKey: preset.wallpaper } : {}),
      desktop: { ...p.desktop, activePreset: preset.id, folders: preset.folders, dock: preset.dock, pageCount: preset.pageCount, icons: preset.icons, tint: preset.tint,
        presets: saveNew ? [...p.desktop.presets, preset] : p.desktop.presets },
    }));
  }

  function savePreset() {
    const name = desktopName(presetName);
    if (!name) return;
    apply(snapshot(b, crypto.randomUUID(), name), true);
    setPresetName(null);
  }

  function removePreset(preset: IconPreset) {
    setB((p) => ({ desktop: { ...p.desktop, activePreset: p.desktop.activePreset === preset.id ? undefined : p.desktop.activePreset,
      presets: p.desktop.presets.filter(({ id }) => id !== preset.id) } }));
    undo.enqueue({
      label: "已删除图标预设", commit: () => {},
      restore: () => setB((p) => ({ desktop: { ...p.desktop, presets: [...p.desktop.presets, preset], activePreset: p.desktop.activePreset ?? (activePreset === preset.id ? preset.id : undefined) } })),
    });
  }

  async function importPreset(file: File) {
    setBusy(true);
    try { apply(await importDesktopPreset(file), true); toast("预设已导入，点右上角保存"); }
    catch (e) { toast((e as Error).message || "预设导入失败"); }
    finally { setBusy(false); }
  }

  async function exportPreset() {
    if (busy) return;
    setBusy(true);
    const active = presets.find(({ id }) => id === activePreset);
    const name = active?.name || DESKTOP_COLORS.find(([, color]) => color === tint.color)?.[0] || "桌面图标";
    try {
      const file = snapshot(b, active?.id ?? crypto.randomUUID(), name);
      const wallpaper = includeWallpaper && b.wp === "user" ? b.wallpaperKey ?? "wp:user" : undefined;
      const json = await exportDesktopPreset(file, wallpaper);
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${name.replace(/[\\/:*?"<>|]/g, "_")}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      setExporting(false);
    } catch (e) { toast((e as Error).message || "预设导出失败"); }
    finally { setBusy(false); }
  }

  const normalizedHex = `#${hex.trim().replace(/^#/, "").toUpperCase()}`;
  return <NativePage title="桌面" backLabel="美化" onBack={onBack} right={save} footer={undo.notice} className="desk-settings">
    <h2 className="ios-group-title">染色</h2>
    <div className="ios-group">
      <div className="desk-swatches" role="group" aria-label="桌面染色">
        {DESKTOP_COLORS.map(([name, color]) => <button key={color} aria-label={name} aria-pressed={tint.color === color} onClick={() => updateTint({ color })}>
          <span style={{ background: color }} />
        </button>)}
        <label className="desk-color-picker"><span /><input aria-label="自选桌面颜色" type="color" value={tint.color} onChange={(e) => updateTint({ color: e.target.value.toUpperCase() })} /></label>
      </div>
      <button type="button" className="ios-row" onClick={() => { setHex(tint.color); setColorOpen(true); }}>
        <span className="ios-row-text">自定义颜色</span><span className="ios-value">{tint.color}<NativeChevron /></span>
      </button>
      <RangeRow label="玻璃染色" value={tint.strength} disabled={tint.reduceTransparency} onChange={(strength) => updateTint({ strength })} />
      <RangeRow label="图标透明度" value={tint.opacity} onChange={(opacity) => updateTint({ opacity, solid: opacity === 100 })} />
      <div className="desk-opacity">
        <NativeSegments label="图标材质" value={tint.solid ? "solid" : "frost"} options={[{ value: "frost", label: "半透" }, { value: "solid", label: "实色" }]}
          onChange={(value) => updateTint({ solid: value === "solid", ...(value === "frost" && tint.opacity === 100 ? { opacity: 62 } : {}) })} />
      </div>
      <SwitchRow label="上下玻璃高光" value={tint.highlights} onChange={(highlights) => updateTint({ highlights })} />
      <SwitchRow label="照片小组件也染色" value={tint.photos} onChange={(photos) => updateTint({ photos })} />
    </div>
    <h2 className="ios-group-title">壁纸</h2>
    <div className="ios-group">
      <RangeRow label="背景模糊" max={30} suffix="px" value={tint.wallpaperBlur ? tint.wallpaperBlurPx : 0} disabled={tint.reduceTransparency}
        onChange={(wallpaperBlurPx) => updateTint({ wallpaperBlurPx, wallpaperBlur: wallpaperBlurPx > 0 })} />
      <SwitchRow label="染色蒙层" value={tint.wallpaperTint} onChange={(wallpaperTint) => updateTint({ wallpaperTint })} />
      <SwitchRow label="减少透明" value={tint.reduceTransparency} onChange={(reduceTransparency) => updateTint({ reduceTransparency })} />
    </div>
    <h2 className="ios-group-title">图标预设</h2>
    <div className="ios-group">
      <div className="desk-presets">
        {DESKTOP_COLORS.slice(0, 3).map(([name, color]) => <button type="button" key={color} className="desk-preset" aria-pressed={tint.color === color && !activePreset}
          onClick={() => setB((p) => ({ desktop: { ...p.desktop, activePreset: undefined, tint: { ...p.desktop.tint, color } } }))}>
          <PresetDots color={color} /><span>{name}</span>
        </button>)}
        {presets.map((preset) => <button type="button" className="desk-preset" key={preset.id} aria-pressed={activePreset === preset.id} onClick={() => apply(preset)}>
          <PresetDots color={preset.tint.color} /><span>{preset.name}</span>
        </button>)}
        <button type="button" className="desk-preset desk-preset-add" aria-label="存为新图标预设" onClick={() => setPresetName("")}><GIcon n="plus" s={24} /></button>
      </div>
      <p className="ios-caption desk-preset-detail">一套 = 图标图片 + 名字 + 文件夹 + 布局 + 染色</p>
      {presets.filter(({ id }) => id === activePreset).map((preset) => <button key={preset.id} type="button" className="ios-row" onClick={() => removePreset(preset)}>
        <span className="ios-row-text">删除「{preset.name}」</span><GIcon n="trash" s={18} />
      </button>)}
    </div>
    <div className="desk-preset-actions">
      <button type="button" className="ios-text-button" disabled={busy} onClick={() => importRef.current?.click()}><GIcon n="download" s={18} />导入预设</button>
      <button type="button" className="ios-text-button" disabled={busy} onClick={() => { setIncludeWallpaper(false); setExporting(true); }}><GIcon n="up" s={18} />导出预设</button>
      <input type="file" ref={importRef} hidden accept=".json,application/json" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void importPreset(file);
      }} />
    </div>
    {colorOpen && <NativeSheet title="自定义颜色" onClose={() => setColorOpen(false)}>
      <form className="ios-form" onSubmit={(e) => { e.preventDefault(); if (desktopHex(normalizedHex)) { updateTint({ color: normalizedHex }); setColorOpen(false); } }}>
        <input className="ios-field" value={hex} maxLength={7} aria-label="桌面颜色十六进制值" autoCapitalize="off" spellCheck={false} onChange={(e) => setHex(e.target.value)} />
        <button className="ios-button" disabled={!desktopHex(normalizedHex)}>应用颜色</button>
      </form>
    </NativeSheet>}
    {presetName !== null && <NativeSheet title="存为新图标预设" onClose={() => setPresetName(null)}>
      <form className="ios-form" onSubmit={(e) => { e.preventDefault(); savePreset(); }}>
        <input className="ios-field" value={presetName} aria-label="预设名称" maxLength={40} onChange={(e) => setPresetName(e.target.value)} />
        <button className="ios-button" disabled={!presetName.trim()}>存为预设</button>
      </form>
    </NativeSheet>}
    {exporting && <NativeSheet title="导出当前桌面" onClose={() => { if (!busy) setExporting(false); }}>
      {b.wp === "user" && <div className="ios-group"><SwitchRow label="附带自选壁纸" value={includeWallpaper} onChange={setIncludeWallpaper} /></div>}
      <button type="button" className="ios-button ios-spaced w-full" disabled={busy} onClick={exportPreset}>{busy ? "正在导出…" : "导出 JSON"}</button>
    </NativeSheet>}
  </NativePage>;
}
