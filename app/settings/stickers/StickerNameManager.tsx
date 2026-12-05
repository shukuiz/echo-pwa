"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { StickerImage } from "@/components/chat/StickerImage";
import { needsStickerName } from "@/lib/sticker-contract";
import { stickerMetadata } from "@/lib/sticker-metadata";
import { editSticker, recognizeOnSend, stickerLabel, useStickers, type Sticker } from "@/lib/stickers";
import { useStore } from "@/lib/store";
import { availableWindowModel, currentConnection, useWindowModel } from "@/lib/window-model";

type Progress = { done: number; total: number; named: number; canceled?: boolean };

function StickerEditor({ item }: { item: Sticker }) {
  const { toast } = useStore();
  const [draft, setDraft] = useState<{ name?: string; tags?: string }>({});
  const [saving, setSaving] = useState(false);
  const name = draft.name ?? (needsStickerName(item) ? "" : item.name);
  const tags = draft.tags ?? item.tags.join("，");
  const changed = draft.name !== undefined || draft.tags !== undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed) return;
    setSaving(true);
    try {
      await editSticker(item.id, (latest) => {
        const cleaned = stickerMetadata({ name: name.trim(), tags }, "", true);
        const updateName = draft.name !== undefined;
        const updateTags = draft.tags !== undefined;
        return {
          ...latest,
          ...(updateName ? { name: cleaned.name, manualName: Boolean(cleaned.name) } : {}),
          ...(updateTags ? { tags: cleaned.tags, manualTags: true } : {}),
          recognized: updateName && !cleaned.name ? false : latest.recognized,
        };
      });
      setDraft({});
      toast("表情小档案存好啦");
    } catch { toast("没存上，再点一下呀"); }
    finally { setSaving(false); }
  }

  return <form className="ep-form" onSubmit={(event) => void save(event)}>
    <div className="ep-message-sticker"><StickerImage sticker={item} /></div>
    <label className="ep-label">名字
      <input className="ep-field" value={name} maxLength={50} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
    </label>
    <label className="ep-label">标签（用逗号分开）
      <input className="ep-field" value={tags} maxLength={500} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} />
    </label>
    <button type="submit" className="ep-item" disabled={saving || !changed}>保存名字和标签</button>
  </form>;
}

export default function StickerNameManager() {
  const library = useStickers();
  const { settings, toast, chatWindowId } = useStore();
  const windowModel = availableWindowModel(useWindowModel(chatWindowId), settings);
  const [progress, setProgress] = useState<Progress>();
  const [running, setRunning] = useState(false);
  const [group, setGroup] = useState("");
  const [selected, setSelected] = useState("");
  const task = useRef<AbortController>();
  const unnamed = library.stickers.filter(needsStickerName);
  const inGroup = library.stickers.filter((item) => !group || item.groupId === group);
  const editing = inGroup.find((item) => item.id === selected);
  useEffect(() => () => task.current?.abort(), []);

  async function batch() {
    if (task.current || !unnamed.length) return;
    const controller = new AbortController();
    task.current = controller;
    const { signal } = controller;
    setRunning(true);
    const fallback = windowModel || { connection: currentConnection(settings), model: settings.model };
    const queue = unnamed.map(({ id }) => id);
    let done = 0;
    let named = 0;
    setProgress({ done, named, total: queue.length });
    try {
      for (const id of queue) {
        if (signal.aborted) break;
        const ok = await recognizeOnSend(id, { fallback, toast, signal, quietFailure: true });
        if (signal.aborted) break;
        done++;
        if (ok) named++;
        setProgress({ done, named, total: queue.length });
      }
      if (!signal.aborted && named < done) toast("有几张还没认出来，下次再看看呀");
    } finally {
      task.current = undefined;
      setRunning(false);
      setProgress({ done, named, total: queue.length, canceled: signal.aborted });
    }
  }

  return <section className="ep-page-card ep-surface ep-form">
    <strong>名字和标签</strong>
    {running
      ? <button type="button" className="ep-item" onClick={() => task.current?.abort()}>取消起名</button>
      : <button type="button" className="ep-item" disabled={!unnamed.length} onClick={() => void batch()}>
        给没名字的起名{unnamed.length > 0 ? `（${unnamed.length} 张）` : ""}
      </button>}
    {progress && <div className="ep-label" role="status">
      <progress className="w-full" value={progress.done} max={progress.total} aria-label="表情起名进度" />
      <span>{progress.canceled ? "已取消 · " : ""}已处理 {progress.done}/{progress.total} 张，起好 {progress.named} 张</span>
    </div>}
    {library.groups.length > 0 && <label className="ep-label">分组
      <select className="ep-field" value={group} onChange={(event) => { setGroup(event.target.value); setSelected(""); }}>
        <option value="">全部表情</option>
        {library.groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>}
    {inGroup.length > 0 && <label className="ep-label">查看和编辑表情
      <select className="ep-field" value={editing?.id || ""} onChange={(event) => setSelected(event.target.value)}>
        <option value="">选一张表情</option>
        {inGroup.map((item, index) => <option key={item.id} value={item.id}>{stickerLabel(item, `未命名表情 ${index + 1}`)}</option>)}
      </select>
    </label>}
    {editing && <StickerEditor key={editing.id} item={editing} />}
  </section>;
}
