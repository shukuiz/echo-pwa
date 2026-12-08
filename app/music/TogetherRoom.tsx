"use client";

import { playerActionText } from "@/lib/cloud-music";
import { messageSide } from "@/lib/chat-send";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { NativeSheet } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { Art, SongCard } from "@/components/music/CloudControls";
import { RoomAvatar } from "@/components/music/RoomAvatar";
import { RoomHeader } from "@/components/music/RoomHeader";
import { RoomSurface } from "@/components/music/room-style/RoomSurface";
import { compressImage, keepChatAttachments, prepareChatFile, type PendingFile } from "@/components/chat/chat-attachments";
import { fileKey } from "@/lib/chat-files";
import { FileChip } from "@/components/chat/FilePreview";
import ExpressionPanel from "@/components/chat/ExpressionPanel";
import { receiveStickerMessage, stickerLabel, type Sticker } from "@/lib/stickers";
import { StickerImage, useMessageExpression } from "@/components/chat/StickerImage";
import { useChatRecords } from "@/components/chat/useChatRecords";
import { IconReply, IconSend } from "@/components/Icons";
import { composerAction, pendingUserMessages } from "@/lib/chat-send";
import { api } from "@/lib/api";
import { cloudMusicNow, primeCloudAudio, setCloudRoom, toggleCloud, useCloudPlayer } from "@/lib/cloud-player";
import { musicPost } from "@/lib/music-api";
import { showRoomTime, splitRoomReply } from "@/lib/room-bubbles";
import { inlineTr } from "@/lib/echo-actions";
import { refreshLive, resumeGenerations, startGeneration, stopGeneration, useLiveGen } from "@/lib/generation";
import { uid, type Msg } from "@/lib/model";
import { useStore, charNameOf } from "@/lib/store";
import { availableWindowModel, currentConnection, useWindowModel } from "@/lib/window-model";

import { MessageScroller, MessageScrollerItem } from "@/components/ui/message-scroller";
import { Marker } from "@/components/ui/marker";
import { ThinkLine } from "@/components/chat/MessageBubble";
import { ChatTrace } from "@/components/chat/ChatTrace";
import { hasTaskTrace } from "@/lib/chat-steps";

function RoomMessage({ m, busy, retry }: { m: Msg; busy: boolean; retry: () => void }) {
  const { toast, settings } = useStore();
  const mine = messageSide(m.role) === "me";
  const { text, sticker, unavailable } = useMessageExpression(m);
  const parts = mine ? [text] : splitRoomReply(inlineTr(text));
  const content = Boolean(text || sticker || unavailable || m.files?.length || m.images?.length || m.imageCount || m.card?.type === "song" || m.card?.type === "file");
  return <>
    {!mine && (hasTaskTrace(m.steps) ? <ChatTrace key={m.genId ?? m.id} steps={m.steps!} reasoning={m.reasoning}
      streaming={m.status === "streaming"} translate={settings.thinkTranslate !== false} />
      : m.reasoning?.trim() && <ThinkLine think={{ text: m.reasoning, tags: [] }} live={m.status === "streaming" && !m.text}
        defaultOpen={!settings.quietThink} translate={settings.thinkTranslate !== false} />)}
    {content && <div className={"cm-room-line" + (mine ? " mine" : "")}>
      <RoomAvatar mine={mine} />
      <div className="cm-room-parts">
        {text && parts.map((part, i) => <p key={i} className={"room-bubble " + (mine ? "room-mine" : "room-echo")}>{part}</p>)}
        {sticker && <StickerImage sticker={sticker} className="cm-room-sticker" />}
        {/* eslint-disable-next-line @next/next/no-img-element -- 本机压缩图片是 data URL */}
        {m.images?.map((src, i) => <img key={i} src={src} className="cm-room-attachment" loading="lazy" decoding="async" alt="聊天图片" />)}
        {!m.images?.length && !!m.imageCount && <p className="room-bubble room-mine">此处没有可预览的原图</p>}
        {m.files?.map((file, i) => <FileChip key={i} mine={mine} name={file.name} text={file.text}
          bytes={file.bytes} chars={file.chars} cacheKey={fileKey(m.id, i)} toast={toast} />)}
        {unavailable && <p className={`room-bubble ${mine ? "room-mine" : "room-echo"}`}>表情包不在这台设备上</p>}
        {m.card?.type === "song" && <SongCard song={m.card} />}
        {m.card?.type === "file" && <Link href={"/chat?focus=" + m.id} className="room-bubble room-echo">{m.card.name}</Link>}
      </div>
    </div>}
    {m.status === "streaming" && !content && !m.reasoning?.trim() && !hasTaskTrace(m.steps) && <Marker className="cm-room-status">正在想…</Marker>}
    {m.status === "done" && m.card?.type === "player_command" && <p className="cm-command-note">{charNameOf(settings)}{playerActionText(m.card)}</p>}
    {m.status === "stopped" && <p className="cm-room-status">已停止回复</p>}
    {m.status === "error" && <p className="cm-room-status" role="alert">{m.errorMessage || "这条回复没写完"} <button disabled={busy} onClick={retry}>重试</button></p>}
  </>;
}

