"use client";

import { useEffect, useRef, useState } from "react";
import { lehuiApi } from "@/lib/lehui";
import Link from "next/link";
import { NativeEmpty, NativeIconButton, NativePage, NativeSegments, NativeSheet } from "@/components/NativePage";
import PhotoViewer from "@/components/album/PhotoViewer";
import AlbumThumb from "@/components/album/AlbumThumb";
import { albumDay, albumSource, downloadPhonePhoto, loadPhonePhoto, resizeAlbumUpload, savePhonePhotos } from "@/lib/album";
import { ECHO_AUTH_ENABLED, albumDelete, albumFileUrl, albumList, albumSave, albumShare, albumUpdate,
  type AlbumItem, type AlbumList, type AlbumWho } from "@/lib/api";
import { peekRead } from "@/lib/read-cache";
import { useStore } from "@/lib/store";
import { Skeleton } from "@/components/ui/skeleton";
import "./album-page.css";

const filters = [
  { value: "all", label: "全部" }, { value: "chat-shot", label: "聊天截图" },
  { value: "upload", label: "我加的图" }, { value: "echo", label: "祂存的" },
  { value: "lehui", label: "乐会" }, { value: "favorite", label: "收藏" },
] as const;
type Filter = (typeof filters)[number]["value"];
const empty: AlbumList = { items: [] };
const MAX_SHARE_PRELOAD = 12;

