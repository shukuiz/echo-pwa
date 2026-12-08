"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { NativePage, NativeSegments, NativeSheet, NativeSwitch } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { api } from "@/lib/api";
import { chatInput } from "@/lib/chat-input";
import { pendingUserMessages } from "@/lib/chat-send";
import { uid, type Msg } from "@/lib/model";
import { expressionContext, readyStickerLibrary } from "@/lib/stickers";
import {
  effectivePromptPreset, hasChangingMacro, isCustomEntry, presetCacheKey, presetRoleLabels, unusedPresetName,
  type BuiltinPresetInfo, type CustomPresetEntry, type PresetEntry, type PresetPreview, type PresetSection, type PromptPreset, type PromptPresetState,
} from "@/lib/prompt-preset";
import { useStore } from "@/lib/store";
import { availableWindowModel, currentConnection, useWindowModel } from "@/lib/window-model";
import "./preset.css";

const sections = [
  { value: "opening", label: "开头" },
  { value: "tail", label: "末尾" },
] as const;
const roles = [
  { value: "system", label: "系统" },
  { value: "user", label: "她" },
  { value: "assistant", label: "祂" },
] as const;
const messageSources: Record<string, string> = {
  $history: "聊天记录", $latest: "你最新的消息", $codexInstructions: "Codex 线程说明", $stickerHistory: "之前发过的表情",
};
const warning = "开头条目里用了会变的宏，会让缓存失效，建议挪到末尾。";
const newEntry = (): CustomPresetEntry => ({
  id: uid(), name: "", content: "", section: "opening", role: "system", enabled: true,
});

type Screen = { kind: "manage" | "new" | "import" | "preview" }
  | { kind: "rename" | "bind" | "export" | "delete"; preset: PromptPreset }
  | { kind: "edit"; entry: CustomPresetEntry }
  | { kind: "builtin"; info: BuiltinPresetInfo; enabled: boolean };

