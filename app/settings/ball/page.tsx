"use client";
// 悬浮球样式：三种预设（玻璃 / 雪花 / 液体唱片），或者用自己的透明底 PNG、GIF 动图；透明度、大小、自动变淡
import { useRef } from "react";
import { PageShell } from "@/components/Chrome";
import BallFace from "@/components/ball/BallFace";
import { saveBall, useBall, type BallStyle } from "@/lib/ball";
import { delBlob, putBlob } from "@/lib/idb";
import { useStore } from "@/lib/store";

const PRESETS: { id: BallStyle; label: string }[] = [
  { id: "glass", label: "玻璃" },
  { id: "snow", label: "雪花" },
  { id: "vinyl", label: "液体唱片" },
];

export default function BallSettingsPage() {
  const b = useBall();
  const { toast } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!/^image\/(png|gif|webp|jpeg|apng)$/.test(f.type)) { toast("要 PNG、GIF 或 WebP 图片"); return; }
    if (f.size > 6 * 1024 * 1024) { toast("图太大啦，6 MB 以内"); return; }
    // GIF / 透明 PNG 原样存，不压缩（压缩会丢动画和透明）
    const key = `ball:custom:${Date.now().toString(36)}`;
    try {
      await putBlob(key, f);
      if (b.customKey) void delBlob(b.customKey);
      saveBall({ style: "custom", customKey: key });
      toast("换好了 ✿");
    } catch {
      toast("没存上，再试一次");
    }
  }

  return (
    <PageShell title="悬浮球" sub="样式" back="/settings" backLabel="设置">
      <div className="tk-card grid place-items-center py-8">
        <BallFace style={b.style} customKey={b.customKey} size={Math.round(b.size * 1.8)} spinning={b.style === "vinyl"} />
        <p className="tk-sub mt-4">{b.style === "custom" ? "当前：自己的图" : `当前：${PRESETS.find((p) => p.id === b.style)?.label}${b.style === "vinyl" ? " · 会慢慢转" : ""}`}</p>
      </div>

      <div className="tk-card">
        <h3>预设</h3>
        <div className="grid grid-cols-3 gap-2.5">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" onClick={() => saveBall({ style: p.id })}
              className="flex flex-col items-center gap-2 rounded-[18px] bg-white/80 py-4 dark:bg-white/5"
              style={{ boxShadow: b.style === p.id ? "inset 0 0 0 2px var(--tk-blue)" : "inset 0 0 0 1px var(--tk-line)" }}>
              <BallFace style={p.id} size={52} spinning={p.id === "vinyl"} />
              <span className="text-[13px]" style={{ color: b.style === p.id ? "var(--tk-blue)" : "var(--tk-sub)" }}>{p.label}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={() => fileRef.current?.click()}
          className="mt-3 flex w-full items-center gap-3 rounded-[16px] bg-white/70 px-3.5 py-3 text-left dark:bg-white/5"
          style={{ boxShadow: b.style === "custom" ? "inset 0 0 0 2px var(--tk-blue)" : "inset 0 0 0 1px var(--tk-line)" }}>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[rgba(110,136,174,.12)] text-[20px] text-[color:var(--tk-blue)]">+</span>
          <span className="flex-1">
            <span className="block text-[15px] font-semibold">{b.style === "custom" ? "换一张自己的图" : "用自己的图"}</span>
            <span className="tk-sub">支持透明底 PNG、GIF 动图</span>
          </span>
        </button>
        <input ref={fileRef} type="file" accept="image/png,image/gif,image/webp,image/apng" hidden onChange={pick} />
      </div>

      <div className="tk-card">
        <label className="block">
          <span className="flex justify-between text-[15px]">透明度<span className="tk-sub">{Math.round(b.opacity * 100)}%</span></span>
          <input type="range" className="tk-range mt-2" min={30} max={100} value={Math.round(b.opacity * 100)} onChange={(e) => saveBall({ opacity: Number(e.target.value) / 100 })} />
        </label>
        <label className="mt-4 block">
          <span className="flex justify-between text-[15px]">大小<span className="tk-sub">{b.size} pt</span></span>
          <input type="range" className="tk-range mt-2" min={40} max={72} value={b.size} onChange={(e) => saveBall({ size: Number(e.target.value) })} />
        </label>
        <div className="mt-4 flex items-center justify-between">
          <span><span className="block text-[15px]">不用时自动变淡</span><span className="tk-sub">3 秒没碰就降到 40%</span></span>
          <button type="button" className={`tk-switch ${b.autoFade ? "on" : ""}`} aria-pressed={b.autoFade} onClick={() => saveBall({ autoFade: !b.autoFade })} />
        </div>
        <div className="mt-4 flex items-center justify-between">
          <span className="text-[15px]">显示悬浮球</span>
          <button type="button" className={`tk-switch ${b.enabled ? "on" : ""}`} aria-pressed={b.enabled} onClick={() => saveBall({ enabled: !b.enabled })} />
        </div>
      </div>
    </PageShell>
  );
}
