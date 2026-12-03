"use client";

import Link from "next/link";
import { GIcon } from "@/components/glass/Wall";
import { lineAt, songTime, type Song } from "@/lib/cloud-music";
import { playCard, stepCloud, toggleCloud, useCloudPlayer } from "@/lib/cloud-player";

export function Art({ src, className = "" }: { src?: string; className?: string }) {
  return src ? <img className={"cm-art " + className} src={src} alt="" referrerPolicy="no-referrer" /> :
    <span className={"cm-art cm-noart " + className}><GIcon n="music" /></span>;
}
export function PlayButton({ playing, run = toggleCloud, disabled = false }: { playing: boolean; run?: () => void; disabled?: boolean }) {
  return <button type="button" className="cm-play" data-home-control aria-label={playing ? "暂停" : "播放"} disabled={disabled} onClick={run}><GIcon n={playing ? "music-pause" : "music-play"} s={21} /></button>;
}
export function Skip({ next, disabled = false }: { next?: boolean; disabled?: boolean }) {
  return <button data-home-control type="button" disabled={disabled} aria-label={next ? "下一首" : "上一首"} onClick={() => void stepCloud(next ? 1 : -1)}><GIcon n={next ? "music-next" : "music-prev"} s={26} /></button>;
}
export function SongCard({ song }: { song: Song }) {
  const p = useCloudPlayer(), active = p.queue[p.index]?.id === song.id;
  return <button className="cm-song-card" type="button" aria-label={`播放 ${song.name}`} onClick={() => active ? toggleCloud() : playCard(song)}>
    <Art src={song.cover} /><span><strong>{song.name}</strong><small>{song.artists}</small>{active && p.error && <small role="status">{p.error}</small>}</span>
    <i><GIcon n={active && p.playing ? "music-pause" : "music-play"} s={15} /></i>
  </button>;
}
export function ListeningPill() {
  const p = useCloudPlayer(), song = p.queue[p.index];
  return p.playing && p.aware && song ? <Link className="cm-pill cm-chat-pill" href="/music?view=player"><GIcon n="music" s={13} />正在一起听 · {song.name} {songTime(p.positionMs)}</Link> : null;
}
export function CloudWidget({ editing }: { editing: boolean }) {
  const p = useCloudPlayer(), song = p.queue[p.index], line = lineAt(p.lyrics, p.positionMs);
  return <div className="cm-widget">
    <Art src={song?.cover} /><div><small>{p.playing ? (p.aware ? "正在播放 · echo 也在听" : "正在播放") : song ? "上次听到" : "网易云音乐"}</small>
    <strong>{song?.name || "打开音乐"}</strong><span>{p.error || (p.widgetLyrics && p.lyrics[line]?.text) || song?.artists}</span>
    <footer><Skip disabled={editing || !song} /><PlayButton playing={p.playing} disabled={editing || !song} /><Skip next disabled={editing || !song} /></footer></div>
  </div>;
}
