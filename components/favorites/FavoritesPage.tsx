"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NativeEmpty, NativePage, NativeSearch } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import { GIcon } from "@/components/glass/Wall";
import { useStore, charNameOf } from "@/lib/store";
import { type Favorite, type FavoriteMsg, type FavSource, listFavorites, removeFavorite } from "@/lib/favorites";
import VoiceBar from "@/components/chat/VoiceBar";
import { favoriteVoiceKey, makeVoiceClip } from "@/lib/chat-voice";
import { inlineTr, splitTr } from "@/lib/echo-actions";
import { speakWithWorldbook } from "@/lib/erbian/chat-tone";
import { availableWindowModel, useWindowModel, type WindowModel } from "@/lib/window-model";
import { Skeleton } from "@/components/ui/skeleton";

const fmt = (t: number) => {
  const d = new Date(t), now = new Date();
  const hm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  return `${d.getFullYear() === now.getFullYear() ? "" : d.getFullYear() + "年"}${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};

function FavoriteVoice({ message, clipKey, model }: { message: FavoriteMsg; clipKey: string; model?: WindowModel }) {
  const { settings, toast } = useStore();
  const [textOpen, setTextOpen] = useState(false);
  const [trOpen, setTrOpen] = useState(false);
  const { text, trs } = splitTr(message.text);
  async function regenerate() {
    if (!text.trim()) { toast("这段收藏没有可朗读的文字"); return; }
    if (settings.mute) { toast("打开聊天声音后，就可以重新朗读了"); return; }
    try {
      return (await makeVoiceClip(clipKey, () => speakWithWorldbook(text, "chatTone", model))).blob;
    } catch { toast("这段语音暂时没能读出来，稍后再点一下"); }
  }
  return <div className="py-1.5">
    <small className="ios-caption">{message.role === "user" ? "我" : charNameOf(settings)}</small>
    <VoiceBar key={clipKey} clipKey={clipKey} text={text} textOpen={textOpen} onRegen={regenerate} toast={toast} />
    {trs.length > 0 && settings.translateShow !== "off" && <>
      {settings.translateShow === "tap" && <button type="button" className="ios-text-button" aria-expanded={trOpen} onClick={() => setTrOpen(!trOpen)}>{trOpen ? "收起译文" : "看翻译"}</button>}
      {(settings.translateShow !== "tap" || trOpen) && <div className="ios-caption whitespace-pre-wrap">{trs.join(" ")}</div>}
    </>}
    <button type="button" className="ios-text-button" aria-expanded={textOpen} onClick={() => setTextOpen(!textOpen)}>{textOpen ? "收起文字" : "查看文字"}</button>
  </div>;
}

export default function FavoritesPage() {
  const { settings, toast, chatWindowId } = useStore();
  const model = availableWindowModel(useWindowModel(chatWindowId), settings);
  const router = useRouter();
  const undo = useUndo();
  const [list, setList] = useState<Favorite[] | null>(null);
  const [source, setSource] = useState<FavSource>("cloud");
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState("");
  const currentQuery = useRef(query);
  currentQuery.current = query;
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(q.trim().slice(0, 120)), 220);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    setList(null);
    setCursor(null);
    setTotal(0);
    setError("");
    let alive = true;
    listFavorites(query)
      .then(page => {
        if (!alive) return;
        setList(page.favorites); setCursor(page.nextCursor); setTotal(page.total); setSource(page.source);
      })
      .catch(e => { if (alive) setError((e as Error).message || "收藏本没读出来"); });
    return () => { alive = false; };
  }, [query]);

  async function loadMore() {
    if (!cursor || more) return;
    setMore(true);
    try {
      const page = await listFavorites(query, cursor);
      if (currentQuery.current !== query) return;
      setList(items => items && [...items, ...page.favorites.filter(f => !items.some(item => item.id === f.id))]);
      setCursor(page.nextCursor);
      setTotal(page.total);
    } catch (e) { setError((e as Error).message); }
    finally { setMore(false); }
  }
  const shown = list ?? [];

  async function copy(f: Favorite) {
    const text = f.messages.length === 1 ? inlineTr(f.messages[0].text) : f.messages.map((m) => `${m.role === "user" ? "我" : charNameOf(settings)}：${inlineTr(m.text)}`).join("\n");
    try { await navigator.clipboard.writeText(text); toast("已复制"); } catch { toast("复制失败"); }
  }

  function remove(f: Favorite) {
    setList((items) => (items || []).filter((item) => item.id !== f.id));
    setTotal(count => Math.max(0, count - 1));
    undo.enqueue({
      label: "已从收藏本移除",
      commit: () => removeFavorite(f, source),
      restore: () => {
        setList(items => [f, ...(items || []).filter(item => item.id !== f.id)].sort((a, b) => b.createdAt - a.createdAt));
        setTotal(count => count + 1);
      },
      onError: (e) => toast((e as Error).message || "删除失败"),
    });
  }

  return <NativePage title="收藏本" sub={list && `${total} 条${source === "local" ? " · 本机" : ""}`} footer={undo.notice}>
    <NativeSearch value={q} onChange={setQ} placeholder="搜收藏的聊天" label="搜索收藏" />
    {error && <p className="ios-caption mt-4" role="alert">{error}</p>}
    {list === null && !error && <Skeleton rows={4} className="mt-4" />}
    {list && !shown.length && !error && <NativeEmpty icon="heart" title={q ? "没有找到收藏" : "还没有收藏"}>
      {!q && <>在聊天里长按一条消息，点「收藏」<br />多选后也能一起收藏</>}
    </NativeEmpty>}
    <div className="ios-spaced">
      {shown.map((f) => {
        const expanded = open === f.id;
        const msgs = expanded ? f.messages : f.messages.slice(0, 2);
        return <article key={f.id} className="ios-card ios-favorite">
          <button className="ios-favorite-head" onClick={() => setOpen(expanded ? null : f.id)} aria-expanded={expanded}>
            <b>{f.title}</b>
            <small className="ios-caption">{fmt(f.createdAt)} · 来自聊天 · {f.messages.length} 条</small>
          </button>
          <div className="ios-favorite-messages">
            {msgs.map((m, i) => m.voice ? <FavoriteVoice key={i} message={m} clipKey={favoriteVoiceKey(f.id, i)} model={model} /> : <p key={i}><span>{m.role === "user" ? "我" : charNameOf(settings)}</span><span className={expanded ? "" : "ios-clamp"}>{inlineTr(m.text)}</span></p>)}
            {!expanded && f.messages.length > 2 && <button className="ios-text-button" onClick={() => setOpen(f.id)}>查看其余 {f.messages.length - 2} 条</button>}
          </div>
          <div className="ios-actions">
            <button className="ios-text-button" onClick={() => copy(f)}><GIcon n="copy" s={17} />复制</button>
            {f.messages[0] && <button className="ios-text-button" onClick={() => router.push(`/chat?focus=${encodeURIComponent(f.messages[0].id)}`)}><GIcon n="jump" s={17} />回到聊天</button>}
            <button className="ios-text-button" onClick={() => remove(f)}><GIcon n="trash" s={17} />删除</button>
          </div>
        </article>;
      })}
    </div>
    {cursor && <button type="button" className="ios-text-button" disabled={more || query !== q.trim().slice(0, 120)} onClick={() => void loadMore()}>
      {more ? "正在读取…" : "加载更多"}
    </button>}
  </NativePage>;
}