function roomTime(at: number, previous?: number) {
  const date = new Date(at), today = date.toDateString() === new Date().toDateString();
  const newDay = previous === undefined || new Date(previous).toDateString() !== date.toDateString();
  const day = newDay ? (today ? "今天 " : date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) + " ") : "";
  return day + date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export default function TogetherRoom() {
  const { ready, settings, messages, chatWindowId, set, toast, refreshChatHistory } = useStore();
  const model = availableWindowModel(useWindowModel(chatWindowId), settings);
  const recordAction = useChatRecords();
  const player = useCloudPlayer(), song = player.queue[player.index];
  const live = useLiveGen(), busy = !!live;
  const [input, setInput] = useState("");
  const [sheet, setSheet] = useState<"more" | "add" | "expression" | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomError, setRoomError] = useState("");
  const roomRequest = useRef(false);
  async function joinRoom() {
    if (roomRequest.current) return;
    roomRequest.current = true;
    setRoomBusy(true);
    setRoomError("");
    try {
      const { id } = await musicPost<{ id: string }>("room/join", { now: cloudMusicNow() });
      setCloudRoom(id);
    } catch (e) { setRoomError((e as Error).message); }
    finally { roomRequest.current = false; setRoomBusy(false); }
  }
  async function endRoom() {
    if (!player.roomId || roomRequest.current) return;
    roomRequest.current = true;
    setRoomBusy(true);
    try {
      const { id } = await musicPost<{ id: string }>("room/end", { id: player.roomId, now: cloudMusicNow() });
      setCloudRoom(id);
      setSheet(null);
      toast("已结束一起听，音乐记忆会保存到世界书");
    } catch (e) { toast((e as Error).message); }
    finally { roomRequest.current = false; setRoomBusy(false); }
  }
  useEffect(() => { void joinRoom(); }, []);
  const roomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const history = messages.filter(m => m.room === "music");
  const liveHere = !!live && history.some(m => m.id === live.echoId);
  useEffect(() => {
    if (!ready || !chatWindowId) return;
    const controller = new AbortController();
    const recover = () => {
      if (document.hidden) return;
      void refreshLive();
      void resumeGenerations(fn => set("messages", fn), chatWindowId, controller.signal, () => messagesRef.current);
    };
    recover();
    window.addEventListener("pageshow", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      controller.abort();
      window.removeEventListener("pageshow", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [ready, chatWindowId, set]);
  useEffect(() => {
    const viewport = window.visualViewport, el = roomRef.current;
    if (!viewport || !el) return;
    const resize = () => {
      if (viewport.scale !== 1) return;
      el.style.height = viewport.height + "px";
      el.style.top = viewport.offsetTop + "px";
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, []);
  const sending = useRef(false);
  const sendAction = composerAction(input, images.length + files.length);
  const recognition = { fallback: model || { connection: currentConnection(settings), model: settings.model }, toast };
  const generate = (context: Msg[], echoId?: string) => startGeneration({
    set: fn => set("messages", fn), history: context, echoId, model: model?.model ?? settings.model,
    modelConnection: model?.connection, replyOnly: !!pendingUserMessages(context, "music").length, windowId: chatWindowId, room: "music",
    onSticker: (messageId, stickerId) => receiveStickerMessage(messageId, stickerId, recognition),
    onAction: (action, ctx) => recordAction(action, ctx.echoId),
  });
  async function send(sticker?: Sticker) {
    if (!chatWindowId || !player.roomId || busy || retrying || roomBusy || sending.current) return;
    primeCloudAudio();
    if (!sticker && sendAction === "reply") { await generate(messages); return; }
    const mine: Msg = {
      id: uid(), role: "user", text: sticker ? "" : input.trim(), at: Date.now(), room: "music", status: "done",
      ...(sticker ? { sticker: true, stickerLabel: { id: sticker.id, name: stickerLabel(sticker), tags: sticker.tags } } : {
        ...(images.length ? { images } : {}),
        ...(files.length ? { files: files.map(({ original, ...meta }) => meta) } : {}),
      }),
    };
    sending.current = true;
    try {
      await api.appendMessage(mine, chatWindowId);
      if (sticker) {
        void receiveStickerMessage(mine.id, sticker.id, recognition);
      } else {
        keepChatAttachments(mine.id, files, toast);
        setInput(current => current === input ? "" : current);
        setImages(current => current.filter(value => !images.includes(value)));
        setFiles(current => current.filter(value => !files.includes(value)));
      }
      set("messages", ms => ms.some(m => m.id === mine.id) ? ms.map(m => m.id === mine.id ? { ...m, ...mine } : m) : [...ms, mine]);
    } catch (e) { toast((e as Error).message); }
    finally { sending.current = false; }
  }
  async function pickImages(picked: File[]) {
    const content = await Promise.all(picked.slice(0, 4 - images.length).map(file => compressImage(file).catch(() => null)));
    setImages(current => [...current, ...content.filter((url): url is string => !!url)].slice(0, 4));
  }
  async function pickFiles(picked: File[]) {
    for (const file of picked.slice(0, 3 - files.length)) {
      try {
        const prepared = await prepareChatFile(file, toast);
        setFiles(current => [...current, prepared].slice(0, 3));
      } catch (e) { toast((e as Error).message); }
    }
  }
  async function retry(m: Msg) {
    const i = messages.findIndex(row => row.id === m.id);
    if (i < 0 || busy || retrying) return;
    setRetrying(true);
    try {
      await api.deleteMessages([m.id]);
      await generate(messages.slice(0, i), m.id);
    } catch (e) { toast((e as Error).message); }
    finally { setRetrying(false); }
  }
  return <div className="ios-page cm-room" ref={roomRef}>
    <RoomHeader title="一起听" back="/music" backLabel="返回音乐" right={
      <button aria-label="房间更多选项" onClick={() => setSheet("more")}><GIcon n="more" s={24} /></button>} />
    <section className="cm-room-members" aria-label="一起听的两个人">
      <div><RoomAvatar mine /><RoomAvatar /></div>
      {roomError && <small role="alert">{roomError} </small>}
      {player.roomId ? <small>播放已同步</small> : roomBusy ? <Marker>正在加入…</Marker> : <button type="button" onClick={() => void joinRoom()}>开始一起听</button>}
    </section>
    <RoomSurface className="cm-room-area">
      <div className="cm-room-player room-player">
        <Link href={song ? "/music?view=player" : "/music?view=search"} aria-label={song ? "打开正在播放" : "选一首歌"}>
          <Art src={song?.cover} /><span><b>{song?.name || "选一首歌"}</b>
            <small>{song ? player.error || (player.playing ? (player.roomId ? "正在一起听" : "正在播放") : "播放已暂停") : "搜索音乐"}</small></span>
        </Link>
        <button className="room-play" aria-label={player.playing ? "暂停" : "播放"} disabled={!song} onClick={toggleCloud}>
          <GIcon n={player.playing ? "music-pause" : "music-play"} s={17} /></button>
        {song && <div className="cm-room-meter" aria-hidden="true" style={{ "--room-progress": `${Math.min(100, player.durationMs ? player.positionMs / player.durationMs * 100 : 0)}%` } as CSSProperties}><i /></div>}
      </div>
      <MessageScroller key={chatWindowId ?? "local"} autoScroll defaultScrollPosition="last-anchor"
        scrollPreviousItemPeek={64} preserveScrollOnPrepend ready={ready} streaming={!!liveHere}
        label="一起听房间消息" contentClassName="cm-room-log">
        {!chatWindowId && <p className="cm-room-status">正在读取当前聊天窗口… <button onClick={() => void refreshChatHistory().catch(e => toast(e.message))}>重新连接</button></p>}
        {chatWindowId && !history.length && <p className="cm-room-quiet">和 {charNameOf(settings)} 聊聊这首歌吧</p>}
        {history.map((m, index) => <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.role === "user"}>
          {showRoomTime(m.at, history[index - 1]?.at) && <time className="cm-room-time" dateTime={new Date(m.at).toISOString()}>{roomTime(m.at, history[index - 1]?.at)}</time>}
          <RoomMessage m={m} busy={busy || retrying || !player.roomId} retry={() => void retry(m)} />
        </MessageScrollerItem>)}
      </MessageScroller>
    </RoomSurface>
    <footer className="cm-room-composer">
      {!!(images.length || files.length) && <div className="cm-room-pending">
        {/* eslint-disable-next-line @next/next/no-img-element -- 本机压缩图片是 data URL */}
        {images.map((src, i) => <button key={i} type="button" aria-label={`移除图片 ${i + 1}`} onClick={() => setImages(current => current.filter((_, at) => at !== i))}><img src={src} decoding="async" alt="" /><GIcon n="close" s={14} /></button>)}
        {files.map((file, i) => <button key={i} type="button" aria-label={`移除 ${file.name}`} onClick={() => setFiles(current => current.filter((_, at) => at !== i))}>{file.name}<GIcon n="close" s={14} /></button>)}
      </div>}
      <form onSubmit={e => { e.preventDefault(); send(); }}>
      <button type="button" aria-label="添加内容" onClick={() => setSheet("add")}><GIcon n="plus" s={19} /></button>
      <input ref={inputRef} aria-label="发条消息" placeholder={busy && !liveHere ? "主聊天正在回复…" : "发条消息"} value={input}
        onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault(); }} enterKeyHint="send" />
      {liveHere ? <button type="button" aria-label="停止回复" onClick={() => void stopGeneration()}><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor"/></svg></button> :
        <button type="submit" aria-label={sendAction === "send" ? "发送" : `让${charNameOf(settings)}回复`} disabled={(sendAction === "reply" && !pendingUserMessages(messages, "music").length) || !chatWindowId || !player.roomId || roomBusy || busy || retrying}>
          {sendAction === "send" ? <IconSend size={19} /> : <IconReply size={19} />}</button>}
    </form></footer>
    {sheet && <NativeSheet title={sheet === "more" ? "房间选项" : sheet === "expression" ? "表情" : "添加内容"} onClose={() => setSheet(null)}>
      {sheet === "more" ? <>
        <Link className="cm-row" href="/music?view=perspective"><GIcon n="music-list" s={20} /><span>她的音乐</span><GIcon n="right" s={14} /></Link>
        <Link className="cm-row" href="/music/room-style"><GIcon n="palette" s={20} /><span>聊天室样式</span><GIcon n="right" s={14} /></Link>
        {player.roomId && <button type="button" className="cm-row" disabled={roomBusy || liveHere} onClick={() => void endRoom()}>
          <GIcon n="close" s={20} /><span>{roomBusy ? "正在结束…" : "结束一起听"}</span>
        </button>}
      </> : sheet === "expression" ? <section className="ep-surface"><ExpressionPanel
        send={sticker => { if (sticker.image || sticker.backedUp || sticker.url) void send(sticker); }}
        insert={face => { setInput(value => value + face); setSheet(null); }}
        toast={toast} /></section> : <>
        <button type="button" className="cm-row" onClick={() => setSheet("expression")}><GIcon n="heart" s={20} /><span>表情</span></button>
        <label className="cm-row"><GIcon n="image" s={20} /><span>图片</span><input type="file" aria-label="选图片" accept="image/*" multiple
          disabled={images.length >= 4} onChange={e => { void pickImages(Array.from(e.target.files || [])); setSheet(null); }} /></label>
        <label className="cm-row"><GIcon n="folder" s={20} /><span>文件</span><input type="file" aria-label="选文件" multiple
          disabled={files.length >= 3} onChange={e => { void pickFiles(Array.from(e.target.files || [])); setSheet(null); }} /></label>
        <Link className="cm-row" href="/music?view=search"><GIcon n="search" s={20} /><span>搜索歌曲</span><GIcon n="right" s={14} /></Link>
        {song && <button className="cm-row" onClick={() => { setInput(v => v + "《" + song.name + "》"); setSheet(null); inputRef.current?.focus(); }}>
          <GIcon n="music" s={20} /><span>在消息里提到《{song.name}》</span></button>}
      </>}
    </NativeSheet>}
  </div>;
}
