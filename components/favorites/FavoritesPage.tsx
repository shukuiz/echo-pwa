"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { NativeEmpty, NativePage, NativeSearch } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import { GIcon } from "@/components/glass/Wall";
import { useStore } from "@/lib/store";
import { type Favorite, type FavSource, listFavorites, removeFavorite } from "@/lib/favorites";

const fmt = (t: number) => {
  const d = new Date(t), now = new Date();
  const hm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  return `${d.getFullYear() === now.getFullYear() ? "" : d.getFullYear() + "年"}${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};

export default function FavoritesPage() {
  const { toast } = useStore();
  const router = useRouter();
  const undo = useUndo();
  const [list, setList] = useState<Favorite[] | null>(null);
  const [source, setSource] = useState<FavSource>("cloud");
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listFavorites()
      .then(({ list, source }) => { if (alive) { setList(list); setSource(source); } })
      .catch((e) => { if (alive) { setList([]); setError((e as Error).message || "收藏本没读出来"); } });
    return () => { alive = false; };
  }, []);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (list || []).filter((f) => !k || f.title.toLowerCase().includes(k) || f.note.toLowerCase().includes(k)
      || f.messages.some((m) => m.text.toLowerCase().includes(k)));
  }, [list, q]);

  async function copy(f: Favorite) {
    const text = f.messages.length === 1 ? f.messages[0].text : f.messages.map((m) => `${m.role === "user" ? "我" : "echo"}：${m.text}`).join("\n");
    try { await navigator.clipboard.writeText(text); toast("已复制"); } catch { toast("复制失败"); }
  }

  function remove(f: Favorite) {
    setList((items) => (items || []).filter((item) => item.id !== f.id));
    undo.enqueue({
      label: "已从收藏本移除",
      commit: () => removeFavorite(f.id, source),
      restore: () => setList((items) => [f, ...(items || []).filter((item) => item.id !== f.id)].sort((a, b) => b.createdAt - a.createdAt)),
      onError: (e) => toast((e as Error).message || "删除失败"),
    });
  }

  return <NativePage title="收藏本" sub={list && `${list.length} 条${source === "local" ? " · 本机" : ""}`} footer={undo.notice}>
    <NativeSearch value={q} onChange={setQ} placeholder="搜收藏的聊天" label="搜索收藏" />
    {error && <p className="ios-caption mt-4" role="alert">{error}</p>}
    {list === null && <p className="ios-caption mt-4" role="status">正在翻收藏本…</p>}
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
            {msgs.map((m) => <p key={m.id}><span>{m.role === "user" ? "我" : "echo"}</span><span className={expanded ? "" : "ios-clamp"}>{m.text}</span></p>)}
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
  </NativePage>;
}
