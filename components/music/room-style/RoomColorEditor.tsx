"use client";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { hexToPicker, pickerHex, readHex, withOpacity, type PickerColor } from "@/lib/room-color";
import { colorLabels, type ColorTarget, type RoomTheme } from "@/lib/room-style";

type Props = { theme: RoomTheme; accent: string; onChange: (theme: RoomTheme) => void; onApply: () => void };
export function RoomColorEditor({ theme, accent, onChange, onApply }: Props) {
  const [target, setTarget] = useState<ColorTarget>("mine");
  return <section className="rs-picker-section">
    <h2>选择要调的颜色</h2>
    <div className="rs-chips" role="group" aria-label="选择要调的颜色">{(Object.keys(colorLabels) as ColorTarget[]).map(k =>
      <button key={k} aria-pressed={k === target} onClick={() => setTarget(k)}>{colorLabels[k]}</button>)}</div>
    <Picker key={target} initial={theme.colors[target] === "music" ? accent : theme.colors[target]}
      onChange={value => onChange({ ...theme, colors: { ...theme.colors, [target]: value } })} onApply={onApply} />
  </section>;
}

function Picker({ initial, onChange, onApply }: { initial: string; onChange: (hex: string) => void; onApply: () => void }) {
  const [color, setColor] = useState(() => hexToPicker(initial));
  const [text, setText] = useState(() => readHex(initial)!.hex);
  const full = pickerHex(color), solid = full.slice(0, 7);
  function update(next: PickerColor) {
    const hex = pickerHex(next);
    setColor(next); setText(hex.slice(0, 7)); onChange(hex);
  }
  function updateText(next: string) {
    setText(next);
    const value = readHex(next);
    if (!value) return;
    const hasAlpha = [4, 8].includes(next.trim().replace(/^#/, "").length);
    const hex = withOpacity(value.hex, hasAlpha ? value.opacity : color.opacity);
    const picker = hexToPicker(hex);
    setColor({ ...picker, h: picker.s ? picker.h : color.h }); onChange(hex);
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (n: number) => Math.min(1, Math.max(0, n));
    update({ ...color, s: ratio((e.clientX - rect.left) / rect.width), v: 1 - ratio((e.clientY - rect.top) / rect.height) });
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? .1 : .01;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!delta) return;
    e.preventDefault();
    update({ ...color, s: Math.min(1, Math.max(0, color.s + delta[0])), v: Math.min(1, Math.max(0, color.v + delta[1])) });
  }
  return <div className="rs-picker">
    <div role="slider" aria-label="饱和度和明度，左右和上下方向键调整" tabIndex={0}
      aria-valuenow={Math.round(color.s * 100)} aria-valuetext={`饱和度 ${Math.round(color.s * 100)}%，明度 ${Math.round(color.v * 100)}%`}
      className="rs-sv" style={{ backgroundColor: `hsl(${color.h} 100% 50%)` }}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); point(e); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e); }} onKeyDown={key}>
      <i style={{ left: color.s * 100 + "%", top: (1 - color.v) * 100 + "%", backgroundColor: solid }} />
    </div>
    <input className="rs-hue" type="range" aria-label="色相" min="0" max="359" value={Math.round(color.h)}
      onChange={e => update({ ...color, h: +e.target.value })} />
    <label className="rs-hex"><span>HEX</span><span><input aria-label="HEX 颜色" spellCheck={false} autoCapitalize="characters" value={text}
      aria-invalid={!readHex(text)} maxLength={9} onChange={e => updateText(e.target.value)} /><i style={{ background: full }}/></span></label>
    <label className="rs-alpha"><span>透明度 <output>{color.opacity}%</output></span>
      <input aria-label="透明度" type="range" min="0" max="100" value={color.opacity}
        style={{ accentColor: solid }} onChange={e => update({ ...color, opacity: +e.target.value })} /></label>
    <button className="rs-primary" disabled={!readHex(text)} onClick={onApply}>应用颜色</button>
  </div>;
}
