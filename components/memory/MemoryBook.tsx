"use client";

import { useSettingsReturn } from "@/components/Chrome";
import type { MemoryItem, PreferenceInfo } from "@/lib/model";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { NativeChevron, NativeEmpty, NativeIcon, NativeIconButton, NativePage, NativeSearch, NativeSheet, NativeSwitch } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import MemoryRow from "./MemoryRow";
import { GIcon } from "@/components/glass/Wall";
import { exportBackup, useStore } from "@/lib/store";
import { peekRead } from "@/lib/read-cache";
import { api } from "@/lib/api";
import {
  createMemory, deleteMemory, KIND_META, KINDS, kindOf, MemoryDraft, MemoryKind, updateMemory,
} from "@/lib/memory";

type Filter = MemoryKind | "all" | "archived";
type Sort = "recent" | "important";
type Draft = MemoryDraft & { id?: string; cueText: string; kwText: string };

const day = (t?: number) => (t ? new Date(t).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) : "—");
const splitList = (s: string, n: number, max: number) =>
  Array.from(new Set(s.split(/[,，、\n]/).map((x) => x.trim().slice(0, max)).filter(Boolean))).slice(0, n);
const SUBJ: [PreferenceInfo["subject"], string][] = [["user", "我"], ["ai", "echo"], ["both", "我们"]];

function toDraft(m?: MemoryItem, kind: MemoryKind = "scene"): Draft {
  const k = m ? kindOf(m) : kind;
  return {
    id: m?.id, version:m?.version, kind: k, title: m?.title ?? "", text: m?.text ?? "", pinned: m?.pinned ?? false,
    cues: m?.cues ?? [], cueText: (m?.cues ?? []).join("，"), domain: m?.domain ?? "", importance: m?.importance ?? 3,
    status: m?.status ?? "active", favorite: m?.favorite ?? false, date: m?.date,
    preference: m?.preference ?? { subject: "user", polarity: "like", keywords: [], reason: "" },
    kwText: (m?.preference?.keywords ?? []).join("，"),
  };
}