export default function PresetPage() {
  const { settings, messages, chatWindowId } = useStore();
  const localWindow = useWindowModel(chatWindowId);
  const model = availableWindowModel(localWindow, settings);
  const connection = model?.connection ?? currentConnection(settings);
  const connections = [
    { id: "official:openai", name: "OpenAI" }, { id: "official:anthropic", name: "Anthropic" },
    { id: "official:deepseek", name: "DeepSeek" }, { id: "codex", name: "Codex" },
    ...settings.presets.map(item => ({ id: "custom:" + item.id, name: item.name })),
  ];
  const connectionNames = new Map(connections.map(item => [item.id, item.name]));
  const [data, setData] = useState<PromptPresetState | null>(null);
  const [online, setOnline] = useState(false);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<{ key: string; preview: PresetPreview }>();
  const saving = useRef(false);
  const effective = effectivePromptPreset(data, connection);
  const current = data?.presets.find(item => item.id === editId) ?? effective;
  const following = current?.id === effective?.id && !!current?.connections.includes(connection);
  const catalog = data?.catalog;
  const builtinEntries = catalog?.map(({ id, section }) => ({ id, section, enabled: true })) ?? [];
  const builtinInfo = new Map(catalog?.map(info => [info.id, info]));
  const entries = current?.entries ?? builtinEntries;
  const follows = (preset: PromptPreset) => preset.connections.length
    ? preset.connections.map(id => connectionNames.get(id) ?? "已移除的接口").join("、") : "未绑定";
  const changing = entries.some(entry => entry.enabled && hasChangingMacro(entry));
  const previewModel = model?.model ?? settings.model;
  const previewConnection = model?.connection;
  const summaryKey = `${data?.revision}:${connection}:${previewModel}`;
  const summaryBlocks = summary?.key === summaryKey ? summary.preview.builtins : undefined;
  const openingChars = summaryBlocks && entries.reduce((count, entry) => (
    entry.enabled && entry.section === "opening" ? count + (isCustomEntry(entry) ? entry.content : summaryBlocks[entry.id] ?? "").length : count
  ), 0);

  function sync(snapshot: PromptPresetState) {
    setData(snapshot);
    try { localStorage.setItem(presetCacheKey, JSON.stringify(snapshot)); } catch {}
  }

  useEffect(() => {
    // 不先显示本机存的旧预设：等服务器的最新一份（加载时是骨架屏）
    let alive = true;
    api.getPromptPresets().then(snapshot => {
      if (alive) { sync(snapshot); setOnline(true); }
    }).catch(() => { if (alive) setError("连上新版后端后，就能使用和同步预设。"); });

    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!online) return;
    let alive = true;
    // 本轮预览只用来算字数，延后到首屏画完、空闲时再取，不和预设列表抢网络
    const run = () => api.previewPromptPreset({ model: previewModel, modelConnection: previewConnection, messages: [{ role: "user", text: "你现在在做什么？" }] })
      .then(value => { if (alive) setSummary({ key: summaryKey, preview: value }); }).catch(() => {});
    const timer = window.setTimeout(() => { if (alive) void run(); }, 800);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [online, summaryKey, previewModel, previewConnection]);

  const closedAt = useRef(0);
  const fromManage = useRef(false);
  function open(next: Screen | null) {
    // 刚关上面板的那一下点击不再打开新面板，免得叉号正下方的「新条目」被连带点到
    if (next && !screen && Date.now() - closedAt.current < 450) return;
    if (!next) closedAt.current = Date.now();
    // 只有从「我的预设」里点进来的面板，关上才回到「我的预设」；其他直接关掉
    fromManage.current = !!next && screen?.kind === "manage" && next.kind !== "manage";
    setError("");
    setMenu(null);
    setScreen(next);
  }

  async function write(task: () => Promise<PromptPresetState>, success?: () => void) {
    if (!online || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try { sync(await task()); success?.(); }
    catch (cause) {
      if ((cause as { status?: number }).status === 409) {
        try { sync(await api.getPromptPresets()); open(screen?.kind === "edit" ? null : { kind: "manage" }); } catch {}
      }
      setError((cause as Error).message.replace(/echo/gi, ""));
    } finally { setBusy(false); saving.current = false; }
  }

  function save(patch: Partial<PromptPresetState>, success?: () => void) {
    if (data) void write(() => api.savePromptPresets({ ...data, ...patch }), success);
  }

  function update(preset: PromptPreset, patch: Partial<PromptPreset>, success?: () => void) {
    if (data) save({ presets: data.presets.map(item => item.id === preset.id ? { ...item, ...patch } : item) }, success);
  }

  function reorder(from: string, to: string) {
    if (!current || from === to) return;
    const ordered = [...current.entries];
    const source = ordered.findIndex(entry => entry.id === from);
    const target = ordered.findIndex(entry => entry.id === to);
    if (!ordered[source] || !ordered[target] || ordered[source].section !== ordered[target].section) return;
    const [entry] = ordered.splice(source, 1);
    ordered.splice(target, 0, entry);
    update(current, { entries: ordered });
  }

  function saveEntry(entry: CustomPresetEntry) {
    if (!current) return;
    const old = current.entries.find(item => item.id === entry.id);
    const named = { ...entry, name: entry.name.trim() };
    const next = current.entries.filter(item => item.id !== entry.id);
    if (old?.section === entry.section) next.splice(current.entries.indexOf(old), 0, named);
    else {
      const first = entry.section === "opening" ? next.findIndex(item => item.id === "manual") + 1
        : next.findIndex(item => item.section === "tail");
      let insert = first < 0 ? next.length : first;
      while (next[insert]?.section === entry.section && isCustomEntry(next[insert])) insert++;
      next.splice(insert, 0, named);
    }
    update(current, { entries: next }, () => open(null));
  }

  const visibleError = error && <p className="preset-warning" role="alert">{error}</p>;
  const backToManage = () => open({ kind: "manage" });
  const close = () => {
    if (busy) return;
    if (screen && fromManage.current && !["manage", "edit", "preview", "builtin"].includes(screen.kind)) backToManage();
    else open(null);
  };
  const [previewText, setPreviewText] = useState("");
  const [preview, setPreview] = useState<PresetPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  async function showPreview(value: string) {
    setPreviewBusy(true);
    setPreview(null);
    setError("");
    try {
      const history = messages.filter(message => !message.room);
      const text = value.trim();
      const sample = text || (history.some(message => message.role === "user") ? "" : "你现在在做什么？");
      if (sample) history.push({ id: uid(), role: "user", text: sample, at: Date.now(), status: "done" } satisfies Msg);
      const pending = sample ? [] : pendingUserMessages(history);
      const library = await readyStickerLibrary();
      const input = await chatInput(history, pending, !!pending.length, library);
      setPreview(await api.previewPromptPreset({
        model: previewModel, modelConnection: previewConnection, messages: input, expressions: expressionContext(library),
      }));
    } catch (cause) { setError((cause as Error).message.replace(/echo/gi, "")); }
    finally { setPreviewBusy(false); }
  }

  return <NativePage title="预设" className="preset-page" right={<>
    <button className="preset-pill" disabled={!online || !!editId || previewBusy} onClick={() => {
      open({ kind: "preview" }); void showPreview(previewText);
    }}>预览发送</button>
    <button className="preset-pill preset-primary" disabled={!online || busy} onClick={() => {
      open(current ? { kind: "edit", entry: newEntry() } : { kind: "new" });
    }}>＋ 新条目</button>
  </>}>
    <div className="preset-current">
      <div>
        <strong>{current?.name ?? (data ? "未启用预设" : "正在读取预设")}</strong>
        <small>{editId && current?.id !== effective?.id ? "正在编辑这套预设" : following
          ? `跟随接口 · ${connectionNames.get(connection) ?? connection}`
          : current ? `跟随接口 · ${follows(current)}` : "聊天沿用原有设置"}</small>
      </div>
      {editId ? <button onClick={() => setEditId(null)}>返回当前</button>
        : <button disabled={!data} onClick={backToManage}>切换 <GIcon n="right" s={12} /></button>}
    </div>
    <div className="preset-cache ios-group">
      <i className={changing ? "changing" : ""} />
      <div><strong>{changing ? "开头每轮可能变化" : "缓存友好"}</strong>
        <small>开头条目 {openingChars === undefined ? "字数待同步" : `${openingChars.toLocaleString("zh-CN")} 字`} · {changing ? "可能重新缓存" : "每轮不变 · 可复用前缀"}</small></div>
    </div>
    {changing && <p className="preset-warning">{warning}</p>}
    {!screen && visibleError}

    {sections.map(({ value, label }, index) => <div key={value}>
      {!!index && <>
        <h2 className="preset-section">聊天记录</h2>
        <div className="preset-history">这里是你们的聊天记录</div>
        <p className="preset-help">使用 Serein 网关时，记忆和续接由网关通过 /resume 锚点注入，这里看不到，也改不了。</p>
      </>}
      <h2 className="preset-section">{label}<span className={index || changing ? "preset-tag warm" : "preset-tag"}>
        {index ? "每轮会变 · 不缓存" : changing ? "含会变的内容" : "固定 · 能缓存"}</span></h2>
      <div className="ios-group preset-list">
        {entries.filter(entry => entry.section === value).map((entry, i, group) =>
          <EntryRow key={entry.id} entry={entry} info={builtinInfo.get(entry.id)} locked={!online || busy || !current} group={group} index={i}
            onEdit={() => {
              const info = builtinInfo.get(entry.id);
              if (isCustomEntry(entry)) open({ kind: "edit", entry });
              else if (info) {
                open({ kind: "builtin", info, enabled: entry.enabled });
                if (online) void showPreview(previewText);
              }
            }} onMove={reorder} onToggle={enabled => {
              if (current) update(current, { entries: current.entries.map(item => item.id === entry.id ? { ...item, enabled } : item) });
            }} />)}
      </div>
    </div>)}

    {screen?.kind === "manage" && <NativeSheet title="我的预设" onClose={close}>
      <div className="preset-manage-actions">
        <button onClick={() => open({ kind: "new" })} disabled={!online}><GIcon n="plus" s={23} />新建</button>
        <button onClick={() => open({ kind: "import" })} disabled={!online}><GIcon n="download" s={23} />导入</button>
        <button onClick={() => current && open({ kind: "export", preset: current })} disabled={!online || !current}><GIcon n="upload" s={23} />导出</button>
      </div>
      <p className="preset-help">可以选文件或粘贴文字导入。导出后，换手机也能带走。</p>
      <h3 className="preset-section">点一下切换</h3>
      <div className="ios-group">
        <div className="ios-row preset-choice">
          <button disabled={!online || busy} onClick={() => save({ selectedId: null }, () => open(null))}>不启用预设</button>
          {!data?.selectedId && <span className="preset-check" aria-label="已选择"><GIcon n="check" s={15} /></span>}
        </div>
        {data?.presets.map(preset => <div key={preset.id} className="ios-row preset-choice">
          <button disabled={!online || busy} onClick={() => save({ selectedId: preset.id }, () => open(null))}>
            {preset.name}<small>{preset.entries.filter(isCustomEntry).length} 条 · {follows(preset)}</small>
          </button>
          {(preset.id === effective?.id || preset.id === data.selectedId) &&
            <span className="preset-check" aria-label={preset.id === effective?.id ? "正在使用" : "手动选择"}><GIcon n="check" s={15} /></span>}
          <button className="preset-more" aria-label={`${preset.name}的菜单`} aria-expanded={menu === preset.id} disabled={!online || busy}
            onClick={() => setMenu(menu === preset.id ? null : preset.id)}>···</button>
          {menu === preset.id && <div className="preset-menu">
            <button onClick={() => { setEditId(preset.id === effective?.id ? null : preset.id); open(null); }}>编辑条目</button>
            <button onClick={() => open({ kind: "rename", preset })}>重命名</button>
            <button onClick={() => save({ presets: [...data.presets, {
              ...preset, id: uid(), name: unusedPresetName(preset.name, data.presets), connections: [],
            }] }, backToManage)}>复制一份</button>
            <button onClick={() => open({ kind: "bind", preset })}>跟随接口</button>
            <button onClick={() => open({ kind: "export", preset })}>导出这套</button>
            <button className="preset-danger" onClick={() => open({ kind: "delete", preset })}>删除</button>
          </div>}
        </div>)}
      </div>
      {connections.some(item => effective?.connections.includes(item.id) && item.id === connection) &&
        <p className="preset-help">当前接口绑定了「{effective?.name}」，会优先使用它。想停用，可以先解除绑定。</p>}
      {!online && <p className="preset-help">正在查看本机缓存。连上后端后可以修改。</p>}
      {visibleError}
    </NativeSheet>}

    {(screen?.kind === "new" || screen?.kind === "rename") && <NameSheet
      initial={screen.kind === "rename" ? screen.preset.name : ""} busy={busy} onClose={close}
      title={screen.kind === "rename" ? "重命名" : "新建预设"} error={visibleError} onSave={name => {
        if (!data) return;
        if (screen.kind === "rename") update(screen.preset, { name }, backToManage);
        else {
          const id = uid();
          save({ presets: [...data.presets, { id, name, entries: builtinEntries, connections: [] }] }, () => {
            setEditId(id); open({ kind: "edit", entry: newEntry() });
          });
        }
      }} />}

    {screen?.kind === "edit" && <EntrySheet initial={screen.entry} busy={busy || !online} onClose={close} onSave={saveEntry}
      onDelete={current && current.entries.some(item => item.id === screen.entry.id) ? () => update(current, {
        entries: current.entries.filter(item => item.id !== screen.entry.id),
      }, () => open(null)) : undefined} error={visibleError} />}

    {screen?.kind === "builtin" && <NativeSheet title={screen.info.name} onClose={close}>
      <p className="preset-help">{screen.info.source} · 内置 · 只读</p>
      {!screen.enabled && <p className="preset-help">这套预设已关闭此项。</p>}
      {previewBusy ? <p className="preset-help" role="status">正在读取本轮内容…</p>
        : <pre className="preset-builtin-text">{preview?.builtins?.[screen.info.id] || summaryBlocks?.[screen.info.id] || "本轮没有这段内容。"}</pre>}
      {visibleError}
    </NativeSheet>}

    {screen?.kind === "bind" && <BindingSheet preset={screen.preset} busy={busy} onClose={close} error={visibleError} connections={connections}
      owner={id => data?.presets.find(item => item.id !== screen.preset.id && item.connections.includes(id))?.name}
      onSave={ids => {
        const presetId = screen.preset.id;
        save({ presets: data?.presets.map(item => ({ ...item, connections: item.id === presetId
          ? ids : item.connections.filter(id => !ids.includes(id)) })) }, backToManage);
      }} />}

    {screen?.kind === "import" && <ImportSheet busy={busy} onClose={close} error={visibleError}
      onImport={text => { if (data) void write(() => api.importPromptPreset(data.revision, text), backToManage); }} />}
    {screen?.kind === "export" && <ExportSheet preset={screen.preset} onClose={close} />}
    {screen?.kind === "delete" && <NativeSheet title="删除预设" onClose={close}>
      <p>要删除「{screen.preset.name}」吗？</p>{visibleError}
      <div className="preset-actions"><button onClick={close} disabled={busy}>取消</button>
        <button className="preset-danger" disabled={busy} onClick={() => save({
          presets: data?.presets.filter(item => item.id !== screen.preset.id),
          selectedId: data?.selectedId === screen.preset.id ? null : data?.selectedId,
        }, backToManage)}>删除</button></div>
    </NativeSheet>}

    {screen?.kind === "preview" && <NativeSheet title="预览发送" onClose={close}>
      <form className="preset-preview-form" onSubmit={event => { event.preventDefault(); void showPreview(previewText); }}>
        <input className="ios-field" aria-label="这一轮你想说的话" placeholder="这一轮你想说的话" value={previewText} onChange={event => setPreviewText(event.target.value)} />
        <button className="preset-pill preset-primary" disabled={previewBusy}>刷新</button>
      </form>
      <p className="preset-help">留空时沿用最近一轮。还没聊过时会用一句示例。预览不会发送或保存消息。</p>
      {previewBusy && <p role="status" className="preset-help">正在拼接…</p>}
      {visibleError}
      {preview && <div className="preset-preview">
        {preview.innerVoice?.requested && <p className="preset-help">
          {preview.innerVoice.included ? "本轮会发送心声提示词。" : "心声已开启。这套预设需要启用「思考设置」条目。"}
        </p>}
        {preview.innerVoice?.requested && !preview.innerVoice.included && effective && <button type="button" className="preset-pill" disabled={busy}
          onClick={() => update(effective, {
            entries: effective.entries.some(entry => entry.id === "cot")
              ? effective.entries.map(entry => entry.id === "cot" ? { ...entry, enabled: true } : entry)
              : [...effective.entries, { id: "cot", section: "opening", enabled: true }],
          }, () => void showPreview(previewText))}>启用思考设置条目</button>}
        {preview.channel === "codex" && <p className="preset-help">这里显示交给 Codex 的说明和本轮输入。常驻线程里的历史由 Codex 管理。</p>}
        {preview.messages.map((item, index) => <article className="ios-group" key={index}>
          <header><strong>{presetRoleLabels[item.role]}</strong>{index < preview.openingCount
            && <span className={changing ? "preset-tag warm" : "preset-tag"}>{changing ? "开头 · 含会变的内容" : "开头 · 可缓存"}</span>}</header>
          <p className="preset-help">{preview.sources?.[index]?.map(id => messageSources[id] ?? builtinInfo.get(id)?.name
            ?? [...preview.sections.opening, ...preview.sections.tail].find(part => part.id === id)?.name).filter(Boolean).join(" · ")}</p>
          <pre>{typeof item.content === "string" ? item.content : item.content.map(part => part.text ?? "【图片】").join("\n")}</pre>
        </article>)}
        <details>
          <summary>逐条看来源和正文</summary>
          {sections.map(({ value, label }) => <section key={value}>
            <h3 className="preset-section">{label}<span className={value === "tail" || changing ? "preset-tag warm" : "preset-tag"}>
              {value === "tail" ? "本轮 · 不缓存" : changing ? "含会变的内容" : "开头 · 可缓存"}</span></h3>
            {preview.sections?.[value].filter(part => part.enabled).map(part => <article className="ios-group" key={part.id}>
              <header><strong>{part.name ?? builtinInfo.get(part.id)?.name}</strong><span className="preset-role">{presetRoleLabels[part.role]}</span></header>
              <pre>{part.content}</pre>
            </article>)}
          </section>)}
        </details>
      </div>}
    </NativeSheet>}
  </NativePage>;
}

function EntryRow({ entry, info, group, index, locked, onEdit, onMove, onToggle }: {
  entry: PresetEntry; info?: BuiltinPresetInfo; group: PresetEntry[]; index: number; locked: boolean;
  onEdit: () => void; onMove: (from: string, to: string) => void; onToggle: (enabled: boolean) => void;
}) {
  const name = entry.name ?? info?.name ?? "";
  const [over, setOver] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const pointer = useRef<number | null>(null);
  function target(event: PointerEvent<HTMLButtonElement>) {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-preset-entry]");
    return group.findIndex(item => item.id === row?.dataset.presetEntry);
  }
  function clear() {
    pointer.current = null;
    setDragging(false);
    setOver(undefined);
  }
  useEffect(() => {
    if (!over || over === entry.id) return;
    const row = document.querySelector<HTMLElement>(`[data-preset-entry="${over}"]`);
    row?.setAttribute("data-drop", "true");
    return () => row?.removeAttribute("data-drop");
  }, [over, entry.id]);
  return <div className="ios-row preset-entry" data-preset-entry={entry.id} data-off={!entry.enabled}>
    <button className="preset-drag" aria-label={`排序：${name}，也可用上下方向键`} disabled={locked || group.length < 2}
      data-dragging={dragging}
      onKeyDown={event => {
        const offset = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (!offset) return;
        event.preventDefault();
        if (group[index + offset]) onMove(entry.id, group[index + offset].id);
      }}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointer.current = event.pointerId;
        setDragging(true);
      }}
      onPointerMove={event => {
        if (pointer.current !== event.pointerId) return;
        const next = target(event);
        if (next >= 0) setOver(group[next].id);
        if (event.clientY < 68) window.scrollBy(0, -14);
        if (event.clientY > window.innerHeight - 50) window.scrollBy(0, 14);
      }}
      onPointerUp={event => {
        if (pointer.current !== event.pointerId) return;
        const next = target(event);
        if (next >= 0) onMove(entry.id, group[next].id);
        clear();
      }} onLostPointerCapture={clear} onPointerCancel={clear}>⋮⋮</button>
    <button className="preset-entry-name" onClick={onEdit} disabled={isCustomEntry(entry) && locked}>
      {name}
      {!isCustomEntry(entry) && entry.id === "manual" && <small>来自角色设定</small>}
    </button>
    <span className="preset-role">{isCustomEntry(entry) ? presetRoleLabels[entry.role] : "内置"}</span>
    <NativeSwitch label={`启用${name}`} checked={entry.enabled} onChange={onToggle} disabled={locked} />
  </div>;
}

