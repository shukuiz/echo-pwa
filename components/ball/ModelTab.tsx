"use client";

import { useEffect, useState } from "react";
import { api, type EchoSettings } from "@/lib/api";
import { OFFICIAL_LABEL, speedText } from "@/lib/presets";
import { useStore } from "@/lib/store";
import { applyChatConnection } from "@/lib/settings-sync";
import { availableWindowModel, connectionForPreset, currentConnection, globalModelPatch, setWindowModel, useWindowModel, type WindowModel } from "@/lib/window-model";
import { ExpressionIcon } from "@/components/chat/ExpressionIcons";
import { useHold } from "@/components/chat/useHold";

type Row = WindowModel & { note: string; speed: string };
type Group = { id: string; name: string; rows: Row[] };
const rowKey = ({ connection, model }: WindowModel) => JSON.stringify([connection, model]);
const pinKey = "echo-pinned-models";

export default function ModelTab() {
  const { settings, set, toast, chatWindowId } = useStore();
  const saved = useWindowModel(chatWindowId);
  const connection = currentConnection(settings);
  const chosen = availableWindowModel(saved, settings) || { connection, model: settings.model === "Codex 默认模型" ? "" : settings.model };
  const [config, setConfig] = useState<EchoSettings>();
  const [remote, setRemote] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState("");
  const [q, setQ] = useState("");
  const [pins, setPins] = useState<WindowModel[]>([]);
  useEffect(() => {
    api.getSettings().then(setConfig).catch(() => {});
    try {
      const list = JSON.parse(localStorage.getItem(pinKey) || "[]");
      if (Array.isArray(list)) setPins(list.filter((item) => typeof item?.connection === "string" && typeof item.model === "string"));
    } catch {}
  }, []);

  const groups: Group[] = [
    ...Object.entries(OFFICIAL_LABEL)
      .filter(([id]) => settings.officialKeyMasks[id] || connection === "official:" + id || settings.modelPresets.some((p) => p.mode === "official" && p.provider === id))
      .map(([id, name]) => ({ id: "official:" + id, name, rows: [], models: [config?.officialModels?.[id]] })),
    ...settings.presets.map((p) => ({ id: "custom:" + p.id, name: p.name, rows: [], models: [p.model] })),
    { id: "codex", name: "Codex", rows: [], models: [config?.codex?.model, ""] },
  ].map((group) => {
    const savedPresets = settings.modelPresets.filter((p) => connectionForPreset(p) === group.id);
    const models = new Set([
      ...group.models.filter((name): name is string => typeof name === "string" && (!!name || group.id === "codex")),
      ...savedPresets.map((p) => p.model),
      ...(group.id === connection ? [settings.model, ...settings.models] : []),
      ...(group.id === chosen.connection ? [chosen.model] : []),
      ...(remote[group.id] || []),
      ...pins.filter((item) => item.connection === group.id).map((item) => item.model),
    ]);
    models.delete("Codex 默认模型");
    const rows = [...models].filter((model) => model || group.id === "codex").map((model) => {
      const details = savedPresets.find((p) => p.model === model);
      return { connection: group.id, model, note: details?.note || "", speed: details ? speedText(details) : "" };
    });
    return { ...group, rows };
  });
  const query = q.trim().toLowerCase();
  const filtered = (rows: Row[]) => rows.filter((row) => `${row.model || "Codex 默认模型"} ${row.note}`.toLowerCase().includes(query));
  const all = filtered(groups.flatMap((g) => g.rows));
  const pinIds = new Set(pins.map(rowKey));
  const pinned = pins.flatMap((item) => { const row = all.find((candidate) => rowKey(candidate) === rowKey(item)); return row ? [row] : []; });
  function togglePin({ model, connection }: Row) {
    const item = { model, connection };
    const id = rowKey(item);
    setPins((previous) => {
      const next = previous.some((x) => rowKey(x) === id) ? previous.filter((x) => rowKey(x) !== id) : [item, ...previous];
      try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch {}
      return next;
    });
  }
  async function load(group: Group) {
    if (loading) return;
    setLoading(group.id);
    try {
      let models: string[];
      if (group.id === "codex") models = (await api.codexModels()).models.map((m) => m.id);
      else {
        const [kind, id] = group.id.split(":");
        const preset = settings.presets.find((p) => p.id === id);
        models = (await api.listChatModels(kind === "custom" ? { provider: kind, presetId: id, url: preset?.url } : { provider: id })).models;
      }
      setRemote((prev) => ({ ...prev, [group.id]: models }));
    } catch (e) { toast((e as Error).message || "读不到模型"); }
    finally { setLoading(""); }
  }
  const row = (item: Row, pinnedRow = false) => <ModelRow key={rowKey(item)} row={item} pinned={pinnedRow}
    active={rowKey(item) === rowKey(chosen)} pin={() => togglePin(item)} select={() => {
      const choice = { model: item.model, connection: item.connection };
      setWindowModel(chatWindowId, choice);
      toast(`已切到 ${item.model || "Codex 默认模型"}`);
      api.saveSettings(globalModelPatch(choice)).then((cfg) => set("settings", (s) => applyChatConnection(s, cfg))).catch(() => {});
    }} />;
  return <div className="ep-models">
    <label className="ep-search"><ExpressionIcon name="search" size={17} /><input type="search" aria-label="搜索模型" placeholder="搜索模型名或备注" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    {pinned.length > 0 && <section><h3>常用</h3>{pinned.map((r) => row(r, true))}</section>}
    {groups.map((group) => {
      const items = filtered(group.rows).filter((item) => !pinIds.has(rowKey(item)));
      if (query && !items.length) return null;
      return <details key={group.id + (query ? "-search" : "")} open={query ? true : undefined} ref={(el) => {
        if (el && !query && !el.dataset.initialized) { el.open = group.id === chosen.connection; el.dataset.initialized = "true"; }
      }}>
        <summary>{group.name}<ExpressionIcon name="chevron" size={17} /></summary>
        {items.map((r) => row(r))}
        {!query && !remote[group.id] && <button className="ep-model-load" type="button" disabled={!!loading} onClick={() => void load(group)}>{loading === group.id ? "正在读取…" : "读取连接的模型"}</button>}
      </details>;
    })}
    {query && !all.length && <p className="ep-empty">没有匹配的模型</p>}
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
