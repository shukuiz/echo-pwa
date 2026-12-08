"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { APPS, AppId, HomeItem, WidgetItem, WidgetSize, WidgetType, WT, newWidget, nid, useBeauty } from "@/lib/beauty";
import { api } from "@/lib/api";
import { prefetchApp } from "@/lib/app-prefetch";
import { isProactiveReceipt, unreadProactive } from "@/lib/proactive-read";
import { chatWidgetAppearance, DEFAULT_CHAT_WIDGET, seenChatMessage, type ChatWidgetStyle } from "@/lib/chat-widget";
import { useStore } from "@/lib/store";
import { delBlobs, downscale, putBlob } from "@/lib/idb";
import { hex2rgb, type RGB } from "@/lib/color";
import { cleanFolders, desktopTiles, expandTiles, groupTiles, ungroupTile, tilePage, placeTile, type AppItem, type AppIcon, type DesktopIcons, type DesktopTile } from "@/lib/desktop";
import { GIcon, WallScreen } from "@/components/glass/Wall";
import { engine } from "@/components/glass/engine";
import { beginWidgetReply } from "@/components/chat/reply-focus";
import { BgImage, WidgetBody, isMedia } from "./widgets";
import { useClockDate } from "@/components/useClockDate";
import { whilePageVisible } from "@/lib/page-visibility";
import { AddSheet, WidgetSheet } from "./Sheets";
import { DEFAULT_GLASS_CLOCK } from "@/lib/glassclock";
import { CloudMusicWidget, LocalMusicWidget } from "@/components/music/MusicWidget";
import type { MusicWidgetStyle } from "@/lib/music-widget";
import { ServerWidget } from "@/components/server/ServerWidget";
import { GlassClock } from "./GlassClock";
import { ChatWidget } from "./ChatWidget";
import { useUnreadLetter } from "@/components/useUnreadLetter";
import { useChatWidgetData, type ChatWidgetConversation } from "./useChatWidgetData";
import { HomeGrid } from "./grid";
import { AppFace, EditIcon, FolderFace, FolderPanel, ImportIcons, orderedApps } from "./DesktopIcons";

