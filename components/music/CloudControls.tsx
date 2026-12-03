"use client";

import Link from "next/link";
import { useState } from "react";
import { musicCoverUrl } from "@/lib/music-cover";
import { GIcon } from "@/components/glass/Wall";
import { songTime, type Song } from "@/lib/cloud-music";
import { playCard, stepCloud, toggleCloud, useCloudPlayer } from "@/lib/cloud-player";

export function Art({ src, className = "", size = 96, eager = false }: { src?: string; className?: string; size?: number; eager?: boolean }) {
  const [corsFailed, setCorsFailed] = useState("");
  const url = src ? musicCoverUrl(src, size) : "";
  const cors = url !== src && corsFailed !== url;
  // eslint-disable-next-line @next/next/no-img-element -- 保持网易云原地址和 CORS 缓存模式
  return src ? <img key={cors ? url + "#cors" : url} className={"cm-art " + className} src={url} alt="" referrerPolicy="no-referrer"
    crossOrigin={cors ? "anonymous" : undefined} decoding="async" loading={eager ? "eager" : "lazy"}
    onError={cors ? () => setCorsFailed(url) : undefined} /> :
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
  return p.playing && p.roomId && song ? <Link className="cm-pill cm-chat-pill" href="/music?view=player"><GIcon n="music" s={13} />正在一起听 · {song.name} {songTime(p.positionMs)}</Link> : null;
}