export default function AlbumPage() {
  const { chatWindowId } = useStore();
  const [who, setWho] = useState<AlbumWho>("mine");
  const [filter, setFilter] = useState<Filter>("all");
  const [data, setData] = useState(() => peekRead<AlbumList>("/api/album/list?who=all") || empty);
  const [loading, setLoading] = useState(!data.items.length);
  const [pickId, setPick] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [editing, setEditing] = useState<"note" | "delete" | null>(null);
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    albumList().then(value => { if (live) setData(value); }).catch(error => { if (live) setFeedback(error.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setBulkFiles([]);
    if (!selected.length || selected.length > MAX_SHARE_PRELOAD) return;
    const preload = async () => {
      const files: File[] = [];
      for (const id of selected) {
        const title = data.items.find(item => item.id === id)?.title || "相册图片";
        files.push(await loadPhonePhoto(albumFileUrl(id), title, controller.signal));
      }
      if (!controller.signal.aborted) setBulkFiles(files);
    };
    preload().catch(() => { if (!controller.signal.aborted) setFeedback("有图片暂时无法导出"); });
    return () => controller.abort();
  }, [selected, data.items]);
  const clearSelection = () => { setSelecting(false); setSelected([]); };
  const total = data.total ?? data.items.length;
  const limit = data.limit ?? 1000;
  const change = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try { await action(); }
    catch (error) { setFeedback((error as Error).message || "操作失败，请再试一次"); }
    finally { setBusy(false); }
  };
  const items = data.items.filter(item => item.who === who && (
    filter === "all" || (filter === "echo" ? (item.savedBy ?? item.who) === "echo" : filter === "favorite" ? item.favorite : item.source === filter)
  ));
  const groups = new Map<string, AlbumItem[]>();
  for (const item of items) {
    const day = albumDay(item.at);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(item);
  }
  const position = items.findIndex(item => item.id === pickId);
  const pick = items[position] || data.items.find(item => item.id === pickId);
  const chat = pick?.chat;
  const search = chat && `focus=${encodeURIComponent(chat.firstId)}&end=${encodeURIComponent(chat.lastId)}`;
  const chatHref = chat?.windowId && chat.windowId !== chatWindowId
    ? `/chat/windows?id=${encodeURIComponent(chat.windowId)}&${search}`
    : `/chat?${search}`;
  const update = (id: string, fields: { note?: string; favorite?: boolean }) => change(async () => {
    const item = await albumUpdate(id, fields);
    setData(value => ({ ...value, items: value.items.map(row => row.id === id ? item : row) }));
    setEditing(null);
  });
  const deleteItem = async (id: string, original: boolean) => {
    await albumDelete(id, original);
    setData(value => ({ ...value, total: Math.max(0, (value.total ?? value.items.length) - 1), items: value.items.filter(row => row.id !== id) }));
    setSelected(ids => ids.filter(selectedId => selectedId !== id));
  };
  const remove = (id: string, original = false) => change(async () => {
    await deleteItem(id, original);
    setEditing(null); setPick("");
    setFeedback("已删除");
  });
  const removeSelected = (original: boolean) => change(async () => {
    for (const id of selected) await deleteItem(id, original);
    setConfirmBulk(false);
    clearSelection();
    setFeedback(`已删除 ${selected.length} 张`);
  });
  const largeSelection = selected.length > MAX_SHARE_PRELOAD;
  const exportSelected = () => change(async () => {
    if (largeSelection) {
      for (const id of selected) {
        const title = data.items.find(item => item.id === id)?.title || "相册图片";
        downloadPhonePhoto(await loadPhonePhoto(albumFileUrl(id), title));
      }
    } else {
      try { await savePhonePhotos(bulkFiles); }
      catch (error) { if ((error as Error).name !== "AbortError") throw error; }
    }
  });
  const includesLehui = data.items.some(item => selected.includes(item.id) && item.source === "lehui");
  return <NativePage title="相册" className="album-page" right={<>
    <button className="ios-text-button" onClick={() => selecting ? clearSelection() : setSelecting(true)}>{selecting ? "完成" : "选择"}</button>
    <NativeIconButton icon="plus" label="添加图片" onClick={() => {
      if (total >= limit) { setFeedback("相册已满，请先腾出一些空间"); return; }
      input.current?.click();
    }} />
  </>}>
    <input ref={input} type="file" accept="image/*" hidden onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (!file) return;
      void change(async () => {
        const dataUrl = await resizeAlbumUpload(file);
        const item = await albumSave({ who: "mine", dataUrl, title: file.name.replace(/\.[^.]+$/, "") });
        setData(value => ({ ...value, total: (value.total ?? value.items.length) + 1, items: [item, ...value.items] }));
        setWho("mine"); setFilter("all"); clearSelection(); setFeedback("已添加到我的相册");
      });
    }} />
    <NativeSegments label="相册" value={who} options={[{ value: "mine", label: "我的" }, { value: "echo", label: "祂的" }]}
      onChange={value => { setWho(value); setFilter("all"); clearSelection(); }} />
    <div className="album-filters" role="group" aria-label="筛选">
      {filters.map(option => <button key={option.value} aria-pressed={option.value === filter} onClick={() => { setFilter(option.value); setSelected([]); }}>{option.label}</button>)}
    </div>
    {(feedback || total >= limit) && <p className="album-status" role="status">{feedback || "相册已满，请先腾出一些空间"}</p>}
    {loading ? <Skeleton rows={4} className="album-status" /> : !items.length ?
      <NativeEmpty icon="image" title="还没有图片">{filter === "all" && (who === "mine" ? "可以在聊天里截图，或从手机里添加。" : "祂存下的聊天截图会出现在这里。")}</NativeEmpty> :
      Array.from(groups, ([day, rows]) => <section key={day} className="album-day">
        <h2>{day}</h2><div className="album-grid">{rows.map(item => <button key={item.id} aria-pressed={selecting ? selected.includes(item.id) : undefined}
          onClick={() => selecting ? setSelected(ids => ids.includes(item.id) ? ids.filter(id => id !== item.id) : [...ids, item.id]) : setPick(item.id)}>
          <AlbumThumb item={item} />{item.favorite && <span aria-label="已收藏" className="album-favorite">收藏</span>}
        </button>)}</div>
      </section>)}
    {selecting && selected.length > 0 && <div className="album-actions album-selection">
      <button disabled={busy || (!largeSelection && bulkFiles.length !== selected.length)}
        onClick={exportSelected}>存到手机（{selected.length} 张）</button>
      <button disabled={busy} className="album-destructive" onClick={() => setConfirmBulk(true)}>删除</button>
    </div>}
    {confirmBulk && <NativeSheet title={`删除 ${selected.length} 张图片`} onClose={() => setConfirmBulk(false)}>
      <div className="album-sheet-body">
        {includesLehui ? <>
          <p>可以保留选中的乐会原图。选中的其他图片会从相册删除。</p>
          <LehuiReferences ids={selected} />
          <button disabled={busy} onClick={() => removeSelected(false)}>保留乐会原图</button>
          <button disabled={busy} className="album-destructive" onClick={() => removeSelected(true)}>连乐会原图一起删除</button>
        </> : <button disabled={busy} className="album-destructive" onClick={() => removeSelected(false)}>确认删除</button>}
        {feedback && <p role="status">{feedback}</p>}
      </div>
    </NativeSheet>}
    {pick && <PhotoViewer key={pick.id} src={albumFileUrl(pick.id)} label={pick.title || "相册图片"} onClose={() => setPick("")}
      previous={position > 0 ? () => setPick(items[position - 1].id) : undefined}
      next={position >= 0 && position < items.length - 1 ? () => setPick(items[position + 1].id) : undefined}
      detail={<><p>{albumSource(pick)}</p>{pick.caption && <p>{pick.caption}</p>}{pick.note && <p>{pick.note}</p>}{feedback && <p role="status">{feedback}</p>}</>}>
      {chat && <Link href={chatHref}>跳回聊天原处</Link>}
      <button disabled={busy} onClick={() => update(pick.id, { favorite: !pick.favorite })}>{pick.favorite ? "取消收藏" : "收藏"}</button>
      <button disabled={busy} onClick={() => { setNote(pick.note || ""); setEditing("note"); }}>写备注</button>
      {pick.who === "mine" && ECHO_AUTH_ENABLED && <button disabled={busy || !chatWindowId} onClick={() => void change(async () => {
        if (!chatWindowId) return;
        await albumShare({ windowId: chatWindowId, ids: [pick.id] });
        setFeedback("会随你的下一条聊天消息给祂看一次");
      })}>给祂看</button>}
      <button disabled={busy} className="album-destructive" onClick={() => setEditing("delete")}>删除</button>
    </PhotoViewer>}
    {pick && editing && <NativeSheet title={editing === "note" ? "写备注" : "删除图片"} onClose={() => setEditing(null)}>
      <div className="album-sheet-body">
        {editing === "note" ? <><textarea aria-label="备注" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={4} />
          <button disabled={busy} onClick={() => update(pick.id, { note })}>保存备注</button></> :
          pick.source === "lehui" ? <>
            <p>只从相册移除会保留乐会原图。连原图一起删后，乐会也无法再使用这张画。</p>
            <LehuiReferences ids={[pick.id]} />
            <button disabled={busy} onClick={() => remove(pick.id)}>只从相册移除</button>
            <button disabled={busy} className="album-destructive" onClick={() => remove(pick.id, true)}>连原图一起删除</button>
          </> : <><p>删除后无法找回。</p><button disabled={busy} className="album-destructive" onClick={() => remove(pick.id)}>确认删除</button></>}
      </div>
    </NativeSheet>}
  </NativePage>;
}

function LehuiReferences({ ids }: { ids: readonly string[] }) {
  const [worlds, setWorlds] = useState<Awaited<ReturnType<typeof lehuiApi.worlds>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void lehuiApi.worlds().then(value => { if (active) setWorlds(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const affected = worlds?.filter(world => world.imageId && ids.includes(world.imageId));
  if (failed) return <p>暂时查不到哪些唱片在使用这张图。</p>;
  if (!affected) return <p role="status">正在检查唱片里的引用…</p>;
  return affected.length ? <p>正在使用原图的唱片有《{affected.map(world => world.name).join("》《")}》。</p> : null;
}