export default function MemoryBook() {
  const returnTo = useSettingsReturn();
  const { memory, reminders, messages, files, set, toast } = useStore();
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [summary, setSummary] = useState<MemoryItem | null>(null);
  const [swiped, setSwiped] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, "archived" | "active" | "deleted">>({});
  const working = useRef(new Set<string>());
  const undo = useUndo();
  const [busy, setBusy] = useState(false);

  const [connection, setConnection] = useState(() => {
    const cached = peekRead<Awaited<ReturnType<typeof api.getMemory>>>("/api/memory");
    return cached ? cached.shared ? "已连接 Serein" : "Echo 记忆库" : "正在读取记忆本…";
  });
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const result = await api.getMemory();
        if (!active) return;
        if (result.shared) set("memory", result.memory);
        setConnection(result.shared ? "已连接 Serein" : "Echo 记忆库");
      } catch { if (active) setConnection("未能刷新记忆本"); }
    }
    void read();
    window.addEventListener("focus", read);
    const timer = window.setInterval(() => {if (!document.hidden) void read();}, 30000);
    return () => {active=false; clearInterval(timer); window.removeEventListener("focus",read);};
  // Store actions act on the current state via functional updates.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  const visibleMemory = useMemo(() => memory.flatMap((item): MemoryItem[] => {
    const change = pending[item.id];
    if (change === "deleted") return [];
    return [change ? { ...item, status: change } : item];
  }), [memory, pending]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, archived: 0 };
    for (const m of visibleMemory) {
      if (m.status === "archived") { c.archived++; continue; }
      c.all++; const k = kindOf(m); c[k] = (c[k] || 0) + 1;
    }
    return c;
  }, [visibleMemory]);

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return visibleMemory
      .filter((m) => (filter === "archived" ? m.status === "archived" : m.status !== "archived" && (filter === "all" || kindOf(m) === filter)))
      .filter((m) => !k || [m.title, m.text, m.domain, ...(m.cues || []), ...(m.preference?.keywords || [])].some((x) => x?.toLowerCase().includes(k)))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)
        || (sort === "important" ? (b.importance || 0) - (a.importance || 0) : 0)
        || b.updatedAt - a.updatedAt);
  }, [visibleMemory, filter, q, sort]);

  async function save() {
    if (!draft || !draft.text.trim() || busy || (draft.id && working.current.has(draft.id))) return;
    setBusy(true);
    const body: MemoryDraft = {
      kind: draft.kind, title: draft.title.trim() || draft.text.trim().slice(0, 12), text: draft.text.trim(), pinned: draft.pinned,
      cues: splitList(draft.cueText, 8, 80), domain: draft.domain?.trim() || "", importance: draft.importance,
      status: draft.status, favorite: draft.favorite, ...(draft.date ? { date: draft.date } : {}),
      ...(draft.kind === "preference" ? { preference: { ...draft.preference!, keywords: splitList(draft.kwText, 12, 40) } } : {}),
    };
    try {
      if (draft.id) {
        const id = draft.id;
        const mode = await updateMemory(id, { ...body, version:draft.version });
        set("memory", (ms) => ms.map((m) => (m.id === id ? { ...m, ...body, updatedAt: Date.now() } : m)));
        toast(mode === "local" ? "改好啦（本机）" : "改好啦 ✓");
      } else {
        const { item, mode } = await createMemory({ ...body, source: { type: "manual", messageIds: [] } });
        set("memory", (ms) => [item, ...ms]);
        toast(mode === "local" ? "记下啦（本机）" : "记下啦 ✓");
      }
      setRefresh(n=>n+1);
      setDraft(null);
    } catch (e) {
      toast((e as Error).message || "没保存上，再试一次？");
    } finally { setBusy(false); }
  }

  async function quick(m: MemoryItem, patch: Partial<MemoryDraft>, msg: string) {
    if (working.current.has(m.id)) return;
    working.current.add(m.id);
    setSwiped(null);
    set("memory", (items) => items.map((item) => item.id === m.id ? { ...item, ...patch } : item));
    try { await updateMemory(m.id, { ...patch, version: m.version }); setRefresh((n) => n + 1); toast(msg); }
    catch (error) {
      set("memory", (items) => items.map((item) => item.id === m.id ? m : item));
      toast((error as Error).message || "操作失败");
    } finally { working.current.delete(m.id); }
  }

  function stage(m: Pick<MemoryItem, "id" | "version">, change: "archived" | "active" | "deleted") {
    const id = m.id;
    if (working.current.has(id)) return;
    working.current.add(id);
    setDraft(null);
    setSwiped(null);
    setPending((items) => ({ ...items, [id]: change }));
    function complete() {
      working.current.delete(id);
      setPending((items) => { const next = { ...items }; delete next[id]; return next; });
    }
    undo.enqueue({
      label: change === "deleted" ? "已删除记忆" : change === "archived" ? "已归档记忆" : "已取消归档",
      restore: complete,
      commit: async () => {
        if (change === "deleted") {
          await deleteMemory(id, m.version);
          set("memory", (items) => items.filter((item) => item.id !== id));
        } else {
          await updateMemory(id, { status: change, version: m.version }, true);
          set("memory", (items) => items.map((item) => item.id === id ? { ...item, status: change } : item));
        }
        complete();
        setRefresh((n) => n + 1);
      },
      onError: (e) => toast((e as Error).message || "操作失败"),
    });
  }

  const filters: [Filter, string][] = [["all", "全部"], ...KINDS.map((k) => [k, KIND_META[k].n] as [Filter, string]), ["archived", "已归档"]];
  const d = draft;

  return (
    <NativePage title="记忆本" {...returnTo} footer={undo.notice}
      sub={<button className="ios-memory-connection" onClick={() => setRefresh((n) => n + 1)} aria-label={`${connection}，点按刷新`}>
        {counts.all} 条在用{counts.archived ? ` · ${counts.archived} 条归档` : ""} · {connection}
      </button>}
      right={<>
        <NativeIconButton icon="download" label="导出备份" onClick={() => { exportBackup({ memory, reminders, messages, files }); toast("备份已导出"); }} />
        <NativeIconButton icon="plus" label="新增记忆" onClick={() => setDraft(toDraft(undefined, filter !== "all" && filter !== "archived" ? filter : "scene"))} />
      </>}>
      <NativeSearch value={q} onChange={setQ} placeholder="搜标题、正文、线索、关键词" label="搜索记忆" />
      <div className="ios-memory-filters" role="group" aria-label="记忆类型">
        {filters.map(([value, name]) => <button key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setSwiped(null); }}>
          <span>{name} <small>{counts[value] ?? 0}</small></span>
        </button>)}
      </div>
      <div className="ios-group-title ios-memory-list-heading">
        <span>{list.length} 条</span>
        <label><select aria-label="记忆排序" value={sort} onChange={(e) => setSort(e.target.value as Sort)}><option value="recent">最近更新</option><option value="important">重要度</option></select><GIcon n="chev" s={13} /></label>
      </div>
      {!list.length && <NativeEmpty icon="book" title={q ? "没有找到记忆" : filter === "archived" ? "没有归档的记忆" : "还没有记忆"}>
        {!q && filter !== "archived" && "点右上角 + 写一条，或在聊天里长按消息点「记住」"}
      </NativeEmpty>}

      {list.map((m) => {
        const kind = kindOf(m);
        const card = <>
          <span className="ios-memory-tags">
            <span>{KIND_META[kind].n}</span>{m.domain && <span>{m.domain}</span>}
            {m.pinned && <span className="ios-memory-pin" aria-label="已置顶"><GIcon n="pin" s={16} /></span>}
            {m.favorite && <span className="ios-memory-pin" aria-label="已收藏"><GIcon n="heart" s={16} /></span>}
          </span>
          <strong>{m.title || m.text}</strong>
          {m.title && m.text.trim() !== m.title.trim() && <span className="ios-memory-text ios-clamp">{m.text}</span>}
          {kind === "preference" && m.preference && <span className="ios-caption">
            {m.preference.polarity === "dislike" ? "不喜欢" : "喜欢"} · {SUBJ.find(([value]) => value === m.preference?.subject)?.[1]}
            {m.preference.keywords.length > 0 && ` · ${m.preference.keywords.join("、")}`}
          </span>}
          {!!m.cues?.length && <span className="ios-caption">{m.cues.join(" · ")}</span>}
          <small className="ios-memory-meta">
            {m.date ? `${m.date} · ` : ""}{day(m.updatedAt)} 更新{m.shared && m.origin ? ` · 来源 ${m.origin}` : m.source?.type === "chat" ? " · 来自聊天" : ""}
          </small>
        </>;
        return m.readonly ? <article key={m.id} className="ios-memory-swipe"><button className="ios-memory-main" onClick={() => setSummary(m)}>{card}</button></article> :
          <MemoryRow key={m.id} id={m.id} title={m.title || m.text} open={swiped === m.id} pinned={m.pinned}
            archived={m.status === "archived"} disabled={Boolean(pending[m.id])} onSwipe={setSwiped}
            onOpen={() => { if (!working.current.has(m.id)) setDraft(toDraft(m)); }}
            onPin={() => quick(m, { pinned: !m.pinned }, m.pinned ? "已取消置顶" : "已置顶")}
            onArchive={() => stage(m, m.status === "archived" ? "active" : "archived")}
            onFavorite={() => quick(m, { favorite: !m.favorite }, m.favorite ? "已取消收藏" : "已收藏")}>{card}</MemoryRow>;
      })}

      <div className="ios-group ios-spaced"><Link href="/reminders" className="ios-row"><NativeIcon name="bell" /><span className="ios-row-text">提醒挪到「记事提醒」里啦</span><NativeChevron /></Link></div>

      {summary && <NativeSheet title={summary.title} onClose={() => setSummary(null)}>
        {summary.summaryEditable ? <>
          <textarea className="ios-field" aria-label="总结正文" rows={8} value={summary.text} onChange={(e) => setSummary({ ...summary, text: e.target.value })} />
          <button className="ios-button" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await api.saveSummary(summary.id, summary.text, summary.version!); setSummary(null); setRefresh((n) => n + 1); toast("总结已保存到 Serein"); }
            catch (error) { toast((error as Error).message); } finally { setBusy(false); }
          }}>保存总结</button></> : <p className="whitespace-pre-wrap">{summary.text}</p>}
      </NativeSheet>}
      {d && <NativeSheet title={d.id ? "编辑记忆" : "写一条记忆"} onClose={() => { if (!busy) setDraft(null); }}>
        <div className="ios-form">
            <div className="sec">
              <h4>类型</h4>
              <div className="seg" role="radiogroup" aria-label="记忆类型">
                {KINDS.map((k) => <button key={k} role="radio" aria-checked={d.kind === k} className={d.kind === k ? "on" : ""} onClick={() => setDraft({ ...d, kind: k })}>{KIND_META[k].n}</button>)}
              </div>
              <p className="hint">{KIND_META[d.kind].d}</p>
            </div>
            <div className="sec">
              <h4>标题</h4>
              <input className="fld" aria-label="标题" value={d.title} onChange={(e) => setDraft({ ...d, title: e.target.value })} placeholder="不填就用正文开头" maxLength={60} />
              <h4 style={{ marginTop: 12 }}>正文</h4>
              <textarea className="fld big" rows={5} aria-label="正文" value={d.text} onChange={(e) => setDraft({ ...d, text: e.target.value })} placeholder="写下要记住的事…" />
            </div>
            {d.kind === "preference" && (
              <div className="sec">
                <h4>喜好</h4>
                <div className="seg" role="radiogroup" aria-label="喜欢还是不喜欢">
                  {(["like", "dislike"] as const).map((p) => <button key={p} role="radio" aria-checked={d.preference?.polarity === p} className={d.preference?.polarity === p ? "on" : ""} onClick={() => setDraft({ ...d, preference: { ...d.preference!, polarity: p } })}>{p === "like" ? "喜欢" : "不喜欢"}</button>)}
                </div>
                <div className="seg" role="radiogroup" aria-label="是谁的喜好" style={{ marginTop: 8 }}>
                  {SUBJ.map(([s, n]) => <button key={s} role="radio" aria-checked={d.preference?.subject === s} className={d.preference?.subject === s ? "on" : ""} onClick={() => setDraft({ ...d, preference: { ...d.preference!, subject: s } })}>{n}</button>)}
                </div>
                <input className="fld" style={{ marginTop: 8 }} value={d.kwText} onChange={(e) => setDraft({ ...d, kwText: e.target.value })} placeholder="浮现关键词，用逗号隔开（逐字命中）" />
                <input className="fld" style={{ marginTop: 8 }} value={d.preference?.reason ?? ""} onChange={(e) => setDraft({ ...d, preference: { ...d.preference!, reason: e.target.value } })} placeholder="原话或原因（可不填）" />
              </div>
            )}
            <div className="sec">
              <h4>召回线索 cues</h4>
              <input className="fld" value={d.cueText} onChange={(e) => setDraft({ ...d, cueText: e.target.value })} placeholder="最多 8 条，用逗号隔开，比如：下雨天，音乐" />
              <p className="hint">聊到这些时更容易想起这条；每条最多 80 字</p>
              <div className="row2">
                <label><h4>分类</h4><input className="fld" value={d.domain ?? ""} onChange={(e) => setDraft({ ...d, domain: e.target.value })} placeholder="如：日常" maxLength={40} /></label>
                <label><h4>日期</h4><input className="fld" type="date" value={d.date ?? ""} onChange={(e) => setDraft({ ...d, date: e.target.value || undefined })} /></label>
              </div>
              <h4 style={{ marginTop: 12 }}>重要度</h4>
              <div className="seg" role="radiogroup" aria-label="重要度">
                {[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={d.importance === n} className={d.importance === n ? "on" : ""} onClick={() => setDraft({ ...d, importance: n })}>{n}</button>)}
              </div>
            </div>
          <div className="ios-group">
            <div className="ios-row"><span className="ios-row-text">置顶</span><NativeSwitch label="置顶" checked={!!d.pinned} onChange={(pinned) => setDraft({ ...d, pinned })} /></div>
            <div className="ios-row"><span className="ios-row-text">收藏</span><NativeSwitch label="收藏" checked={!!d.favorite} onChange={(favorite) => setDraft({ ...d, favorite })} /></div>
          </div>
          <div className="ios-actions">
            {d.id && <button className="ios-text-button" disabled={busy} onClick={() => stage({ id: d.id!, version: d.version }, "deleted")}><GIcon n="trash" s={18} />删除</button>}
            <button className="ios-button flex-1" onClick={save} disabled={!d.text.trim() || busy}>{busy ? "保存中…" : "保存"}</button>
          </div>
        </div>
      </NativeSheet>}
    </NativePage>
  );
}