const blobKeys = (w: HomeItem) => (w.kind === "w" ? [...(w.photos || []), w.media?.key, w.img] : []);
const LIGHT_WALLPAPER: RGB = [237, 237, 237];
function Item({ it, editing, tintColor, desktopTintStrength, desktopTintOpacity, desktopReduceTransparency, wallpaper, wA, liquid, clockGL, icons, badge, conversation, onDelete, onText, onTap, onMenu }: {
  it: DesktopTile; editing: boolean; tintColor: string; desktopTintStrength: number; desktopTintOpacity: number; desktopReduceTransparency: boolean; wA: number; liquid: boolean; clockGL: boolean; icons: DesktopIcons; badge?: { count: number; label: string; dot?: boolean };
  wallpaper?: RGB;
  conversation?: ChatWidgetConversation;
  onDelete: (id: string) => void; onText: (id: string, t: string) => void;
  onTap: (id: string, reply?: boolean, keyboard?: boolean) => void; onMenu: (id: string) => void;
}) {
  const dl = useRef((-Math.random() * 0.3).toFixed(2) + "s").current;
  const del = (
    <button className="del" aria-label={it.kind === "folder" ? "解散文件夹" : it.kind === "app" ? "移除应用" : "删除小组件"} onClick={(e) => { e.stopPropagation(); onDelete(it.id); }}>
      <GIcon n="minus" s={16} w={2.6} />
    </button>
  );
  if (it.kind !== "w") {
    const icon = it.kind === "app" ? icons[it.app] : undefined;
    const label = it.kind === "folder" ? it.folder.name : icon?.name || APPS[it.app].n;
    return <div className="it ic" data-id={it.id} style={{ "--dl": dl } as React.CSSProperties}>
      <div className="jig">
        <button className="desk-app" aria-label={label} onClick={(e) => { if (!e.detail) onTap(it.id); }}
          onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); onMenu(it.id); } }}>
          {it.kind === "folder" ? <FolderFace apps={it.apps} icons={icons} />
            : <AppFace app={it.app} icon={icon} />}
          <span className="desk-label">{label}</span>
        </button>
        {badge && badge.count > 0 && <span className={badge.dot ? "desk-mail-badge" : "desk-badge"} aria-label={badge.label}>{badge.dot ? null : badge.count > 99 ? "99+" : badge.count}</span>}
        {del}
      </div>
    </div>;
  }
  if (it.type === "glassclock") {
    return <div className="it wid desk-clock" data-id={it.id}>
      <div className="jig"><GlassClock settings={it.glassClock ?? DEFAULT_GLASS_CLOCK} enabled={clockGL} />{del}</div>
    </div>;
  }
  if (it.type === "music" || it.type === "cloudmusic") {
    const Widget = it.type === "music" ? LocalMusicWidget : CloudMusicWidget;
    return <div className="it wid desk-music-widget" data-id={it.id} style={{ "--dl": dl } as React.CSSProperties}>
      <div className="jig"><Widget small={it.size === "s"} variant={it.musicStyle ?? "a"} showLyrics={it.musicShowLyrics} editing={editing} open={() => onTap(it.id)} />{del}</div>
    </div>;
  }
  const w = it, solid = w.bg === "solid", im = w.bg === "image" && !!w.img && !isMedia(w), rim = isMedia(w) || im;
  const a = rim ? 1 : (w.op ?? wA) / 100;
  const refract = liquid && !solid && !rim;
  const col = hex2rgb(w.color || tintColor);
  const appearance = w.type === "chat" ? chatWidgetAppearance(w.chat?.appearance, tintColor, wallpaper, desktopTintStrength, desktopTintOpacity, desktopReduceTransparency) : undefined;
  // Liquid glass refracts the wallpaper while the same CSS material supplies the desktop tint.
  const style = { ...appearance, "--wa": a.toFixed(3), ...(solid ? { "--sbg": `rgba(${col.join(",")},${a.toFixed(3)})` } : {}) } as React.CSSProperties;
  const body = w.type === "chat" && conversation ? <ChatWidget settings={w.chat} editing={editing} conversation={conversation}
        onOpen={() => onTap(w.id)} onReply={(keyboard) => onTap(w.id, true, keyboard)} />
    : w.type === "server" ? <ServerWidget editing={editing} onOpen={() => onTap(w.id)} />
    : <WidgetBody w={w} editing={editing} onText={(t) => onText(w.id, t)} />;
  const small = w.size === "s" && w.type !== "chat";
  return (
    <div className={`it wid ${small ? "desk-small" : ""}`} data-id={w.id} style={{ "--dl": dl } as React.CSSProperties}>
      <div className="jig">
        <div
          className={`wsh desk-widget ${refract ? "desk-liquid" : ""} ${solid ? "desk-solid-widget" : ""} ${rim ? "desk-media-widget" : ""} ${w.type === "chat" ? "desk-chat-widget" : ""}`}
          data-glass={refract ? "" : undefined}
          data-chat-widget-appearance={appearance ? "" : undefined}
          data-glass-clear={refract ? "" : undefined}
          data-rim={rim ? "" : undefined}
          data-solid={solid ? "" : undefined}
          data-sbg={solid ? w.color || tintColor : undefined}
          data-wa={a.toFixed(3)}
          style={style}
        >
          {im ? (
            <><BgImage k={w.img!} /><div className="imgink">{body}</div></>
          ) : body}
        </div>
        {small && w.type !== "server" && <div className="desk-label desk-widget-label">{WT[w.type].n}</div>}
        {del}
      </div>
    </div>
  );
}

