"use client";
// 模型预设：把「哪个连接 + 哪个模型 + 一句备注」存成一个名字，悬浮球里一点就换；每个预设可以测速
import { uid, type ModelPreset } from "@/lib/model";
import { useRef, useState } from "react";
import { NativePage, NativeSheet } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import { api } from "@/lib/api";
import { OFFICIAL_LABEL, sourceLabel } from "@/lib/presets";
import { applyModelPreset } from "@/lib/settings-sync";
import { useStore } from "@/lib/store";
import { fmtMs } from "@/lib/tokens";

type Draft = ModelPreset & { isNew?: boolean };
const conn = (p: Pick<ModelPreset, "mode" | "provider" | "presetId">) => (p.mode === "codex" ? "codex" : p.mode === "custom" ? `custom:${p.presetId}` : `official:${p.provider || "openai"}`);

export default function PresetsPage() {
  const { settings, set, toast } = useStore();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [testing, setTesting] = useState("");
  const [last, setLast] = useState<Record<string, { firstMs?: number; totalMs?: number; cps?: number; message?: string }>>({});
  const undo = useUndo();
  const [deleting, setDeleting] = useState<string[]>([]);
  const list = settings.modelPresets.filter(({ id }) => !deleting.includes(id));
  const latest = useRef(settings.modelPresets);
  latest.current = settings.modelPresets;
  const writes = useRef<Promise<void>>(Promise.resolve());

  function persist(change: (items: ModelPreset[]) => ModelPreset[]) {
    const write = writes.current.catch(() => {}).then(async () => {
      const cfg = await api.saveModelPresets(change(latest.current));
      latest.current = cfg.modelPresets ?? latest.current;
      set("settings", (current) => applyModelPreset(current, cfg));
    });
    writes.current = write;
    return write;
  }

  function startNew() {
    const mode = settings.apiMode;
    setEdit({
      id: uid().replace(/[^a-z0-9]/g, "").slice(0, 12), isNew: true, name: "", note: "", mode,
      provider: mode === "official" ? settings.provider : undefined,
      presetId: mode === "custom" ? settings.activePresetId : undefined,
      model: settings.model,
    });
  }

  async function save() {
    if (!edit) return;
    if (!edit.name.trim()) { toast("给它起个名字"); return; }
    const { isNew, ...p } = edit;
    try {
      await persist((items) => isNew ? [...items, p] : items.map((item) => item.id === p.id ? p : item));
      setEdit(null);
      toast("已保存");
    } catch (error) { toast((error as Error).message || "保存失败"); }
  }

  function remove(id: string) {
    setEdit(null);
    setDeleting((ids) => [...ids, id]);
    const release = () => setDeleting((ids) => ids.filter((key) => key !== id));
    undo.enqueue({
      label: "已删除模型预设", restore: release,
      commit: async () => { await persist((items) => items.filter((item) => item.id !== id)); release(); },
      onError: (e) => toast((e as Error).message || "删除失败"),
    });
  }
  async function use(id: string) {
    try { const cfg = await api.useModelPreset(id); set("settings", (s) => applyModelPreset(s, cfg)); toast("换好了"); } catch (e) { toast((e as Error).message || "没换成"); }
  }
  async function test(id: string) {
    setTesting(id);
    try {
      const r = await api.testModelPreset(id);
      setLast((m) => ({ ...m, [id]: r }));
      if (r.ok) {
        set("settings", (s) => ({ ...s, modelPresets: s.modelPresets.map((x) => (x.id === id ? { ...x, speed: { firstMs: r.firstMs || 0, totalMs: r.totalMs || 0, cps: r.cps || 0, at: Date.now() } } : x)) }));
      } else toast(r.message || "没测出来");
    } catch (e) {
      toast((e as Error).message || "没测出来");
    } finally {
      setTesting("");
    }
  }

  const options = [
    ...["openai", "anthropic", "deepseek"].map((p) => ({ v: `official:${p}`, l: `官方 · ${OFFICIAL_LABEL[p]}` })),
    ...settings.presets.map((p) => ({ v: `custom:${p.id}`, l: `自定义 · ${p.name}` })),
    { v: "codex", l: "Codex（ChatGPT 订阅）" },
  ];

  return (
    <NativePage title="模型预设" sub="保存常用的模型组合" back={typeof window !== "undefined" && new URLSearchParams(window.location.search).get("from") === "/settings/ball" ? "/settings/ball" : "/settings"} backLabel={typeof window !== "undefined" && new URLSearchParams(window.location.search).get("from") === "/settings/ball" ? "悬浮球" : "设置"} footer={undo.notice}>
      {list.length === 0 && <div className="tk-card tk-empty">还没有预设。把常用的「连接 + 模型」存下来，聊天时在悬浮球里一点就换</div>}
      {list.map((p) => {
        const on = p.id === settings.activeModelPresetId;
        const r = last[p.id] || p.speed;
        return (
          <div key={p.id} className="tk-card" data-active={on}>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[16px] font-semibold">{p.name} <span className="ml-1 text-[13px] font-normal text-[color:var(--tk-sub)]">{p.model || "默认模型"}</span></p>
                <p className="tk-sub mt-0.5">{sourceLabel(p, settings)}</p>
                {p.note && <p className="mt-1.5 text-[13px] text-[color:var(--tk-blue)]">备注：{p.note}</p>}
              </div>
              {on ? <span className="text-[12px] text-[color:var(--tk-blue)]">使用中</span>
                : <button type="button" className="tk-btn ghost"  onClick={() => use(p.id)}>用这个</button>}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[["首字", fmtMs(r?.firstMs)], ["完整回复", fmtMs(r?.totalMs)], ["速度", r?.cps ? `${r.cps} 字/秒` : "—"]].map(([k, v]) => (
                <div key={k} className="rounded-[12px] bg-[color:var(--ios-fill)] py-2">
                  <p className="tk-sub">{k}</p><p className="text-[14px] font-semibold tabular-nums">{v}</p>
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <button type="button" className="tk-btn flex-1"  disabled={!!testing || p.mode === "codex"} onClick={() => test(p.id)}>
                {testing === p.id ? "正在测…" : p.mode === "codex" ? "Codex 不测速" : r?.firstMs ? "再测一次" : "测速"}
              </button>
              <button type="button" className="tk-btn ghost"  onClick={() => setEdit({ ...p })}>编辑</button>
            </div>
          </div>
        );
      })}
      <button type="button" className="tk-btn ghost mb-6 w-full" onClick={startNew}>＋ 新建预设</button>

      {edit && (
        <NativeSheet title={edit.isNew ? "新建预设" : "编辑预设"} onClose={() => setEdit(null)}>
            <div className="ios-form">
              <label className="tk-sub">名字<input className="tk-input mt-1" maxLength={20} value={edit.name} placeholder="比如：日常" onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className="tk-sub">接口
                <select className="tk-input mt-1" value={conn(edit)} onChange={(e) => {
                  const v = e.target.value;
                  if (v === "codex") setEdit({ ...edit, mode: "codex", provider: undefined, presetId: undefined });
                  else if (v.startsWith("custom:")) setEdit({ ...edit, mode: "custom", presetId: v.slice(7), provider: undefined });
                  else setEdit({ ...edit, mode: "official", provider: v.slice(9), presetId: undefined });
                }}>
                  {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </select>
              </label>
              <label className="tk-sub">模型<input className="tk-input mt-1" list="mp-models" value={edit.model} placeholder="模型名" onChange={(e) => setEdit({ ...edit, model: e.target.value })} /></label>
              <datalist id="mp-models">{settings.models.map((m) => <option key={m} value={m} />)}</datalist>
              <label className="tk-sub">备注<textarea className="tk-input mt-1 py-2" rows={3} maxLength={120} value={edit.note} placeholder="比如：聊天主力，便宜；晚上会慢一点" onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></label>
              <div className="flex gap-2">
                {!edit.isNew && <button type="button" className="ios-text-button" onClick={() => remove(edit.id)}>删除</button>}
                <button type="button" className="tk-btn flex-1" onClick={save}>保存</button>
              </div>
            </div>
        </NativeSheet>
      )}
    </NativePage>
  );
}
