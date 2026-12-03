"use client";

import { useRef, useState } from "react";
import { NativePage } from "@/components/NativePage";
import { OFFICIAL_LABEL } from "@/lib/presets";
import { changeStickers, downloadFile, exportStickers, libraryBytes, restoreStickers, useStickers, type StickerPreferences } from "@/lib/stickers";
import { connectionForPreset, currentConnection } from "@/lib/window-model";
import { useStore } from "@/lib/store";

const rates = [["off", "不用"], ["sometimes", "偶尔"], ["often", "常用"]] as const;

export default function StickerSettings() {
  const library = useStickers();
  const { settings, toast } = useStore();
  const { preferences } = library;
  const restore = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const bytes = libraryBytes(library);
  const connections = [
    ...Object.entries(OFFICIAL_LABEL).filter(([id]) => settings.officialKeyMasks[id]).map(([id, name]) => ({ id: "official:" + id, name, model: settings.provider === id ? settings.model : "" })),
    ...settings.presets.map(({ id, name, model }) => ({ id: "custom:" + id, name, model: model || "" })),
  ];
  const visionModels = [...new Set([
    connections.find((c) => c.id === preferences.visionConnection)?.model || "",
    ...settings.modelPresets.filter((p) => connectionForPreset(p) === preferences.visionConnection).map((p) => p.model),
    ...(preferences.visionConnection === currentConnection(settings) ? settings.models : []),
  ].filter(Boolean))];

  function update(patch: Partial<StickerPreferences>) {
    void changeStickers((state) => ({ ...state, preferences: { ...state.preferences, ...patch } })).catch(() => toast("没有保存成功"));
  }
  async function transfer(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await action(); toast(done); }
    catch (e) { toast((e as Error).message || "操作失败"); }
    finally { setBusy(false); }
  }
  return <NativePage title="表情" className="ep-settings">
    <section className="ep-page-card ep-surface ep-form">
      <div className="ep-settings-row"><strong>本机占用</strong><span>{library.stickers.length} 张 · {bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`}</span></div>
      <button type="button" className="ep-item" disabled={busy} onClick={() => void transfer(async () => downloadFile(await exportStickers(library), "echo-stickers.json"), "已生成表情包文件")}>导出表情包文件</button>
      <button type="button" className="ep-item" disabled={busy} onClick={() => restore.current?.click()}>从文件恢复</button>
      <input ref={restore} type="file" hidden accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void transfer(() => restoreStickers(file), "已恢复表情包"); }} />
      <label className="ep-settings-row ep-toggle">打字时推荐表情<input type="checkbox" role="switch" checked={preferences.recommendations} onChange={(e) => update({ recommendations: e.target.checked })} /></label>
    </section>
    <section className="ep-page-card ep-surface ep-form">
      {([["stickerRate", "表情包频率"], ["kaomojiRate", "颜文字频率"]] as const).map(([field, label]) =>
        <div className="ep-label" key={field}>{label}
          <div className="ep-segments" role="group" aria-label={label}>{rates.map(([id, title]) =>
            <button type="button" key={id} aria-pressed={preferences[field] === id} onClick={() => update({ [field]: id })}>{title}</button>)}</div>
        </div>)}
      <p className="ep-muted">echo 可以从开启「echo 可用」的分组里挑表情。</p>
    </section>
    <section className="ep-page-card ep-surface ep-form">
      <label className="ep-label">识图连接<select className="ep-field" value={preferences.visionConnection} onChange={(e) => {
        const visionConnection = e.target.value;
        update({ visionConnection, visionModel: "" });
      }}>
        <option value="">关闭识图</option>
        {preferences.visionConnection && !connections.some((c) => c.id === preferences.visionConnection) && <option value={preferences.visionConnection}>连接已不可用</option>}
        {connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      {preferences.visionConnection && <label className="ep-label">识图模型
        <input className="ep-field" list="echo-vision-models" placeholder="选择或输入模型" defaultValue={preferences.visionModel} key={preferences.visionConnection + preferences.visionModel} onBlur={(e) => {
          const visionModel = e.target.value.trim();
          if (visionModel !== preferences.visionModel) update({ visionModel });
        }} maxLength={200} />
        <datalist id="echo-vision-models">{visionModels.map((model) => <option key={model} value={model} />)}</datalist>
      </label>}
      <p className="ep-muted">开启后，首次发送时会把压缩图临时交给所选模型识别。需要已登录的 Echo 后端。</p>
    </section>
  </NativePage>;
}