export default function HomeScreen() {
  const { b, setB, ready } = useBeauty();
  const { toast, reminders } = useStore();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [wid, setWid] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [menu, setMenu] = useState<AppId | null>(null);
  const [editIcon, setEditIcon] = useState<AppId | null>(null);
  const [imports, setImports] = useState<File[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [newMedia, setNewMedia] = useState<string>();
  const [wallpaper, setWallpaper] = useState<RGB>();
  const useChatMaterial = adding || b.items.some(item => item.kind === "w" && item.type === "chat");
  const tiles = useMemo(() => desktopTiles(b.items, b.desktop.folders), [b.items, b.desktop.folders]);
  const chat = useChatWidgetData(b.items, ready && (adding || b.items.some((item) => item.kind === "w" && item.type === "chat")));
  const chatRef = useRef(chat); chatRef.current = chat;
  const tilesRef = useRef(tiles); tilesRef.current = tiles;
  const { tint, icons, dock, pageCount } = b.desktop;
  const liquid = b.theme === "glass" && !tint.reduceTransparency;
  const clockGL = liquid && b.quality !== "css";
  const currentFolder = tiles.find((it) => it.kind === "folder" && it.id === folderId);
  const now = useClockDate(60_000);
  const appOrder = orderedApps(b.items.filter((it) => it.kind === "app"));
  const pagerRef = useRef<HTMLDivElement>(null), pagesRef = useRef<HTMLDivElement>(null), dotsRef = useRef<HTMLDivElement>(null), dockRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HomeGrid | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pickCb = useRef<((fs: File[]) => void) | null>(null);
  const bRef = useRef(b); bRef.current = b;

  useEffect(() => {
    if (!useChatMaterial) return;
    const html = document.documentElement;
    let average: RGB | undefined;
    const updateFallback = () => {
      if (!average) setWallpaper(html.matches(".desk-light, .desk-chat-bright") ? LIGHT_WALLPAPER : undefined);
    };
    const stop = engine.watchWallpaper(() => {
      average = engine.sampler.sat ? engine.sampler.avg : undefined;
      if (average) setWallpaper(average);
      else updateFallback();
    });
    updateFallback();
    const observer = new MutationObserver(updateFallback);
    observer.observe(html, { attributes: true, attributeFilter: ["class"] });
    return () => { stop(); observer.disconnect(); };
  }, [useChatMaterial]);

  // 以前这里空闲时预取 5–7 个接口，存起来下次用。现在不再留旧数据（复用最多 5 秒），预取改成手指按下图标时才取。
  useEffect(() => {
    if (!ready) return;
    const home = pagerRef.current?.closest(".home") ?? document;
    const down = (event: Event) => {
      const target = (event.target as HTMLElement | null)?.closest?.("[data-id]");
      const id = target?.getAttribute("data-id");
      if (!id || gridRef.current?.editing) return;
      const it = tilesRef.current.find((i) => i.id === id) ?? bRef.current.desktop.dock.find(i => i.id === id);
      if (!it) return;
      if (it.kind === "app") prefetchApp(it.app);
      else if (it.kind === "w") {
        if (it.type === "chat" || it.type === "echo") prefetchApp("chat");
        else if (it.type === "remind") prefetchApp("remind");
        else if (it.type === "cloudmusic") prefetchApp("music");
      }
    };
    home.addEventListener("pointerdown", down, { capture: true, passive: true });
    home.addEventListener("touchstart", down, { capture: true, passive: true });
    return () => {
      home.removeEventListener("pointerdown", down, { capture: true });
      home.removeEventListener("touchstart", down, { capture: true });
    };
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    return whilePageVisible(() => {
      let request: AbortController;
      const refresh = () => {
        request?.abort();
        const controller = request = new AbortController();
        api.getProactive(controller.signal).then(({ log }) => {
          if (!controller.signal.aborted) setUnread(unreadProactive(log));
        }).catch(() => {});
      };
      const onStorage = (e: StorageEvent) => { if (isProactiveReceipt(e.key) && e.newValue) refresh(); };
      refresh();
      window.addEventListener("storage", onStorage);
      return () => { request.abort(); window.removeEventListener("storage", onStorage); };
    });
  }, [ready]);

  const updateItem = useCallback((id: string, patch: Partial<WidgetItem>) => {
    setB((p) => ({ items: p.items.map((i) => (i.id === id && i.kind === "w" ? { ...i, ...patch } : i)) }));
  }, [setB]);

  const tap = useCallback((id: string, reply = false, keyboard = false) => {
    const it = tilesRef.current.find((i) => i.id === id) ?? bRef.current.desktop.dock.find(i => i.id === id); if (!it) return;
    if (it.kind === "folder") { setFolderId(id); return; }
    const g = gridRef.current;
    if (g?.editing) { if (it.kind === "w") setWid(id); else setMenu(it.app); return; }
    if (it.kind === "app") { router.push(APPS[it.app].href); return; }
    if (it.type === "chat") {
      if (reply && !keyboard && !g?.takeReplyTap(id)) return;
      const binding = it.chat?.windowId ?? null;
      const target = chatRef.current.conversation(binding);
      if (target.readOnly && target.windowId) {
        router.push(`/chat/windows?id=${encodeURIComponent(target.windowId)}`);
      } else {
        const params = new URLSearchParams({ widget: "1" });
        if (binding) params.set("window", binding);
        if (reply) {
          beginWidgetReply();
          params.set("reply", "1");
        }
        router.push(`/chat?${params}`, { scroll: !reply });
      }
      return;
    }
    if (it.type === "photo") pickFor(it, "photos");
    else if (it.type === "gif") pickFor(it, "gif");
    else if (it.type === "echo") router.push("/chat");
    else if (it.type === "remind") router.push("/reminders");
    else if (it.type === "cloudmusic") router.push("/music?view=player");
    else if (it.type === "music") router.push("/music?view=local");
    else if (it.type === "server") router.push(APPS.server.href);
    else if (it.type === "note") (document.querySelector(`.it[data-id="${CSS.escape(id)}"] [data-note]`) as HTMLElement | null)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const showMenu = useCallback((id: string) => {
    const tile = tilesRef.current.find((it) => it.id === id) ?? bRef.current.desktop.dock.find(it => it.id === id);
    if (tile?.kind === "app") setMenu(tile.app);
    if (tile?.kind === "w" && (tile.type === "glassclock" || tile.type === "music" || tile.type === "chat" || tile.type === "server" || tile.type === "cloudmusic")) setWid(id);
  }, []);
  const commit = useCallback((layout: DesktopTile[], dock?: AppItem[], pageCount?: number) => {
    const items = expandTiles(layout);
    const folders = layout.flatMap((tile) => tile.kind === "folder" ? [tile.folder] : []);
    setB((prev) => ({ items, desktop: { ...prev.desktop, folders, dock: dock ?? prev.desktop.dock, pageCount: pageCount ?? prev.desktop.pageCount } }));
  }, [setB]);

  // 网格引擎：只建一次
  useLayoutEffect(() => {
    if (!pagerRef.current || !pagesRef.current || !dotsRef.current || !dockRef.current) return;
    const g = new HomeGrid(pagerRef.current, pagesRef.current, dotsRef.current, dockRef.current, {
      tap: (id) => tapRef.current(id),
      beginEditing: () => { setEditing(true); (document.activeElement as HTMLElement | null)?.blur(); },
      longPress: showMenu,
      group: (items, source, target) => commit(groupTiles(items, source, target, nid()), g.dockItems, g.pageCount),
      emptyTap: () => setEditing(false),
      commit,
    });
    g.items = tilesRef.current;
    g.dockItems = bRef.current.desktop.dock;
    g.pageCount = bRef.current.desktop.pageCount;
    gridRef.current = g;
    g.attach();
    g.layout(true);
    return () => { g.detach(); gridRef.current = null; };
  }, [commit, showMenu]);
  const tapRef = useRef(tap); tapRef.current = tap;

  // 内容变了（加/删/改尺寸/拖完）→ 重新排
  const first = useRef(true);
  useLayoutEffect(() => {
    const g = gridRef.current; if (!g || g.drag) return;
    g.items = tiles;
    g.dockItems = dock;
    g.pageCount = pageCount;
    g.layout(first.current || !ready);
    first.current = false;
  }, [tiles, dock, pageCount, ready, liquid, clockGL]);
  useLayoutEffect(() => { const grid = gridRef.current; grid?.setEditing(editing); grid?.layout(true); }, [editing]);
  // 字体/主题换了，字宽和圆角会变：等这一帧的样式生效、字体到位后再排（不靠定时器猜时间）
  useEffect(() => whilePageVisible(() => {
    let alive = true;
    const run = () => { if (alive) gridRef.current?.layout(true); };
    const raf = requestAnimationFrame(run);
    document.fonts?.ready.then(run).catch(() => {});
    return () => { alive = false; cancelAnimationFrame(raf); };
  }), [b.font, b.songOrig, b.theme]);

  function pick(accept: string, multiple: boolean, cb: (fs: File[]) => void) {
    const f = fileRef.current; if (!f) return;
    f.value = ""; f.accept = accept; f.multiple = multiple; pickCb.current = cb; f.click();
  }
  function keepPresetMedia(keys: (string | undefined)[]) {
    const saved = new Set(bRef.current.desktop.presets.flatMap((preset) => preset.items.flatMap(blobKeys)));
    void delBlobs(keys.filter((key) => !saved.has(key)));
  }

  function pickFor(w: WidgetItem, what: "photos" | "gif" | "bgimg") {
    if (what === "photos") pick("image/*", true, async (fs) => {
      const ts = Date.now().toString(36), keys: string[] = [];
      try {
        for (const [i, f] of fs.slice(0, 12).entries()) { const k = `ph:${w.id}:${ts}:${i}`; await putBlob(k, await downscale(f, 1600)); keys.push(k); }
      } catch { toast("存照片失败了，可能是空间不够 (；´д｀)"); return; }
      const old = (bRef.current.items.find((i) => i.id === w.id) as WidgetItem | undefined)?.photos || [];
      updateItem(w.id, { photos: keys });
      keepPresetMedia(old);
      toast(fs.length > 1 ? `${Math.min(fs.length, 12)} 张照片会轮流播放` : "换好啦");
    });
    if (what === "gif") pick("image/gif,image/webp,image/png,image/apng,video/*", false, async (fs) => {
      const f = fs[0];
      if (f.size > 40e6) { toast("文件有点大，挑个 40MB 以内的吧"); return; }
      const k = `gif:${w.id}:${Date.now().toString(36)}`;
      try { await putBlob(k, f); } catch { toast("存动图失败了 (；´д｀)"); return; }
      const old = (bRef.current.items.find((i) => i.id === w.id) as WidgetItem | undefined)?.media?.key;
      updateItem(w.id, { media: { key: k, kind: f.type.startsWith("video") ? "video" : "img" } });
      keepPresetMedia([old]);
      toast("动起来啦");
    });
    if (what === "bgimg") pick("image/*", false, async (fs) => {
      const k = `bg:${w.id}:${Date.now().toString(36)}`;
      try { await putBlob(k, await downscale(fs[0], 1600)); } catch { toast("存图片失败了 (；´д｀)"); return; }
      const old = (bRef.current.items.find((i) => i.id === w.id) as WidgetItem | undefined)?.img;
      updateItem(w.id, { img: k, bg: "image" });
      keepPresetMedia([old]);
    });
  }

  function removeItem(id: string) {
    const it = tilesRef.current.find((x) => x.id === id); if (!it) return;
    if (it.kind === "folder") {
      commit(tilesRef.current.flatMap(tile => tile.id === id ? it.apps.map(app => placeTile(app, tilePage(it))) : [tile]));
      return;
    }
    setB((p) => {
      const items = p.items.filter((x) => x.id !== id);
      const removed = it.kind === "app" && !p.removed.includes(it.app) ? [...p.removed, it.app] : p.removed;
      return { items, removed, desktop: { ...p.desktop, folders: cleanFolders(p.desktop.folders, items) } };
    });
    keepPresetMedia(blobKeys(it));
    if (it.kind === "app") toast(`「${APPS[it.app].n}」挪到添加面板里啦`);
    if (wid === id) setWid(null);
  }
  useEffect(() => {
    if (!newMedia) return;
    return whilePageVisible(() => {
      const timer = setTimeout(() => { setWid(newMedia); setNewMedia(undefined); }, 350);
      return () => clearTimeout(timer);
    });
  }, [newMedia]);

  function addWidget(type: WidgetType, size: WidgetSize, chatStyle?: ChatWidgetStyle, musicStyle?: MusicWidgetStyle) {
    const currentChat = chatStyle ? chat.conversation(null) : undefined;
    const w = newWidget(type, size, chatStyle && currentChat ? {
      ...DEFAULT_CHAT_WIDGET, style: chatStyle, windowId: currentChat.windowId,
      lastSeen: seenChatMessage(currentChat.messages, currentChat.windowId),
    } : undefined, musicStyle);
    const g = gridRef.current, cur = g?.PG.cur ?? 0;
    if (cur > 0 && cur <= 100) w.page = cur;
    setB((p) => {
      const firstOnPage = p.items.findIndex((i) => g?.G.pos[i.id]?.p === cur);
      const items = p.items.slice(); items.splice(Math.max(0, firstOnPage), 0, w);
      return { items };
    });
    setAdding(false); toast(`加好了：${WT[type].n}`);
    if (type === "photo" || type === "gif") setNewMedia(w.id);
  }
  function addApp(a: AppId) {
    setB((p) => ({ removed: p.removed.filter((x) => x !== a), items: [...p.items, { id: "a-" + a + "-" + Date.now().toString(36), kind: "app", app: a, page: gridRef.current?.PG.cur }] }));
  }

  const sheetW = (wid && (b.items.find((i) => i.id === wid && i.kind === "w") as WidgetItem | undefined)) || null;
  function saveIcons(patch: DesktopIcons, replace = false) {
    setB((p) => {
      const next = { ...p.desktop.icons };
      for (const [app, icon] of Object.entries(patch) as [AppId, AppIcon][]) {
        if (!icon.name && !icon.image) delete next[app];
        else next[app] = replace ? icon : { ...next[app], ...icon };
      }
      return { desktop: { ...p.desktop, icons: next } };
    });
  }
  const due = reminders.filter((r) => !r.done && r.time > 0 && r.time <= now.getTime()).length;
  const unreadLetter = useUnreadLetter();
  const badges: Partial<Record<AppId, { count: number; label: string; dot?: boolean }>> = {
    mail: { count: unreadLetter ? 1 : 0, label: "有未读信件", dot: true },
    remind: { count: due, label: `${due} 条到期提醒` },
    proactive: { count: unread, label: `${unread} 条未读主动消息` },
  };

  return (
    <WallScreen gl={liquid} fixed className={`home desk-home ${editing ? "editing" : ""} ${tint.solid ? "desk-opaque" : ""} ${b.theme === "real" && b.mat === "solid" ? "desk-real-solid" : ""} ${tint.reduceTransparency ? "desk-reduce" : ""} ${!tint.highlights ? "desk-upper" : ""} ${tint.photos && tint.strength > 0 ? "desk-tint-photos" : ""} ${tint.strength === 0 ? "desk-neutral" : ""}`}>
      <div className="desk-top">
        {editing && <div className="desk-edit-bar">
          <button onClick={() => setAdding(true)}>＋ 添加</button>
          <button onClick={() => pick("image/*", true, (files) => setImports(files))}>导入图标</button>
          <button onClick={() => { setEditing(false); setMenu(null); }}>完成</button>
        </div>}
      </div>
      <div className="pager" ref={pagerRef}>
        <div className="pages" ref={pagesRef}>
          {tiles.map((it) => (
            <Item key={it.id} it={it} editing={editing} tintColor={tint.color} desktopTintStrength={tint.strength} desktopTintOpacity={tint.opacity} desktopReduceTransparency={tint.reduceTransparency || tint.solid} wallpaper={wallpaper} wA={b.wA} liquid={liquid} clockGL={clockGL} icons={icons}
              conversation={it.kind === "w" && it.type === "chat" ? chat.conversation(it.chat?.windowId ?? null) : undefined}
              badge={it.kind === "app" ? badges[it.app] : undefined} onTap={tap} onMenu={showMenu}
              onDelete={removeItem} onText={(id, t) => updateItem(id, { text: t })} />
          ))}
        </div>
      </div>
      <div className="desk-drag-tip">拖到另一个图标上停一下 → 合成文件夹</div>
      <div className="hdots desk-dots" ref={dotsRef} aria-label="桌面页面" hidden />
      <nav className="desk-dock" ref={dockRef} aria-label="常用应用">
        {dock.map(({ id, app }) => <button type="button" className="dock-item" key={id} data-id={id}
          aria-label={icons[app]?.name || APPS[app].n} onClick={e => { if (!e.detail) tap(id); }}
          onKeyDown={e => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); setEditing(true); showMenu(id); } }}>
          <span className="jig"><AppFace app={app} icon={icons[app]} />{app === "mail" && unreadLetter && <span className="desk-mail-badge" aria-label="有未读信件" />}</span>
        </button>)}
      </nav>
      {menu && <>
        <button className="desk-menu-mask" aria-label="关闭图标菜单" onClick={() => setMenu(null)} />
        <div className="desk-icon-menu" role="dialog" aria-label={icons[menu]?.name || APPS[menu].n}>
          <button onClick={() => { setEditIcon(menu); setMenu(null); }}><GIcon n="pen" s={18} />编辑图标</button>
          <button onClick={() => { setEditing(true); setMenu(null); }}><GIcon n="apps" s={18} />编辑桌面</button>
        </div>
      </>}
      {currentFolder?.kind === "folder" && !editIcon && <FolderPanel key={currentFolder.id} tile={currentFolder} icons={icons} onPress={prefetchApp}
        onClose={() => setFolderId(null)} onLaunch={(app) => router.push(APPS[app].href)}
        onRename={(name) => setB((p) => ({ desktop: { ...p.desktop, folders: p.desktop.folders.map((f) => f.id === currentFolder.id ? { ...f, name } : f) } }))}
        onEject={(id) => { commit(ungroupTile(tiles, currentFolder.id, id)); setFolderId(null); }}
        onEdit={(app) => { setEditIcon(app); setFolderId(null); }} />}
      {editIcon && <EditIcon key={editIcon} app={editIcon} icon={icons[editIcon]} onClose={() => setEditIcon(null)} onError={toast}
        onSave={(icon) => { saveIcons({ [editIcon]: icon }, true); setEditIcon(null); }} />}
      {imports && <ImportIcons files={imports} order={appOrder} onClose={() => setImports(null)} onError={toast}
        onSave={(next) => { saveIcons(next); setImports(null); toast("图标已应用"); }} />}
      <input ref={fileRef} type="file" hidden onChange={(e) => { const fs = Array.from(e.target.files || []); if (fs.length) pickCb.current?.(fs); }} />
      <AddSheet open={adding} removed={b.removed} onClose={() => setAdding(false)} onAdd={addWidget} onAddApp={addApp}
        chatPreview={{ tintColor: tint.color, desktopTintStrength: tint.strength, desktopTintOpacity: tint.opacity,
          solid: tint.reduceTransparency || tint.solid, wallpaper }} />
      <WidgetSheet
        w={sheetW}
        globalA={b.wA}
        tintColor={tint.color}
        desktopTintStrength={tint.strength}
        desktopTintOpacity={tint.opacity}
        desktopReduceTransparency={tint.reduceTransparency || tint.solid}
        wallpaper={wallpaper}
        chatWindows={chat.windows}
        activeChatWindow={chat.activeId}
        onClose={() => setWid(null)}
        onChange={(patch) => sheetW && updateItem(sheetW.id, patch)}
        onPick={(what) => sheetW && pickFor(sheetW, what)}
        onDelete={() => { if (sheetW) { const id = sheetW.id; setWid(null); removeItem(id); } }}
      />
    </WallScreen>
  );
}
