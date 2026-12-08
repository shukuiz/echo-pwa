"use client";

import { CharName } from "@/lib/store";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { KAOMOJI_GROUPS, onlineKaomojiQuery, searchKaomoji } from "@/lib/kaomoji";
import { uid } from "@/lib/model";
import { isKaomoji, matchesSticker } from "@/lib/sticker-contract";
import { changeStickers, deleteSticker, editSticker, useStickers, type Sticker, type StickerGroup } from "@/lib/stickers";
import { ExpressionIcon } from "./ExpressionIcons";
import { StickerImage } from "./StickerImage";
import StickerImport from "./StickerImport";
import { useHold } from "./useHold";

type Tab = "stickers" | "kaomoji";
type Edit = "name" | "tags" | "group" | "delete";
const saved = (key: string, fallback: string) => localStorage.getItem("echo-expression-" + key) || fallback;
const save = (key: string, value: string) => localStorage.setItem("echo-expression-" + key, value);

export default function ExpressionPanel({ send, insert, toast }: { send: (sticker: Sticker) => void; insert: (face: string) => void; toast: (text: string) => void }) {
  const library = useStickers();
  const [tab, setTab] = useState<Tab>("stickers");
  const [group, setGroup] = useState("favorite");
  const [faceGroup, setFaceGroup] = useState("开心");
  const [q, setQ] = useState("");
  const [screen, setScreen] = useState<"import" | "groups" | "add-face" | null>(null);
  const [menu, setMenu] = useState("");
  const [held, setHeld] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [draft, setDraft] = useState("");
  const [online, setOnline] = useState<{ q: string; faces: string[] }>();
  const dragGroup = useRef<{ id: string; x: number; at: number; scroll: number; sorting?: boolean } | null>(null);
  const dragged = useRef(false);
  const query = q.trim();
  const results = searchKaomoji(q, faceGroup, library.favoriteKaomoji, library.customKaomoji);

  useEffect(() => {
    try {
      setTab(saved("tab", "stickers") === "kaomoji" ? "kaomoji" : "stickers");
      setGroup(saved("group", "favorite"));
      setFaceGroup(saved("face-group", "开心"));
    } catch {}
  }, []);

  useEffect(() => {
    if (tab !== "kaomoji" || results.length || query.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.searchKaomoji(onlineKaomojiQuery(query), controller.signal).then(({ faces }) => {
        if (!controller.signal.aborted) setOnline({ q: query, faces: faces.filter(isKaomoji) });
      }).catch(() => {});
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [tab, query, results.length]);

  function chooseGroup(id: string) {
    setGroup(id);
    save("group", id);
  }
  function changeTab(next: Tab) {
    setTab(next); setQ(""); setMenu(""); setEdit(null);
    save("tab", next);
  }
  function closeMenu() { setMenu(""); setEdit(null); }
  function report(action: Promise<unknown>) { void action.catch(() => toast("没有保存成功")); }

  const sticker = library.stickers.find((s) => s.id === menu);
  const preview = library.stickers.find((s) => s.id === held);
  const activeGroup = library.groups.some((g) => g.id === group) ? group : group === "recent" ? "recent" : "favorite";
  const stickers = library.stickers.filter((s) => query ? matchesSticker(s, query) :
    activeGroup === "favorite" ? s.favorite : activeGroup === "recent" ? s.usedAt : s.groupId === activeGroup);
  if (activeGroup === "recent" && !query) stickers.sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0));
  const faces = results.length ? results : online?.q === query ? online.faces : results;

  function reorder(source: string, target: string) {
    if (source === target) return;
    report(changeStickers((state) => {
      const groups = [...state.groups];
      const from = groups.findIndex((item) => item.id === source);
      const to = groups.findIndex((item) => item.id === target);
      if (from < 0 || to < 0) return state;
      groups.splice(to, 0, groups.splice(from, 1)[0]);
      return { ...state, groups };
    }));
  }

  function confirmEdit() {
    if (!sticker || !edit) return;
    if (edit === "delete") report(deleteSticker(sticker.id));
    else report(editSticker(sticker.id, (s) => {
      if (edit === "name") return { ...s, name: draft.trim(), manualName: Boolean(draft.trim()), recognized: draft.trim() ? s.recognized : false };
      if (edit === "tags") return { ...s, tags: [...new Set(draft.split(/[,，、\s]+/).filter(Boolean))].slice(0, 12), manualTags: true };
      return { ...s, groupId: draft };
    }));
    closeMenu();
  }

  function addFace() {
    const face = draft.trim();
    if (!isKaomoji(face)) { toast("请输入使用常见字符的颜文字"); return; }
    report(changeStickers((state) => ({ ...state, customKaomoji: [...new Set([...state.customKaomoji, face])] })));
    setFaceGroup("自定义"); save("face-group", "自定义"); setQ(""); setScreen(null);
  }

  if (screen === "import") return <StickerImport onBack={() => setScreen(null)} onDone={(id) => { chooseGroup(id); setQ(""); setScreen(null); }} />;
  if (screen === "groups") return <GroupManager onBack={() => setScreen(null)} select={chooseGroup} toast={toast} reorder={reorder} />;
  if (screen === "add-face") return <>
    <div className="ep-heading"><button type="button" onClick={() => setScreen(null)}>返回</button><strong>添加颜文字</strong><span /></div>
    <form className="ep-scroll ep-form" onSubmit={(e) => { e.preventDefault(); addFace(); }}>
      <input className="ep-field" aria-label="颜文字" maxLength={80} value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button className="ep-primary" type="submit" disabled={!draft.trim()}>保存</button>
    </form>
  </>;
  if (sticker) return <>
    <div className="ep-heading"><button type="button" onClick={closeMenu}>返回</button><strong>{sticker.name || "表情详情"}</strong><span /></div>
    <div className="ep-scroll ep-form">
      {edit ? <form className="ep-form" onSubmit={(e) => { e.preventDefault(); confirmEdit(); }}>
        {edit === "delete" ? <p>删除这张表情？</p> : edit === "group" ?
          <label className="ep-label">移到分组<select className="ep-field" value={draft} onChange={(e) => setDraft(e.target.value)}>{library.groups.map((g) => <option value={g.id} key={g.id}>{g.name}</option>)}</select></label> :
          <label className="ep-label">{edit === "name" ? "名字" : "标签（用逗号分隔）"}
            <input className="ep-field" value={draft} maxLength={edit === "name" ? 50 : 240} onChange={(e) => setDraft(e.target.value)} /></label>}
        <div className="ep-field-row"><button className="ep-primary" type="submit">{edit === "delete" ? "删除" : "保存"}</button><button type="button" onClick={() => setEdit(null)}>取消</button></div>
      </form> : <>
        <StickerImage sticker={sticker} className="ep-menu-art" />
        {sticker.suggestedGroup && <small className="ep-muted">建议分组 · {sticker.suggestedGroup}</small>}
        <div className="ep-menu-actions">
          <button type="button" onClick={() => { report(editSticker(sticker.id, (s) => ({ ...s, favorite: !s.favorite }))); closeMenu(); }}>{sticker.favorite ? "取消收藏" : "收藏"}</button>
          {([["name", "改名", sticker.name], ["tags", "改标签", sticker.tags.join("，")], ["group", "移组", sticker.groupId], ["delete", "删除", ""]] as const).map(([key, label, value]) =>
            <button type="button" key={key} onClick={() => { setEdit(key); setDraft(value); }}>{label}</button>)}
        </div>
      </>}
    </div>
  </>;

  return <>
    <div className="ep-segments" aria-label="表情类型">
      <button type="button" aria-pressed={tab === "stickers"} onClick={() => changeTab("stickers")}>表情包</button>
      <button type="button" aria-pressed={tab === "kaomoji"} onClick={() => changeTab("kaomoji")}>颜文字</button>
    </div>
    <div className="ep-toolbar">
      <label className="ep-search"><ExpressionIcon name="search" size={17} /><input type="search" aria-label={tab === "stickers" ? "搜索表情包" : "搜索颜文字"} placeholder={tab === "stickers" ? "搜索名字或标签" : "搜索颜文字"} value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <button type="button" onClick={() => { setDraft(""); setScreen(tab === "stickers" ? "import" : "add-face"); }}>{tab === "stickers" ? "导入" : "添加"}</button>
    </div>
    {tab === "stickers" ? <>
      <div className="ep-category-row">
        <div className="ep-categories" aria-label="表情包分组">
          <button type="button" aria-pressed={activeGroup === "favorite"} onClick={() => { chooseGroup("favorite"); setQ(""); }}>收藏</button>
          <button type="button" aria-pressed={activeGroup === "recent"} onClick={() => { chooseGroup("recent"); setQ(""); }}>最近</button>
          {library.groups.map((g) => <button type="button" data-sticker-group={g.id} aria-pressed={activeGroup === g.id} key={g.id} draggable
            onDragStart={(e) => { e.dataTransfer.setData("text/plain", g.id); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); reorder(e.dataTransfer.getData("text/plain"), g.id); }}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse") return;
              dragGroup.current = { id: g.id, x: e.clientX, at: Date.now(), scroll: e.currentTarget.parentElement?.scrollLeft || 0 };
              dragged.current = false;
            }}
            onPointerMove={(e) => {
              const start = dragGroup.current;
              if (!start || e.pointerType === "mouse") return;
              const delta = e.clientX - start.x;
              if (!dragged.current && Math.abs(delta) < 7) return;
              if (!dragged.current) start.sorting = Date.now() - start.at > 240;
              dragged.current = true;
              const list = e.currentTarget.parentElement;
              if (!start.sorting && list) list.scrollLeft = start.scroll - delta;
            }}
            onPointerUp={(e) => {
              if (e.pointerType === "mouse") return;
              const start = dragGroup.current;
              const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-sticker-group]")?.dataset.stickerGroup;
              if (start?.sorting && target) reorder(start.id, target);
              dragGroup.current = null;
            }}
            onPointerCancel={() => { dragGroup.current = null; }}
            onClick={() => { if (!dragged.current) { chooseGroup(g.id); setQ(""); } dragged.current = false; }}
          >{g.name}</button>)}
          <button type="button" className="ep-icon-text" onClick={() => setScreen("groups")}><ExpressionIcon name="plus" size={16} />分组</button>
        </div>
        {library.groups.length > 0 && <button type="button" className="ep-icon" aria-label="管理分组" onClick={() => setScreen("groups")}><ExpressionIcon name="settings" /></button>}
      </div>
      <div className="ep-scroll">
        {stickers.length ? <div className="ep-grid">{stickers.map((s) => <StickerTile key={s.id} item={s} send={() => send(s)} hold={() => setHeld(s.id)} release={(long) => { setHeld(""); if (long) setMenu(s.id); }} menu={() => setMenu(s.id)} />)}</div>
          : <p className="ep-empty">{query ? "没有匹配的表情" : activeGroup === "favorite" ? "长按表情即可收藏" : activeGroup === "recent" ? "这里会显示最近发送的表情" : "这个分组还没有表情"}</p>}
      </div>
    </> : <>
      <div className="ep-categories" aria-label="颜文字分类">
        {["收藏", "自定义", ...KAOMOJI_GROUPS].map((g) => <button type="button" aria-pressed={g === faceGroup} key={g} onClick={() => { setFaceGroup(g); save("face-group", g); setQ(""); }}>{g}</button>)}
      </div>
      <div className="ep-scroll">
        {faces.length ? <div className="ep-grid ep-faces">{faces.map((face) => <FaceTile key={face} face={face} favorite={library.favoriteKaomoji.includes(face)} onInsert={() => insert(face)} toggle={() => report(changeStickers((state) => ({ ...state,
          favoriteKaomoji: state.favoriteKaomoji.includes(face) ? state.favoriteKaomoji.filter((value) => value !== face) : [...state.favoriteKaomoji, face],
        })))} />)}</div> : <p className="ep-empty">{query ? "没有匹配的颜文字" : faceGroup === "收藏" ? "长按颜文字即可收藏" : "还没有自定义颜文字"}</p>}
      </div>
    </>}
    {preview && <div className="ep-hold-preview" aria-hidden="true"><StickerImage sticker={preview} preview /></div>}
  </>;
}

