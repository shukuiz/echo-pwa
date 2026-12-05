"use client";

import { useState, type FormEvent } from "react";
import { SettingsDrawer } from "@/components/Chrome";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { configuredVision, requestVision, type VisionModel } from "@/lib/vision";
import { saveVision, useStickers } from "@/lib/stickers";
import { connectionForPreset, currentConnection } from "@/lib/window-model";

type Connection = { id: string; name: string; model: string };

function testImage() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法生成测试图片");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#e94d87";
  ctx.beginPath();
  ctx.moveTo(64, 106);
  ctx.bezierCurveTo(14, 71, 10, 46, 29, 32);
  ctx.bezierCurveTo(44, 21, 59, 29, 64, 42);
  ctx.bezierCurveTo(69, 29, 84, 21, 99, 32);
  ctx.bezierCurveTo(118, 46, 114, 71, 64, 106);
  ctx.fill();
  return canvas.toDataURL("image/jpeg", 0.9);
}

export default function VisionSettings({ connections }: { connections: Connection[] }) {
  const { vision } = useStickers();
  const { settings } = useStore();
  const [draft, setDraft] = useState<VisionModel>();
  const [busy, setBusy] = useState<"save" | "test">();
  const [status, setStatus] = useState("");
  const selection = draft || vision;
  const connection = connections.find(({ id }) => id === selection.connection);
  const models = [...new Set([
    connection?.model,
    ...settings.modelPresets.filter((preset) => connectionForPreset(preset) === selection.connection).map((preset) => preset.model),
    ...(selection.connection === currentConnection(settings) ? settings.models : []),
  ].filter(Boolean))];

  function update(next: VisionModel) { setDraft(next); setStatus(""); }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("save");
    try {
      await saveVision(selection);
      setDraft(undefined);
      setStatus("识图设置已保存");
    } catch { setStatus("没保存成功，点一下再试"); }
    finally { setBusy(undefined); }
  }

  async function test() {
    setBusy("test");
    setStatus("");
    try {
      const image = testImage();
      const result = await requestVision(() => api.recognizeVisionSticker(selection.connection, selection.model.trim(), image));
      setStatus(`测试图是一颗粉色爱心，模型看成了「${result.name}」（${result.tags.join("、")}）。`);
    } catch { setStatus("没通过看图测试，检查连接和模型后再试呀"); }
    finally { setBusy(undefined); }
  }

  return <div id="vision">
    <SettingsDrawer title="识图">
      <form onSubmit={(event) => void save(event)} className="space-y-3">
        <p className="text-sm text-mute">选识图用的接口和模型。表情第一次收发时会用它补名字或标签。</p>
        <label className="block text-sm">识图接口
          <select className="field mt-1" value={selection.connection} disabled={!!busy} onChange={(event) => {
            const id = event.target.value;
            update({ connection: id, model: connections.find((item) => item.id === id)?.model || "" });
          }}>
            <option value="">临时使用当前聊天接口和模型</option>
            {selection.connection && !connection && <option value={selection.connection}>原连接暂不可用</option>}
            {connections.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        {selection.connection && <label className="block text-sm">识图模型
          <input className="field mt-1" value={selection.model} maxLength={200} list="echo-vision-models" disabled={!!busy}
            placeholder="选择或输入模型名" onChange={(event) => update({ ...selection, model: event.target.value })} />
          <datalist id="echo-vision-models">{models.map((model) => <option key={model} value={model} />)}</datalist>
        </label>}
        {!selection.connection && <p className="text-sm text-mute">可以在上面的「聊天连接」添加支持图片的接口，再来这里选择。</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary min-h-11 px-4" disabled={!draft || !!busy || Boolean(selection.connection && (!connection || !selection.model.trim()))}>
            {busy === "save" ? "保存中…" : "保存"}
          </button>
          <button type="button" className="btn-ghost min-h-11 px-4" disabled={!!busy || !connection || !configuredVision({ ...selection, model: selection.model.trim() })}
            onClick={() => void test()}>{busy === "test" ? "正在看图…" : "测试能不能看图"}</button>
        </div>
        <p role="status" className="text-sm text-mute empty:hidden">{status}</p>
      </form>
    </SettingsDrawer>
  </div>;
}
