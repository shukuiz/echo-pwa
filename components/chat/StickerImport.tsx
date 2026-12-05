"use client";

import { useEffect, useRef, useState } from "react";
import { addStickers, restoreStickers, useStickers } from "@/lib/stickers";
import { filesSources, linkSources, prepareCandidates, type Candidate } from "@/lib/sticker-import";
import { ExpressionIcon } from "./ExpressionIcons";
import { StickerImage } from "./StickerImage";

export default function StickerImport({ onBack, onDone }: { onBack: () => void; onDone: (id: string) => void }) {
  const library = useStickers();
  const file = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState(false);
  const [links, setLinks] = useState("");
  const [name, setName] = useState("");
  const [items, setItems] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function prepare(files?: File[]) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const inputs = [];
      let restored: string | undefined;
      for (const file of files || []) {
        if (/\.json$/i.test(file.name) && /"format"\s*:\s*"echo-stickers"/.test(await file.slice(0, 8192).text())) {
          restored = await restoreStickers(file) || restored;
        } else inputs.push(file);
      }
      const sources = files ? await filesSources(inputs) : linkSources(links);
      if (!sources.length && restored) { if (alive.current) onDone(restored); return; }
      if (!sources.length) throw Error("没有找到图片或图片链接");
      const list = await prepareCandidates(sources, library.stickers);
      if (!alive.current) return;
      if (!list.length) throw Error("这些表情已经在表情包里");
      setName(files?.[0]?.name.replace(/\.[^.]+$/, "") || "链接导入");
      setItems(list); setSelected(new Set(list.flatMap((entry, index) => entry.blob ? [index] : [])));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function commit() {
    setBusy(true); setError("");
    try { onDone(await addStickers(name.trim() || "新表情包", items.filter((_, i) => selected.has(i)))); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return <>
    <div className="ep-heading"><button type="button" onClick={onBack}>返回</button><strong>导入表情包</strong><span /></div>
    <div className="ep-scroll ep-import">
      <div className="ep-actions">
        <button type="button" onClick={() => file.current?.click()} disabled={busy}><ExpressionIcon name="file" />选文件</button>
        <button type="button" onClick={() => folder.current?.click()} disabled={busy}><ExpressionIcon name="file" />选文件夹</button>
        <button type="button" onClick={() => album.current?.click()} disabled={busy}><ExpressionIcon name="image" />从相册</button>
        <button type="button" onClick={() => setPaste(!paste)} aria-expanded={paste}><ExpressionIcon name="plus" />粘贴链接/文字</button>
      </div>
      <input hidden ref={file} type="file" multiple accept=".txt,.md,.markdown,.json,.csv,.htm,.html,.zip,image/*" onChange={(e) => { const files = Array.from(e.target.files || []); e.target.value = ""; if (files.length) void prepare(files); }} />
      <input hidden ref={folder} type="file" multiple {...{ webkitdirectory: "" }} onChange={(e) => { const files = Array.from(e.target.files || []); e.target.value = ""; if (files.length) void prepare(files); }} />
      <input hidden ref={album} type="file" multiple accept="image/*" onChange={(e) => { const files = Array.from(e.target.files || []); e.target.value = ""; if (files.length) void prepare(files); }} />
      {paste && <div className="ep-field-row"><textarea className="ep-field" aria-label="图片链接或文字" placeholder="粘贴图片链接或包含链接的文字" value={links} onChange={(e) => setLinks(e.target.value)} /><button type="button" onClick={() => void prepare()} disabled={busy || !links.trim()}>读取</button></div>}
      {items.length > 0 && <>
        <label className="ep-label">分组名<input className="ep-field" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} /></label>
        <div className="ep-grid">{items.map((item, index) => <button className="ep-cell" type="button" key={index} aria-pressed={selected.has(index)} aria-label={item.name || `图片 ${index + 1}`} onClick={() => setSelected((prev) => { const next = new Set(prev); if (next.has(index)) next.delete(index); else next.add(index); return next; })}>
          <StickerImage sticker={item} grid />
          <span className="ep-selection">{selected.has(index) && <ExpressionIcon name="check" size={15} />}</span>
        </button>)}</div>
      </>}
      {busy && <p className="ep-empty" role="status">正在读取…</p>}
      {error && <p className="ep-empty" role="alert">{error}</p>}
    </div>
    {!!items.length && <button className="ep-primary" type="button" onClick={() => void commit()} disabled={!selected.size || busy}>导入所选（{selected.size}）</button>}
  </>;
}
