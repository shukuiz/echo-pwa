"use client";

import { useEffect, useState } from "react";
import { NativeSheet } from "@/components/NativePage";
import AlbumThumb from "@/components/album/AlbumThumb";
import { albumDecision, albumList, albumShare, type AlbumDecision, type AlbumItem } from "@/lib/api";
import type { Msg } from "@/lib/model";
import { useStore } from "@/lib/store";

export function AlbumRequest({ id, request, capture = false }: {
  id: string; request: NonNullable<NonNullable<Msg["album"]>["request"]>; capture?: boolean;
}) {
  const { chatWindowId } = useStore();
  const [status, setStatus] = useState<AlbumDecision | null>(null);
  const [items, setItems] = useState<AlbumItem[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (capture) return;
    let live = true;
    albumDecision(id).then(value => { if (live) setStatus(value.status); }).catch(() => {});
    return () => { live = false; };
  }, [id, capture]);
  async function open() {
    setError(""); setPending(true);
    try {
      const { items } = await albumList("mine");
      const target = request.target || "";
      const defaultItem = items.find(item => item.id === target || request.reason.includes(item.id)) ||
        (/最近.*截图/.test(target) ? items.find(item => item.source === "chat-shot") : undefined);
      setItems(items); setSelected(defaultItem ? [defaultItem.id] : []);
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }
  async function respond(denied: boolean) {
    if (!chatWindowId) return;
    setError(""); setPending(true);
    try {
      const result = await albumShare({ windowId: chatWindowId, requestId: id, ids: denied ? undefined : selected, denied });
      setStatus(result.status); setItems(undefined);
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }
  return <div className="album-request">
    <p><b>祂想看</b>：{request.reason}</p>
    {status ? <small>{status === "shared" ? "会随你的下一条消息给祂看一次" : "会在下次回复时告诉祂你没给"}</small> :
      <div className="album-actions">
        <button disabled={pending || (!capture && !chatWindowId)} onClick={open}>给祂看</button>
        <button disabled={pending || (!capture && !chatWindowId)} onClick={() => respond(true)}>不给</button>
      </div>}
    {error && !items && <p role="alert">{error}</p>}
    {items && <NativeSheet title="从我的相册选图" onClose={() => setItems(undefined)}>
      <div className="album-sheet-body">
        {items.length ? <div className="album-grid">{items.map(item => <button key={item.id}
          aria-label={item.title || "相册图片"} aria-pressed={selected.includes(item.id)} onClick={() => setSelected(ids =>
            ids.includes(item.id) ? ids.filter(id => id !== item.id) : ids.length < 4 ? [...ids, item.id] : ids)}>
          <AlbumThumb item={item} />
        </button>)}</div> : <p>我的相册里还没有可以选的图。</p>}
        {error && <p role="alert">{error}</p>}
        <button disabled={!selected.length || pending} onClick={() => respond(false)}>给祂看{selected.length ? `（${selected.length} 张）` : ""}</button>
      </div>
    </NativeSheet>}
  </div>;
}
