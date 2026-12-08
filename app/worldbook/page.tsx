"use client";

import { useSettingsReturn } from "@/components/Chrome";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NativeChevron, NativeEmpty, NativeIcon, NativeIconButton, NativePage, NativeSearch, NativeSegments, NativeSheet, NativeSwitch } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import { peekRead } from "@/lib/read-cache";
import { api, type Worldbook, type WorldbookEntry } from "@/lib/api";
import { useStore } from "@/lib/store";
import { fmtK } from "@/lib/tokens";
import { parseWorldbookFile, type ParsedBook } from "@/lib/worldbook";
import { Skeleton } from "@/components/ui/skeleton";

const filters = ["全部", "已开启", "已关闭"] as const;
const options = filters.map((value) => ({ value, label: value }));
const tokenLimitLabel = (value: number) => value >= 10_000 ? `${value / 10_000} 万` : value.toLocaleString("zh-CN");
type Filter = (typeof filters)[number];
type Pending = ParsedBook & { file: string; error?: string };

export default function WorldbookPage() {
  const returnTo = useSettingsReturn();
  const { toast } = useStore();
  const undo = useUndo();
  const cached = peekRead<Awaited<ReturnType<typeof api.getWorldbooks>>>("/api/worldbooks");
  const [books, setBooks] = useState<Worldbook[] | null>(cached?.books ?? null);
  const [active, setActive] = useState<string[]>(cached?.active ?? []);
  const [savingActive, setSavingActive] = useState(false);
  const [limit, setLimit] = useState<number | undefined>(cached?.tokenLimit);
  const [defaultLimit, setDefaultLimit] = useState<number | undefined>(cached?.defaultTokenLimit);
  const [draftLimit, setDraftLimit] = useState("");
  const [adjusting, setAdjusting] = useState(false);
  const [savingLimit, setSavingLimit] = useState(false);
  const [filter, setFilter] = useState<Filter>("全部");
  const [q, setQ] = useState("");
  const [imports, setImports] = useState<Pending[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState<Worldbook | null>(null);
  const [deleting, setDeleting] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const reads = useRef(0);

  const load = useCallback(async () => {
    const revision = ++reads.current;
    try {
      const r = await api.getWorldbooks();
      if (revision !== reads.current) return;
      setBooks(r.books);
      setActive(r.active);
      setLimit(r.tokenLimit);
      setDefaultLimit(r.defaultTokenLimit);
      setDraftLimit(String(r.tokenLimit ?? ""));
    } catch { if (revision === reads.current) setBooks((current) => current ?? []); }
  }, []);
  useEffect(() => { void load(); return () => { reads.current++; }; }, [load]);

  async function saveLimit(value: number) {
    if (savingLimit) return;
    setSavingLimit(true);
    try {
      const { worldbookTokenLimit } = await api.saveSettings({ worldbookTokenLimit: value });
      if (worldbookTokenLimit === undefined) throw new Error("请先更新 Echo 后端");
      setLimit(worldbookTokenLimit);
      setDraftLimit(String(worldbookTokenLimit));
      setAdjusting(false);
      toast("上限已保存");
    } catch (e) { toast((e as Error).message || "上限保存失败"); }
    finally { setSavingLimit(false); }
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).slice(0, 20);
    e.target.value = "";
    if (!files.length) return;
    const pending: Pending[] = [];
    for (const f of files) {
      try { pending.push({ ...(await parseWorldbookFile(f)), file: f.name }); }
      catch (err) { pending.push({ title: f.name, format: "?", entries: [], file: f.name, error: (err as Error).message || "无法识别文件" }); }
    }
    setImports(pending);
  }

  async function importAll() {
    if (!imports || importing) return;
    setImporting(true);
    let count = 0;
    for (const { title, format, entries, author, sectioned } of imports.filter((item) => !item.error && item.entries.length)) {
      try {
        await api.addFile({ kind: "worldbook", name: title, via: "导入", content: JSON.stringify({ title, format, entries, author, sectioned }) });
        count++;
      } catch {}
    }
    setImporting(false);
    setImports(null);
    toast(count ? `已导入 ${count} 本` : "世界书导入失败");
    void load();
  }

  async function toggle(id: string) {
    if (savingActive) return;
    const next = active.includes(id) ? active.filter((it) => it !== id) : [...active, id];
    setSavingActive(true);
    try { setActive((await api.setActiveWorldbooks(next)).active); }
    catch (e) { toast((e as Error).message || "开关状态保存失败"); }
    finally { setSavingActive(false); }
  }

  function remove(book: Worldbook) {
    setOpen(null);
    setDeleting((ids) => [...ids, book.id]);
    const release = () => setDeleting((ids) => ids.filter((id) => id !== book.id));
    undo.enqueue({
      label: "已删除世界书",
      restore: release,
      commit: async () => {
        await api.deleteFile(book.id);
        setBooks((list) => list?.filter((item) => item.id !== book.id) ?? []);
        setActive((ids) => ids.filter((id) => id !== book.id));
        release();
      },
      onError: (error) => toast((error as Error).message || "世界书删除失败"),
    });
  }

  const present = useMemo(() => (books || []).filter((book) => !deleting.includes(book.id)), [books, deleting]);
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return present
      .filter(b => filter === "全部" || (active.includes(b.id) || b.category === "音乐记忆") === (filter === "已开启"))
      .filter((b) => !query || b.title.toLowerCase().includes(query) || b.entries.some((e) => e.title.toLowerCase().includes(query) || e.keys.some((key) => key.toLowerCase().includes(query))))
      .sort((a, b) => b.at - a.at);
  }, [present, filter, q, active]);
  const selectedTokens = present.reduce((sum, book) => active.includes(book.id) ? sum + book.tokens : sum, 0);
  const progress = limit === undefined ? fmtK(selectedTokens) : `${fmtK(Math.min(selectedTokens, limit))} / ${tokenLimitLabel(limit)}`;
  const nextLimit = Number(draftLimit);
  const validLimit = /^\d+$/.test(draftLimit) && Number.isSafeInteger(nextLimit);

  return <NativePage title="世界书" sub={books && `手机里的 ${present.length} 本`} {...returnTo} footer={undo.notice}
    right={<NativeIconButton icon="plus" label="导入世界书" onClick={() => fileRef.current?.click()} />}>
    <NativeSearch label="搜索世界书" placeholder="搜索标题、条目或关键词" value={q} onChange={setQ} />
    <NativeSegments label="世界书状态" value={filter} options={options} onChange={setFilter} />
    <h2 className="ios-group-title"><span>已导入</span>{books && <span>每轮约 {progress}</span>}</h2>
    {!books ? <Skeleton rows={4} className="mt-2" /> : !list.length
      ? <NativeEmpty icon="book" title={present.length ? "没有符合条件的世界书" : "还没有世界书"}>{!present.length && "点右上角 + 导入，可以一次选多本"}</NativeEmpty>
      : [undefined, "音乐记忆"].map(category => {
        const group = list.filter(book => book.category === category);
        if (!group.length) return null;
        return <section key={category ?? "imported"}>
          {category && <h2 className="ios-group-title">{category}</h2>}
          <div className="ios-group">
            {group.map(book => <div key={book.id} className="ios-file-row">
              <button onClick={() => setOpen(book)}>
                <NativeIcon name="book" file />
                <span className="ios-row-text">{book.title}<small>{category ? "房间常驻 · 聊天关键词唤醒" : `by ${book.author || "未署名"} · 约 ${fmtK(book.tokens)} tokens`}</small></span>
              </button>
              {!category && <NativeSwitch label={`这一窗注入 ${book.title}`} checked={active.includes(book.id)} onChange={() => toggle(book.id)} disabled={savingActive} />}
            </div>)}
          </div>
        </section>;
      })}

    {limit !== undefined && <>
      <h2 className="ios-group-title px-1">设置</h2>
      <div className="ios-group"><button className="ios-row" onClick={() => { setDraftLimit(String(limit)); setAdjusting(true); }}>
        <span className="ios-row-text">每轮 token 上限</span><span className="ios-value">{tokenLimitLabel(limit)} <NativeChevron /></span>
      </button></div>
    </>}
    <input ref={fileRef} type="file" multiple hidden accept=".json,.png,.txt,.md,.markdown,.docx,application/json,image/png,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={pick} />
    {adjusting && <NativeSheet title="每轮 token 上限" onClose={() => { if (!savingLimit) setAdjusting(false); }}>
      <form className="ios-form" onSubmit={(e) => { e.preventDefault(); if (validLimit && nextLimit !== limit) void saveLimit(nextLimit); }}>
        <input className="ios-field" inputMode="numeric" aria-label="上限（token）" value={draftLimit} disabled={savingLimit} onChange={(e) => setDraftLimit(e.target.value)} />
        <div className="ios-actions">
          {defaultLimit !== undefined && <button type="button" className="ios-text-button" disabled={savingLimit || defaultLimit === limit} onClick={() => void saveLimit(defaultLimit)}>恢复默认</button>}
          <button type="submit" className="ios-button flex-1" disabled={savingLimit || !validLimit || nextLimit === limit}>保存</button>
        </div>
      </form>
    </NativeSheet>}

    {imports && <NativeSheet title={`导入 ${imports.length} 个文件`} onClose={() => { if (!importing) setImports(null); }}>
      <div className="ios-form">
        {imports.map((item, i) => <div key={i} className="ios-card">
          <p className="ios-caption">{item.file} · {item.format}</p>
          {item.error ? <p role="alert">{item.error}</p> : <>
            <label className="ios-caption">标题<input className="ios-field" value={item.title} onChange={(e) => setImports(imports.map((entry, j) => j === i ? { ...entry, title: e.target.value } : entry))} /></label>
            <p className="ios-caption">{item.entries.length} 条 · {item.entries.filter((e) => e.constant).length} 条常驻</p>
            {item.entries.some((e) => e.authorNote) && <p className="ios-caption">作者说明已默认关闭</p>}
            {item.note && <p className="ios-caption">{item.note}</p>}
          </>}
        </div>)}
        <button type="button" className="ios-button" disabled={importing || !imports.some((x) => !x.error && x.entries.length)} onClick={importAll}>{importing ? "正在导入…" : "全部导入"}</button>
      </div>
    </NativeSheet>}
    {open && <BookSheet key={open.id} book={open} onClose={() => setOpen(null)} onDelete={() => remove(open)}
      onSaved={() => { setOpen(null); void load(); }} />}
  </NativePage>;
}

