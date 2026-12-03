"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { NativeSheet } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { Art, SongCard } from "@/components/music/CloudControls";
import { RoomAvatar } from "@/components/music/RoomAvatar";
import { RoomHeader } from "@/components/music/RoomHeader";
import { RoomSurface } from "@/components/music/room-style/RoomSurface";
import { StickerImage, useMessageExpression } from "@/components/chat/StickerImage";
import { useChatRecords } from "@/components/chat/useChatRecords";
import { api } from "@/lib/api";
import { primeCloudAudio, toggleCloud, useCloudPlayer } from "@/lib/cloud-player";
import { inlineTr } from "@/lib/echo-actions";
import { refreshLive, resumeGenerations, startGeneration, stopGeneration, useLiveGen } from "@/lib/generation";
import { uid, type Msg } from "@/lib/model";
import { useStore } from "@/lib/store";
import { availableWindowModel, useWindowModel } from "@/lib/window-model";

function RoomMessage({ m, busy, retry }: { m: Msg; busy: boolean; retry: () => void }) {
  const mine = m.role === "user";
  const { text, sticker } = useMessageExpression(m);
  const content = Boolean(text || sticker || m.card?.type === "song" || m.card?.type === "file");
  return <>
    {content && <div className={"cm-room-line" + (mine ? " mine" : "")}>
      <RoomAvatar mine={mine} />
      <div className="cm-room-parts">
        {text && <p className={"room-bubble " + (mine ? "room-mine" : "room-echo")}>{mine ? text : inlineTr(text)}</p>}
        {sticker && <StickerImage sticker={sticker} className="cm-room-sticker" />}
        {m.card?.type === "song" && <SongCard song={m.card} />}
        {m.card?.type === "file" && <Link href={"/chat?focus=" + m.id} className="room-bubble room-echo">{m.card.name}</Link>}
      </div>
    </div>}
    {m.status === "streaming" && !content && <p className="cm-room-status">正在想…</p>}
    {m.status === "done" && m.card?.type === "player_command" && <p className="cm-command-note">{m.card.label}</p>}
    {m.status === "stopped" && <p className="cm-room-status">已停止回复</p>}
    {m.status === "error" && <p className="cm-room-status" role="alert">{m.errorMessage || "这条回复没写完"} <button disabled={busy} onClick={retry}>重试</button></p>}
  </>;
}

export default function TogetherRoom() {
  const { ready, settings, messages, chatWindowId, set, toast, refreshChatHistory } = useStore();
  const model = availableWindowModel(useWindowModel(chatWindowId), settings);
  const recordAction = useChatRecords();
  const player = useCloudPlayer(), song = player.queue[player.index];
  const live = useLiveGen(), busy = !!live;
  const [input, setInput] = useState("");
  const [sheet, setSheet] = useState<"more" | "add" | null>(null);
  const [retrying, setRetrying] = useState(false);
  const roomRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const follow = useRef(true);
  const history = messages.filter(m => m.room === "music");
  const liveHere = !!live && history.some(m => m.id === live.echoId);
  useEffect(() => {
    if (!ready) return;
    const recover = () => {
      if (document.hidden) return;
      void refreshLive();
      void resumeGenerations(fn => set("messages", fn));
    };
    recover();
    window.addEventListener("pageshow", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      window.removeEventListener("pageshow", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [ready, set]);
  useEffect(() => {
    const viewport = window.visualViewport, el = roomRef.current;
    if (!viewport || !el) return;
    const resize = () => {
      if (viewport.scale !== 1) return;
      el.style.height = viewport.height + "px";
      el.style.top = viewport.offsetTop + "px";
      const list = listRef.current;
      if (list && follow.current) list.scrollTop = list.scrollHeight;
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, []);
  useEffect(() => {
    const el = listRef.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const generate = (context: Msg[], echoId?: string) => startGeneration({
    set: fn => set("messages", fn), history: context, echoId, model: model?.model ?? settings.model,
    modelConnection: model?.connection, onActions: (actions, ctx) => actions.forEach(a => recordAction(a, ctx.echoId)),
  });
  function send() {
    const text = input.trim();
    if (!text || !chatWindowId || busy || retrying) return;
    primeCloudAudio();
    const mine: Msg = { id: uid(), role: "user", text, at: Date.now(), room: "music", status: "done" };
    follow.current = true;
    set("messages", ms => [...ms, mine]);
    setInput("");
    void generate([...messages, mine]);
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
      <div><RoomAvatar mine /><RoomAvatar /></div><small>播放已同步</small>
    </section>
    <RoomSurface className="cm-room-area">
      <div className="cm-room-player room-player">
        <Link href={song ? "/music?view=player" : "/music?view=search"} aria-label={song ? "打开正在播放" : "选一首歌"}>
          <Art src={song?.cover} /><span><b>{song?.name || "选一首歌"}</b>
            <small>{song ? player.error || (player.playing ? "正在一起听" : "播放已暂停") : "搜索音乐"}</small></span>
        </Link>
        <button className="room-play" aria-label={player.playing ? "暂停" : "播放"} disabled={!song} onClick={toggleCloud}>
          <GIcon n={player.playing ? "music-pause" : "music-play"} s={17} /></button>
      </div>
      <div className="cm-room-log" role="log" aria-label="一起听房间消息" ref={listRef}
        onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 50; }}>
        {!chatWindowId && <p className="cm-room-status">正在读取当前聊天窗口… <button onClick={() => void refreshChatHistory().catch(e => toast(e.message))}>重新连接</button></p>}
        {chatWindowId && !history.length && <p className="cm-room-quiet">和 {settings.charName || "echo"} 聊聊这首歌吧</p>}
        {history.map(m => <RoomMessage key={m.id} m={m} busy={busy || retrying} retry={() => void retry(m)} />)}
      </div>
    </RoomSurface>
    <footer className="cm-room-composer"><form onSubmit={e => { e.preventDefault(); send(); }}>
      <button type="button" aria-label="添加音乐" onClick={() => setSheet("add")}><GIcon n="plus" s={19} /></button>
      <input ref={inputRef} aria-label="发条消息" placeholder={busy && !liveHere ? "主聊天正在回复…" : "发条消息"} value={input}
        onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault(); }} enterKeyHint="send" />
      {liveHere ? <button type="button" aria-label="停止回复" onClick={() => void stopGeneration()}><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor"/></svg></button> :
        <button type="submit" aria-label="发送" disabled={!input.trim() || !chatWindowId || busy || retrying}>
          <svg aria-hidden width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="m3 4 18 8-18 8 3.5-8zM6.5 12H20"/></svg></button>}
    </form></footer>
    {sheet && <NativeSheet title={sheet === "more" ? "房间选项" : "添加音乐"} onClose={() => setSheet(null)}>
      {sheet === "more" ? <>
        <Link className="cm-row" href="/music?view=perspective"><GIcon n="music-list" s={20} /><span>她的音乐</span><GIcon n="right" s={14} /></Link>
        <Link className="cm-row" href="/music/room-style"><GIcon n="palette" s={20} /><span>聊天室样式</span><GIcon n="right" s={14} /></Link>
      </> : <>
        <Link className="cm-row" href="/music?view=search"><GIcon n="search" s={20} /><span>搜索歌曲</span><GIcon n="right" s={14} /></Link>
        {song && <button className="cm-row" onClick={() => { setInput(v => v + "《" + song.name + "》"); setSheet(null); inputRef.current?.focus(); }}>
          <GIcon n="music" s={20} /><span>在消息里提到《{song.name}》</span></button>}
      </>}
    </NativeSheet>}
  </div>;
}
