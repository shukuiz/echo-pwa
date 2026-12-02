"use client";
// 世界书 app：所有导入过的世界书一屏看；从「文件」多选导入（JSON / PNG 角色卡 / TXT / MD / DOCX，自动读标题）；
// 点开一本看条目、改常驻 / 关键词 / 开关；勾选「这一窗注入」
import { useEffect, useMemo, useRef, useState } from "react";
import { PageShell } from "@/components/Chrome";
import { api, type Worldbook, type WorldbookEntry } from "@/lib/api";
import { useStore } from "@/lib/store";
import type { WorldbookInjection } from "@/lib/model";
import { fmtK, worldbookInjectionLabel } from "@/lib/tokens";
import { parseWorldbookFile, type ParsedBook } from "@/lib/worldbook";

const FILTERS = ["全部", "JSON", "PNG", "TXT", "MD", "DOCX"] as const;
type Pending = ParsedBook & { file: string; error?: string };
const short = (f: string) => (f.includes("PNG") ? "PNG" : f.includes("JSON") ? "JSON" : f.slice(0, 4).toUpperCase());

export default function WorldbookPage() {
  const { toast } = useStore();
  const [books, setBooks] = useState<Worldbook[] | null>(null);
  const [active, setActive] = useState<string[]>([]);
  const [injection, setInjection] = useState<WorldbookInjection[]>();
  const [savingActive, setSavingActive] = useState(false);
  const [limit, setLimit] = useState<number>();
  const [defaultLimit, setDefaultLimit] = useState<number>();
  const [draftLimit, setDraftLimit] = useState("");
  const [savingLimit, setSavingLimit] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("全部");
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<Pending[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState<Worldbook | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api.getWorldbooks().then((r) => {
    setBooks(r.books);
    setActive(r.active);
    setInjection(r.injection);
    setLimit(r.tokenLimit);
    setDefaultLimit(r.defaultTokenLimit);
    setDraftLimit(String(r.tokenLimit ?? ""));
  }).catch(() => setBooks([]));
  useEffect(() => { void load(); }, []);

  async function saveLimit(value: number) {
    setSavingLimit(true);
    try {
      const { worldbookTokenLimit } = await api.saveSettings({ worldbookTokenLimit: value });
      if (worldbookTokenLimit === undefined) throw new Error("请先更新 Echo 后端");
      setLimit(worldbookTokenLimit);
      setDraftLimit(String(worldbookTokenLimit));
      toast("上限存好了");
    } catch (e) {
      toast((e as Error).message || "没存上");
    } finally {
      setSavingLimit(false);
    }
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).slice(0, 20);
    e.target.value = "";
    if (!files.length) return;
    const out: Pending[] = [];
    for (const f of files) {
      try { out.push({ ...(await parseWorldbookFile(f)), file: f.name }); }
      catch (err) { out.push({ title: f.name, format: "?", entries: [], file: f.name, error: (err as Error).message || "认不出来" }); }
    }
    setPending(out);
  }

  async function importAll() {
    if (!pending) return;
    setImporting(true);
    let ok = 0;
    for (const b of pending.filter((x) => !x.error && x.entries.length)) {
      try {
        await api.addFile({ kind: "worldbook", name: b.title, via: "导入", content: JSON.stringify({ title: b.title, format: b.format, entries: b.entries, sectioned: b.sectioned }) });
        ok++;
      } catch {}
    }
    setImporting(false);
    setPending(null);
    toast(ok ? `导入了 ${ok} 本 ✿` : "一本都没导入成功");
    void load();
  }

  async function toggle(id: string) {
    const next = active.includes(id) ? active.filter((x) => x !== id) : [...active, id];
    setSavingActive(true);
    try { setActive((await api.setActiveWorldbooks(next)).active); }
    catch (e) { toast((e as Error).message || "没存上"); }
    finally { setSavingActive(false); }
  }

  const list = useMemo(() => {
    const order = new Map(active.map((id, index) => [id, index]));
    return (books || [])
      .filter((b) => filter === "全部" || short(b.format) === filter || b.format.toUpperCase().includes(filter))
      .filter((b) => !q.trim() || b.title.includes(q.trim()) || b.entries.some((e) => e.title.includes(q.trim()) || e.keys.some((k) => k.includes(q.trim()))))
      .sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size) || b.at - a.at);
  }, [books, filter, q, active]);
  const nextLimit = Number(draftLimit);
  const validLimit = /^\d+$/.test(draftLimit) && Number.isSafeInteger(nextLimit);

  return (
    <PageShell title="世界书" sub={books ? `手机里的 ${books.length} 本` : undefined}>
      {limit !== undefined && (
        <form className="tk-card mb-3" onSubmit={(e) => { e.preventDefault(); if (validLimit && nextLimit !== limit) void saveLimit(nextLimit); }}>
          <label htmlFor="worldbook-limit" className="mb-2 block text-[14px] font-semibold">世界书每轮上限（token）</label>
          <div className="flex flex-wrap items-center gap-2">
            <input id="worldbook-limit" className="tk-input min-w-[7rem] flex-1" inputMode="numeric" value={draftLimit} disabled={savingLimit} onChange={(e) => setDraftLimit(e.target.value)} />
            <button type="submit" className="tk-btn" disabled={savingLimit || !validLimit || limit === nextLimit}>保存</button>
            {defaultLimit !== undefined && (
              <button type="button" className="tk-btn ghost" disabled={savingLimit || (limit === defaultLimit && draftLimit === String(defaultLimit))} onClick={() => void saveLimit(defaultLimit)}>恢复默认</button>
            )}
          </div>
        </form>
      )}
      <input className="tk-input mb-3" placeholder="搜索标题、条目或关键词…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
        {FILTERS.map((f) => (
          <button key={f} type="button" onClick={() => setFilter(f)}
            className="shrink-0 rounded-[14px] px-3 py-1.5 text-[12px]"
            style={filter === f ? { background: "#3c4658", color: "#fff" } : { background: "rgba(255,255,255,.6)", boxShadow: "inset 0 0 0 1px var(--tk-line)" }}>{f === "PNG" ? "PNG 卡" : f}</button>
        ))}
      </div>

      {books === null ? <p className="tk-card tk-empty">正在读…</p> : list.length === 0 ? (
        <p className="tk-card tk-empty">{books.length ? "没有符合的" : "还没有世界书。从「文件」导入吧，可以一次选好几本"}</p>
      ) : list.map((b) => {
        const selected = active.includes(b.id);
        const detail = injection?.find((entry) => entry.id === b.id);
        return (
          <div key={b.id} className="mp-item" style={{ padding: "12px 12px" }}>
            <span className="wb-ic" style={{ width: 40, height: 46 }}>{short(b.format)}</span>
            <button type="button" className="t text-left" onClick={() => setOpen(b)}>
              <b>{b.title}</b>
              <small>{b.format} · {b.entries.length} 条 · 约 {fmtK(b.tokens)} tokens</small>
              <small style={selected ? { color: "var(--tk-cyan)", opacity: 1 } : undefined}>
                {detail ? `最近一轮 · ${worldbookInjectionLabel(detail)}` : selected ? "已勾选 · 等下一轮" : "未勾选"}
              </small>
            </button>
            <button type="button" className={`tk-switch ${selected ? "on" : ""}`} aria-label={`这一窗注入 ${b.title}`} aria-pressed={selected} disabled={savingActive} onClick={() => toggle(b.id)} />
          </div>
        );
      })}

      <button type="button" className="tk-btn mb-6 mt-2 w-full" onClick={() => fileRef.current?.click()}>从「文件」导入（可多选）</button>
      <input ref={fileRef} type="file" multiple hidden accept=".json,.png,.txt,.md,.markdown,.docx,application/json,image/png,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={pick} />

      {pending && (
        <>
          <div className="gmask" onClick={() => !importing && setPending(null)} />
          <div className="gsheet on" role="dialog" aria-label="导入世界书" style={{ maxHeight: "86vh", display: "flex", flexDirection: "column" }}>
            <div className="px-5">
              <p className="text-[17px] font-semibold">导入 {pending.length} 个文件</p>
              <p className="tk-sub">自动认格式、读标题，标题可以改</p>
            </div>
            <div className="mt-3 flex-1 overflow-y-auto px-4">
              {pending.map((b, i) => (
                <div key={i} className="mb-2.5 rounded-[18px] bg-white p-3.5 dark:bg-white/5" style={{ boxShadow: "inset 0 0 0 1px var(--tk-line)" }}>
                  <div className="flex justify-between text-[12px]"><span className="truncate text-[color:var(--tk-sub)]">{b.file}</span><span className="shrink-0 pl-2 text-[color:var(--tk-blue)]">{b.error ? "" : b.format}</span></div>
                  {b.error ? <p className="mt-2 text-[13px] text-[#e5484d]">{b.error}</p> : (
                    <>
                      <label className="mt-2 flex items-center gap-2 text-[12px] text-[color:var(--tk-sub)]">标题
                        <input className="tk-input font-semibold" style={{ minHeight: 36 }} value={b.title} onChange={(e) => setPending(pending.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                      </label>
                      <p className="mt-2 text-[12px]" style={{ color: "var(--tk-cyan)" }}>解析出 {b.entries.length} 条 · {b.entries.filter((e) => e.constant).length} 条常驻{b.entries.some((e) => e.keys.length) ? " · 其余聊到关键词才带" : ""}</p>
                      {b.entries.some((e) => e.authorNote) && <p className="tk-sub mt-1">{b.entries.filter((e) => e.authorNote).length} 条作者说明已默认关闭</p>}
                      {b.note && <p className="tk-sub mt-1">{b.note}</p>}
                    </>
                  )}
                </div>
              ))}
            </div>
            <div className="px-4 pb-4 pt-2">
              <button type="button" className="tk-btn w-full" disabled={importing || !pending.some((x) => !x.error)} onClick={importAll}>{importing ? "正在导入…" : "全部导入"}</button>
            </div>
          </div>
        </>
      )}

      {open && <BookSheet book={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
    </PageShell>
  );
}

function BookSheet({ book, onClose, onSaved }: { book: Worldbook; onClose: () => void; onSaved: () => void }) {
  const { toast } = useStore();
  const [title, setTitle] = useState(book.title);
  const [entries, setEntries] = useState<WorldbookEntry[]>(book.entries);
  const [openI, setOpenI] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const dirty = title !== book.title || JSON.stringify(entries) !== JSON.stringify(book.entries);
  const patch = (i: number, p: Partial<WorldbookEntry>) => setEntries(entries.map((e, j) => (j === i ? { ...e, ...p } : e)));

  async function save() {
    try {
      await api.updateFile(book.id, { name: title.trim() || book.title, content: JSON.stringify({ title: title.trim() || book.title, format: book.format, entries, sectioned: book.sectioned }) });
      toast("存好了"); onSaved();
    } catch (e) { toast((e as Error).message || "没存上"); }
  }
  async function del() {
    try { await api.deleteFile(book.id); toast("删掉了"); onSaved(); } catch { toast("没删掉"); }
  }

  return (
    <>
      <div className="gmask" onClick={onClose} />
      <div className="gsheet on" role="dialog" aria-label={book.title} style={{ maxHeight: "88vh", display: "flex", flexDirection: "column" }}>
        <div className="px-5">
          <input className="tk-input text-[17px] font-semibold" value={title} onChange={(e) => setTitle(e.target.value)} />
          <p className="tk-sub mt-1.5">{book.format} · {entries.length} 条 · 常驻的每条都带，有关键词的聊到才带</p>
        </div>
        <div className="mt-3 flex-1 overflow-y-auto px-4">
          {entries.map((e, i) => {
            const isOpen = openI === i;
            return (
              <div key={i} className={`tk-row ${isOpen ? "open" : ""}`} style={e.enabled ? undefined : { opacity: 0.5 }}>
                <button type="button" className="tk-row-head" onClick={() => setOpenI(isOpen ? null : i)}>
                  <span className="t">
                    <span className="font-semibold">{e.title || e.content.slice(0, 18)}</span>
                    <small>{e.authorNote ? `作者说明 · ${e.enabled ? "已开启" : "已关闭"} · ` : ""}{e.constant ? "常驻" : e.keys.length ? `关键词：${e.keys.join("、")}` : "常驻"} · {fmtK([...e.content].length)} 字</small>
                  </span>
                  <i className="tk-chev" />
                </button>
                {isOpen && (
                  <div className="tk-detail flex flex-col gap-2">
                    <textarea className="tk-input py-2 text-[14px] leading-6" rows={6} value={e.content} onChange={(ev) => patch(i, { content: ev.target.value })} />
                    <input className="tk-input text-[14px]" placeholder="关键词，用逗号隔开（空着 = 常驻）" value={e.keys.join("，")} onChange={(ev) => patch(i, { keys: ev.target.value.split(/[,，]/).map((k) => k.trim()).filter(Boolean) })} />
                    <div className="flex items-center justify-between text-[14px]">常驻（不看关键词，每次都带）<button type="button" className={`tk-switch ${e.constant ? "on" : ""}`} aria-pressed={e.constant} onClick={() => patch(i, { constant: !e.constant })} /></div>
                    <div className="flex items-center justify-between text-[14px]">启用这一条<button type="button" className={`tk-switch ${e.enabled ? "on" : ""}`} aria-pressed={e.enabled} onClick={() => patch(i, { enabled: !e.enabled })} /></div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex gap-2 px-4 pb-4 pt-2">
          {confirmDel
            ? <button type="button" className="tk-btn" style={{ background: "#e5484d" }} onClick={del}>确定删除</button>
            : <button type="button" className="tk-btn ghost" style={{ color: "#e5484d" }} onClick={() => setConfirmDel(true)}>删除</button>}
          <button type="button" className="tk-btn flex-1" disabled={!dirty} onClick={save}>保存</button>
        </div>
      </div>
    </>
  );
}