function StickerTile({ item, send, hold, release, menu }: { item: Sticker; send: () => void; hold: () => void; release: (held: boolean) => void; menu: () => void }) {
  const { held, handlers } = useHold({ onHold: hold, onRelease: release });
  return <button type="button" className="ep-cell" aria-label={item.name || (item.image ? "发送表情" : "加载失败")} {...handlers}
    onContextMenu={(e) => { e.preventDefault(); if (e.button === 2) menu(); }}
    onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); menu(); } }}
    onClick={() => { if (!held.current) send(); held.current = false; }}>
    <StickerImage sticker={item} grid />
    {item.favorite && <span className="ep-favorite"><ExpressionIcon name="heart" size={13} /></span>}
  </button>;
}
function FaceTile({ face, favorite, onInsert, toggle }: { face: string; favorite: boolean; onInsert: () => void; toggle: () => void }) {
  const { held, handlers } = useHold({ onHold: toggle });
  return <button type="button" className="ep-cell ep-face" {...handlers} aria-label={face + (favorite ? "（已收藏）" : "")}
    onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); toggle(); } }}
    onClick={() => { if (!held.current) onInsert(); held.current = false; }}>
    {face}{favorite && <span className="ep-favorite"><ExpressionIcon name="heart" size={13} /></span>}
  </button>;
}
function GroupManager({ onBack, select, toast, reorder }: { onBack: () => void; select: (id: string) => void; toast: (text: string) => void; reorder: (source: string, target: string) => void }) {
  const { groups } = useStickers();
  const [name, setName] = useState("");
  const update = (group: StickerGroup, patch: Partial<StickerGroup>) => {
    void changeStickers((state) => ({ ...state, groups: state.groups.map((g) => g.id === group.id ? { ...g, ...patch } : g) })).catch(() => toast("没有保存成功"));
  };
  function create() {
    if (!name.trim()) return;
    const group = { id: uid(), name: name.trim(), echo: true };
    void changeStickers((state) => ({ ...state, groups: [...state.groups, group] })).then(() => { setName(""); select(group.id); }).catch(() => toast("没有建成分组"));
  }
  return <>
    <div className="ep-heading"><button type="button" onClick={onBack}>返回</button><strong>分组管理</strong><span /></div>
    <div className="ep-scroll ep-form">
      <form className="ep-field-row" onSubmit={(e) => { e.preventDefault(); create(); }}><input className="ep-field" aria-label="新分组名称" placeholder="新分组名称" maxLength={50} value={name} onChange={(e) => setName(e.target.value)} /><button type="submit" disabled={!name.trim()}>＋ 分组</button></form>
      {groups.map((g, index) => <div className="ep-group-row" key={g.id} data-manage-group={g.id}>
        <button type="button" className="ep-grip ep-icon" aria-label={`拖动 ${g.name} 排序，可用上下方向键`} onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerUp={(e) => {
            const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-manage-group]")?.dataset.manageGroup;
            if (target) reorder(g.id, target);
          }}
          onKeyDown={(e) => {
            const target = groups[index + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0)];
            if (target && target !== g) { e.preventDefault(); reorder(g.id, target.id); }
          }}>
          <ExpressionIcon name="grip" />
        </button>
        <input className="ep-field" defaultValue={g.name} aria-label={`分组名 ${g.name}`} maxLength={50} onBlur={(e) => {
          const next = e.target.value.trim();
          if (next && next !== g.name) update(g, { name: next });
          else e.target.value = g.name;
        }} />
        <label className="ep-toggle"><CharName /> 可用<input type="checkbox" role="switch" checked={g.echo} onChange={(e) => update(g, { echo: e.target.checked })} /></label>
      </div>)}
    </div>
  </>;
}