type SheetProps = { busy: boolean; error: ReactNode; onClose: () => void };

function NameSheet({ initial, title, busy, error, onClose, onSave }: SheetProps & { initial: string; title: string; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  return <NativeSheet title={title} onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
      <label className="preset-label" htmlFor="preset-name">预设名</label>
      <input className="ios-field" id="preset-name" placeholder="祂的预设" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      {error}<div className="preset-actions"><button type="button" onClick={onClose} disabled={busy}>取消</button>
        <button className="preset-primary" disabled={busy || !name.trim()}>保存</button></div>
    </form>
  </NativeSheet>;
}

function EntrySheet({ initial, busy, error, onClose, onSave, onDelete }: SheetProps & {
  initial: CustomPresetEntry; onSave: (entry: CustomPresetEntry) => void; onDelete?: () => void;
}) {
  const [entry, setEntry] = useState(initial);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const change = (value: Partial<CustomPresetEntry>) => setEntry({ ...entry, ...value });
  return <NativeSheet title={initial.name ? "编辑条目" : "新条目"} onClose={onClose}>
    <label className="preset-label" htmlFor="entry-name">名字</label>
    <input className="ios-field" id="entry-name" value={entry.name} maxLength={80} placeholder="写给祂的话" onChange={event => change({ name: event.target.value })} />
    <label className="preset-label" htmlFor="entry-content">内容</label>
    <div className="preset-textbox">
      <textarea className="ios-field" id="entry-content" value={entry.content} maxLength={32_000} placeholder="你希望祂记得什么？" onChange={event => change({ content: event.target.value })} />
      <small>{entry.content.length.toLocaleString("zh-CN")} 字</small>
    </div>
    <p className="preset-label">放在哪</p>
    <NativeSegments label="放在哪" value={entry.section} options={[...sections]} onChange={(section: PresetSection) => change({ section })} />
    <p className="preset-help">开头适合固定内容，末尾贴在你最新一条消息前。可用 <code>{"{{time}}"}</code>、<code>{"{{date}}"}</code>、<code>{"{{weekday}}"}</code>。</p>
    <p className="preset-label">身份</p>
    <NativeSegments label="身份" value={entry.role} options={[...roles]} onChange={role => change({ role })} />
    {hasChangingMacro(entry) && <p className="preset-warning">{warning}</p>}
    {error}
    <div className="preset-actions">
      {onDelete && <button className="preset-danger" disabled={busy} onClick={() => confirmDelete ? onDelete() : setConfirmDelete(true)}>
        {confirmDelete ? "确认删除" : "删除"}</button>}
      <button disabled={busy} onClick={onClose}>取消</button>
      <button className="preset-primary" disabled={busy || !entry.name.trim()} onClick={() => onSave(entry)}>保存</button>
    </div>
  </NativeSheet>;
}

function BindingSheet({ preset, connections, owner, onSave, onClose, busy, error }: SheetProps & {
  preset: PromptPreset; connections: { id: string; name: string }[]; owner: (id: string) => string | undefined; onSave: (ids: string[]) => void;
}) {
  const [ids, setIds] = useState(preset.connections.filter(id => connections.some(item => item.id === id)));
  return <NativeSheet title="跟随接口" onClose={onClose}>
    <p className="preset-help">可以选多个接口。若接口已跟随另一套，保存后会改为跟随「{preset.name}」。</p>
    <div className="ios-group preset-bindings">
      {connections.map(item => <div key={item.id} className="ios-row preset-choice"><div>{item.name}{owner(item.id) && <small>当前跟随 {owner(item.id)}</small>}</div>
        <NativeSwitch label={`跟随${item.name}`} checked={ids.includes(item.id)} disabled={busy}
          onChange={enabled => setIds(enabled ? [...ids, item.id] : ids.filter(id => id !== item.id))} /></div>)}
    </div>
    {error}<div className="preset-actions"><button onClick={onClose} disabled={busy}>取消</button>
      <button className="preset-primary" disabled={busy} onClick={() => onSave(ids)}>保存</button></div>
  </NativeSheet>;
}

function ImportSheet({ busy, error, onClose, onImport }: SheetProps & { onImport: (text: string) => void }) {
  const [text, setText] = useState("");
  const [fileError, setFileError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  return <NativeSheet title="导入预设" onClose={onClose}>
    <button className="preset-pill" disabled={busy} onClick={() => file.current?.click()}>选 JSON 文件</button>
    <input ref={file} hidden type="file" accept=".json,application/json" onChange={async event => {
      const picked = event.target.files?.[0];
      event.target.value = "";
      if (!picked) return;
      setFileError("");
      if (picked.size > 3 * 1024 * 1024) { setFileError("文件太大，请选择 3 MB 以内的预设。"); return; }
      try { setText(await picked.text()); } catch { setFileError("读不到这个文件，请重新选择。"); }
    }} />
    <label htmlFor="import-preset" className="preset-label">或粘贴预设文字</label>
    <textarea className="ios-field" id="import-preset" value={text} onChange={event => setText(event.target.value)} />
    {error}{fileError && <p className="preset-warning" role="alert">{fileError}</p>}
    <div className="preset-actions"><button onClick={onClose} disabled={busy}>取消</button>
      <button className="preset-primary" disabled={busy || !text.trim()} onClick={() => onImport(text)}>导入</button></div>
  </NativeSheet>;
}

function ExportSheet({ preset, onClose }: { preset: PromptPreset; onClose: () => void }) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    let alive = true;
    api.exportPromptPreset(preset.id).then(file => { if (alive) setText(JSON.stringify(file, null, 2)); })
      .catch(() => { if (alive) setStatus("暂时取不到这套预设，请稍后再试。"); });
    return () => { alive = false; };
  }, [preset.id]);

  async function share() {
    const file = new File([text], `${preset.name.replace(/[\\/:*?"<>|]/g, "_")}.json`, { type: "application/json" });
    const data = { files: [file] };
    if (navigator.share && navigator.canShare?.(data)) {
      try { await navigator.share(data); return; }
      catch (cause) { if ((cause as Error).name === "AbortError") return; }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <NativeSheet title="导出预设" onClose={onClose}>
    <p className="preset-help">「{preset.name}」的条目会随文件一起带走。跟随接口需要在新设备重新选择。</p>
    {text && <textarea className="ios-field preset-export-text" aria-label="预设 JSON 文字" readOnly value={text} />}
    {status && <p className="preset-help" role="status">{status}</p>}
    <div className="preset-actions">
      <button disabled={!text} onClick={async () => {
        try { await navigator.clipboard.writeText(text); setStatus("已复制"); }
        catch { setStatus("无法自动复制，你可以选中上方文字再复制。"); }
      }}>复制文字</button>
      <button className="preset-primary" disabled={!text} onClick={() => void share()}>分享或下载</button>
    </div>
  </NativeSheet>;
}
