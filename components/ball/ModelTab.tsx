"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { OFFICIAL_LABEL, speedText } from "@/lib/presets";
import { useStore } from "@/lib/store";
import { applyChatConnection } from "@/lib/settings-sync";
import { connectionForPreset, currentConnection, globalModelPatch, setWindowModel, useWindowModel, type WindowModel } from "@/lib/window-model";
import { ExpressionIcon } from "@/components/chat/ExpressionIcons";
import { useHold } from "@/components/chat/useHold";

type Row = WindowModel & { note: string; speed: string };
const rowKey = ({ connection, model }: WindowModel) => JSON.stringify([connection, model]);
const pinKey = "echo-pinned-models";

export default function ModelTab() {
  const { settings } = useStore();
  const connection = currentConnection(settings);
  const url = settings.presets.find(p => "custom:" + p.id === connection)?.url;
  return <ConnectionModels key={JSON.stringify([connection, url])} />;
}

function ConnectionModels() {
  const { settings, set, toast, chatWindowId } = useStore();
  const saved = useWindowModel(chatWindowId);
  const connection = currentConnection(settings);
  const [remote, setRemote] = useState<string[]>();
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [pins, setPins] = useState<WindowModel[]>([]);
  useEffect(() => {
    try {
      const list = JSON.parse(localStorage.getItem(pinKey) || "[]");
      if (Array.isArray(list)) setPins(list.filter((item) => typeof item?.connection === "string" && typeof item.model === "string"));
    } catch {}
  }, []);

  const custom = settings.presets.find(p => "custom:" + p.id === connection);
  const name = custom?.name || (connection === "codex" ? "Codex" : OFFICIAL_LABEL[settings.provider] || settings.provider);
  const presets = settings.modelPresets.filter(p => connectionForPreset(p) === connection);
  const models = new Set([settings.model, custom?.model, ...presets.map(p => p.model), ...(remote ?? [])]);
  if (connection === "codex") models.add("");
  models.delete("Codex 默认模型");
  const activeModel = saved?.connection === connection && models.has(saved.model) ? saved.model
    : settings.model === "Codex 默认模型" ? "" : settings.model;
  const query = q.trim().toLowerCase();
  const rows = [...models].filter((model): model is string => typeof model === "string" && (!!model || connection === "codex"))
    .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }))
    .map(model => {
      const preset = presets.find(p => p.model === model);
      return { connection, model, note: preset?.note || "", speed: preset ? speedText(preset) : "" };
    }).filter(row => `${row.model || "Codex 默认模型"} ${row.note}`.toLowerCase().includes(query));
  const pinIds = new Set(pins.map(rowKey));
  const pinned = rows.filter(item => pinIds.has(rowKey(item)));
  const items = rows.filter(item => !pinIds.has(rowKey(item)));
  function togglePin({ model, connection }: Row) {
    const item = { model, connection };
    const id = rowKey(item);
    setPins((previous) => {
      const next = previous.some((x) => rowKey(x) === id) ? previous.filter((x) => rowKey(x) !== id) : [item, ...previous];
      try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch {}
      return next;
    });
  }
  async function load() {
    if (loading) return;
    setLoading(true);
    try {
      let models: string[];
      if (connection === "codex") models = (await api.codexModels()).models.map((m) => m.id);
      else {
        const [kind, id] = connection.split(":");
        models = (await api.listChatModels(kind === "custom" ? { provider: kind, presetId: id, url: custom?.url } : { provider: id })).models;
      }
      setRemote(models);
    } catch (e) { toast((e as Error).message || "读不到模型"); }
    finally { setLoading(false); }
  }
  const row = (item: Row, pinnedRow = false) => <ModelRow key={rowKey(item)} row={item} pinned={pinnedRow}
    active={item.model === activeModel} pin={() => togglePin(item)} select={() => {
      const choice = { model: item.model, connection: item.connection };
      setWindowModel(chatWindowId, choice);
      toast(`已切到 ${item.model || "Codex 默认模型"}`);
      api.saveSettings(globalModelPatch(choice)).then((cfg) => set("settings", (s) => applyChatConnection(s, cfg))).catch(() => {});
    }} />;
  return <div className="ep-models">
    <label className="ep-search"><ExpressionIcon name="search" size={17} /><input type="search" aria-label="搜索模型" placeholder="搜索模型名或备注" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    {pinned.length > 0 && <section><h3>常用</h3>{pinned.map((r) => row(r, true))}</section>}
    {(!query || !!items.length) && <details key={query ? "search" : connection} open>
      <summary>{name}<ExpressionIcon name="chevron" size={17} /></summary>
      {items.map(r => row(r))}
      {!query && !remote && <button className="ep-model-load" type="button" disabled={loading} onClick={() => void load()}>{loading ? "正在读取…" : "读取连接的模型"}</button>}
    </details>}
    {query && !rows.length && <p className="ep-empty">没有匹配的模型</p>}
  </div>;
}

function ModelRow({ row, pinned, active, pin, select }: { row: Row; pinned: boolean; active: boolean; pin: () => void; select: () => void }) {
  const { held, handlers } = useHold({ onHold: pin });
  return <div className="ep-model-row" data-pinned={pinned || undefined}>
    <button className="ep-model-select" type="button" aria-pressed={active} {...handlers}
      onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); pin(); } }}
      onClick={() => { if (!held.current) select(); held.current = false; }}>
      <span><strong>{row.model || "Codex 默认模型"}</strong>{row.note && <small>{row.note}</small>}</span>
      {row.speed && <small>{row.speed}</small>}{active && <ExpressionIcon name="check" size={18} />}
    </button>
  </div>;
}
