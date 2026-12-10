"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { changeStickers, downloadFile, exportStickers, libraryBytes, restoreStickers, useStickers, type StickerPreferences } from "@/lib/stickers";
import { haptic } from "@/lib/haptic";
import StickerNameManager from "./StickerNameManager";
import { useStore, CharName } from "@/lib/store";
import SettingsScreen from "../SettingsScreen";

const rates = [["off", "不用"], ["sometimes", "偶尔"], ["often", "常用"]] as const;

export default function StickerSettings() {
  const library = useStickers();
  const { toast } = useStore();
  const { preferences } = library;
  const restore = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const bytes = libraryBytes(library);
  function update(patch: Partial<StickerPreferences>) {
    void changeStickers((state) => ({ ...state, preferences: { ...state.preferences, ...patch } })).catch(() => toast("没有保存成功"));
  }
  async function transfer(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await action(); toast(done); }
    catch (e) { toast((e as Error).message || "操作失败"); }
    finally { setBusy(false); }
  }
  return <SettingsScreen title="表情">
    <div className="ep-settings">
      <section className="ep-page-card ep-surface ep-form">
        <div className="ep-settings-row"><strong>本机占用</strong><span>{library.stickers.length} 张 · {bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`}</span></div>
        <button type="button" className="ep-item" disabled={busy} onClick={() => void transfer(async () => downloadFile(await exportStickers(library), "echo-stickers.json"), "已生成表情包文件")}>导出表情包文件</button>
        <button type="button" className="ep-item" disabled={busy} onClick={() => restore.current?.click()}>从文件恢复</button>
        <input ref={restore} type="file" hidden accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void transfer(() => restoreStickers(file), "已恢复表情包"); }} />
        <label className="ep-settings-row ep-toggle">打字时推荐表情<input type="checkbox" role="switch" checked={preferences.recommendations} onChange={(e) => { haptic(); update({ recommendations: e.target.checked }); }} /></label>
      </section>
      <section className="ep-page-card ep-surface ep-form">
        {([["stickerRate", "表情包频率"], ["kaomojiRate", "颜文字频率"]] as const).map(([field, label]) =>
          <div className="ep-label" key={field}>{label}
            <div className="ep-segments" role="group" aria-label={label}>{rates.map(([id, title]) =>
              <button type="button" key={id} aria-pressed={preferences[field] === id} onClick={() => update({ [field]: id })}>{title}</button>)}</div>
          </div>)}
        <p className="ep-muted"><CharName /> 可以从开启「<CharName /> 可用」的分组里挑表情。</p>
      </section>
      <StickerNameManager />
      <Link className="ep-item" href="/settings/vision">识图用的接口和模型</Link>
    </div>
  </SettingsScreen>;
}