function BookSheet({ book, onClose, onSaved, onDelete }: { book: Worldbook; onClose: () => void; onSaved: () => void; onDelete: () => void }) {
  const { toast } = useStore();
  const [title, setTitle] = useState(book.title);
  const [entries, setEntries] = useState<WorldbookEntry[]>(book.entries);
  const [open, setOpen] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = title !== book.title || JSON.stringify(entries) !== JSON.stringify(book.entries);
  const patch = (i: number, next: Partial<WorldbookEntry>) => setEntries((items) => items.map((e, j) => j === i ? { ...e, ...next } : e));

  async function save() {
    if (saving) return;
    setSaving(true);
    const name = title.trim() || book.title;
    try {
      await api.updateFile(book.id, { name, content: JSON.stringify({ title: name, author: book.author, format: book.format, entries, sectioned: book.sectioned }) });
      toast("已保存世界书"); onSaved();
    } catch (e) { toast((e as Error).message || "保存失败"); }
    finally { setSaving(false); }
  }

  return <NativeSheet title={book.title} onClose={() => { if (!saving) onClose(); }}>
    <div className="ios-form">
      <input className="ios-field" aria-label="世界书标题" value={title} onChange={(e) => setTitle(e.target.value)} />
      <p className="ios-caption">{book.format} · {entries.length} 条 · 常驻条目每轮注入，关键词条目匹配后注入</p>
      <div className="ios-group">
        {entries.map((entry, i) => <div key={i} className="ios-entry">
          <button className="ios-row" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
            <span className="ios-row-text">{entry.title || entry.content.slice(0, 18)}<small>
              {entry.authorNote && "作者说明 · "}{entry.constant || !entry.keys.length ? "常驻" : `关键词 ${entry.keys.join("、")}`} · {entry.enabled ? "已开启" : "已关闭"}
            </small></span><NativeChevron />
          </button>
          {open === i && <div className="ios-entry-fields">
            <textarea className="ios-field" aria-label="条目正文" rows={6} value={entry.content} onChange={(e) => patch(i, { content: e.target.value })} />
            <input className="ios-field" aria-label="关键词" placeholder="关键词，用逗号隔开" value={entry.keys.join("，")} onChange={(e) => patch(i, { keys: e.target.value.split(/[,，]/) })} onBlur={() => patch(i, { keys: entry.keys.map((k) => k.trim()).filter(Boolean) })} />
            <div className="ios-row"><span className="ios-row-text">常驻</span><NativeSwitch label="常驻" checked={entry.constant} onChange={(constant) => patch(i, { constant })} /></div>
            <div className="ios-row"><span className="ios-row-text">启用这一条</span><NativeSwitch label="启用这一条" checked={entry.enabled} onChange={(enabled) => patch(i, { enabled })} /></div>
          </div>}
        </div>)}
      </div>
      <div className="ios-actions">
        <button type="button" className="ios-text-button" disabled={saving} onClick={onDelete}>删除</button>
        <button type="button" className="ios-button flex-1" disabled={!dirty || saving} onClick={save}>保存</button>
      </div>
    </div>
  </NativeSheet>;
}
