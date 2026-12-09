"use client";

import { useEffect, useRef, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { NativeSheet } from "@/components/NativePage";
import { Art, PlayButton, Skip } from "@/components/music/CloudControls";
import { levels, lineAt, songTime, type Level, type Repeat } from "@/lib/cloud-music";
import { cloudLyricClock, configureCloud, playList, seekCloud, seekCloudLyric, useCloudPlayer } from "@/lib/cloud-player";
import { musicGet, musicPost } from "@/lib/music-api";
import type { Msg } from "@/lib/model";
import { useStore, charNameOf } from "@/lib/store";

export function Quality() {
  const p = useCloudPlayer();
  return <select aria-label="音质" value={p.level} onChange={e => configureCloud({ level: e.target.value as Level })}>
    {Object.entries(levels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>;
}
export default function NowPlaying({ close }: { close: () => void }) {
  const p = useCloudPlayer(), song = p.queue[p.index], line = lineAt(p.lyrics, cloudLyricClock().ms);
  const [sheet, setSheet] = useState<"queue" | "lyrics" | null>(null), [liked, setLiked] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const focus = useRef<HTMLButtonElement>(null);
  const { settings, set, toast } = useStore();
  const who = charNameOf(settings);
  useEffect(() => { const ac = new AbortController(); void musicGet<number[]>("likelist", {}, ac.signal).then(setLiked).catch(() => {}); return () => ac.abort(); }, []);
  useEffect(() => { if (sheet === "lyrics") focus.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [sheet, line]);
  async function like() {
    if (saving || !song) return;
    setSaving(true);
    const add = !liked.includes(song.id);
    try { await musicPost("like", { id: song.id, like: add }); setLiked(prev => add ? [...prev, song.id] : prev.filter(id => id !== song.id)); }
    catch (e) { toast((e as Error).message); } finally { setSaving(false); }
  }
  async function share() {
    if (!song || saving) return;
    setSaving(true);
    try {
      const message = await musicPost<Msg>("share", { id: song.id });
      set("messages", prev => prev.some(m => m.id === message.id) ? prev : [...prev, message]);
      toast("已分享到聊天");
    } catch (e) { toast((e as Error).message); } finally { setSaving(false); }
  }
  const modes: Repeat[] = ["列表循环", "单曲循环", "随机播放"];
  const progress = <>
    <input className="cm-range" type="range" aria-label="播放进度" min="0" max={p.durationMs || 1} step="100" value={Math.min(p.positionMs, p.durationMs)} onChange={e => seekCloud(e.target.valueAsNumber)} />
    <div className="cm-times"><span>{songTime(p.positionMs)}</span>{songTime(p.durationMs)}</div>
  </>;
  if (sheet === "lyrics") return <main className="cm-player cm-full-lyrics">
    <header><button aria-label="收起歌词" onClick={() => setSheet(null)}><GIcon n="chev" /></button>
      <div><strong>{song?.name}</strong><small>{song?.artists}</small></div><span /></header>
    <div className="cm-lyric-scroll" aria-label="完整歌词">
      {p.lyrics.length ? p.lyrics.map((lyric, i) => <button ref={i === line ? focus : undefined}
        className="cm-line" aria-current={i === line} key={i} onClick={() => seekCloudLyric(lyric.ms)}>
        {lyric.text}{lyric.translation && <small>{lyric.translation}</small>}
      </button>) : <p className="cm-empty">{p.instrumental ? "纯音乐，请欣赏" : "暂无歌词"}</p>}
    </div>
    <div className="cm-lyric-footer">
      {progress}
      <div className="cm-controls"><Skip /><PlayButton playing={p.playing} /><Skip next /></div>
    </div>
  </main>;
  return <main className="cm-player">
    <header><button onClick={close} aria-label="收起播放器"><GIcon n="chev" /></button>
    {p.roomId && song && <span className="cm-pill"><GIcon n="headphones" s={15} />{who} 也在听</span>}
    <button onClick={share} disabled={saving || !song} aria-label={`分享给${who}`} title={`分享给${who}`}><GIcon n="jump" /></button></header>
    {!song ? <p className="cm-empty">还没有选择歌曲</p> : <>
    <Art src={song.cover} className="cm-album" size={300} eager />
    <section className="cm-player-body"><div className="cm-title"><div><h1>{song.name}{song.trial && <small className="cm-trial-label">试听</small>}</h1><small>{[song.artists, song.album].filter(Boolean).join(" · ")}</small></div>
      <button disabled={saving} aria-label="喜欢这首歌" aria-pressed={liked.includes(song.id)} onClick={like}><GIcon n="heart" s={29} /></button></div>
      <button className="cm-lyrics" onClick={() => setSheet("lyrics")} aria-label="展开完整歌词">
        <span>{p.lyrics[line - 1]?.text || " "}</span><b>{p.lyrics[line]?.text || (p.lyrics.length ? "前奏" : p.instrumental ? "纯音乐，请欣赏" : "暂无歌词")}</b><span>{p.lyrics[line + 1]?.text || " "}</span>
      </button>
      {progress}
      {song.trial && song.durationMs > 0 && <small className="cm-trial-duration">全曲 {songTime(song.durationMs)}</small>}
      <div className="cm-controls"><button aria-label="随机播放" aria-pressed={p.mode === "随机播放"} onClick={() => configureCloud({ mode: p.mode === "随机播放" ? "列表循环" : "随机播放" })}>
        <svg viewBox="0 0 24 24"><path d="M3 5h2c5 0 8 14 13 14h3m-4-4 4 4-4 4M3 19h2c2 0 4-3 6-6m2-4c2-3 3-4 6-4h2m-4-4 4 4-4 4"/></svg></button>
        <Skip /><PlayButton playing={p.playing} /><Skip next />
        <button aria-label={`播放模式：${p.mode}`} title={p.mode} onClick={() => { const mode = modes[(modes.indexOf(p.mode) + 1) % modes.length]; configureCloud({ mode }); toast(mode); }}>
          <svg viewBox="0 0 24 24"><path d="M3 11V9a3 3 0 0 1 3-3h14m-4-4 4 4-4 4M21 13v2a3 3 0 0 1-3 3H4m4-4-4 4 4 4"/></svg>{p.mode === "单曲循环" && <sup>1</sup>}</button></div>
      <footer><Quality /><button onClick={() => setSheet("queue")}><GIcon n="music-list" s={17} />播放队列</button></footer>
      {p.error && <p role="alert">{p.error}</p>}
    </section></>}
    {sheet === "queue" && <NativeSheet title="播放队列" onClose={() => setSheet(null)}>
      <div className="cm-sheet-list">{p.queue.map((s, i) => <button key={i} className="cm-row" aria-current={i === p.index}
        onClick={() => { playList(p.queue, i, p.fm); setSheet(null); }}>
        <Art src={s.cover} /><span>{s.name}<small>{s.artists}</small></span>
        {i === p.index && <GIcon n="music" s={18} />}
      </button>)}</div>
    </NativeSheet>}
  </main>;
}
