"use client";

import { GIcon } from "@/components/glass/Wall";
import { useStore } from "@/lib/store";
import { MusicCover } from "./MusicCover";
import { useMusic } from "./MusicProvider";

function formatTime(value: number) {
  const seconds = Math.max(0, Math.floor(value));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function MusicCard({ mini, editing, motion, onPlaylist }: {
  mini: boolean; editing: boolean; motion: boolean; onPlaylist: () => void;
}) {
  const { current, tracks, ready, error, position, toggle, advance, seek, change } = useMusic();
  const { toast } = useStore();
  const track = current ?? tracks[0];
  const { time, duration, playing } = position;
  if (!track) return (
    <button className="music-empty" type="button" data-home-control disabled={editing} onClick={onPlaylist}>
      <GIcon n="music" s={22} />
      <span>{ready ? "还没有歌 ( ˘ᵕ˘ ) 点这里导入" : error ? "读取歌单失败，点这里打开" : "正在读取歌单…"}</span>
    </button>
  );
  const favorite = () => { void change({ kind: "favorite", id: track.id }).catch(() => toast("收藏保存失败")); };
  const play = (large: boolean) => <button type="button" className={large ? "music-play" : undefined} data-home-control
    disabled={editing} onClick={toggle} aria-label={playing ? "暂停" : "播放"}>
    <GIcon n={playing ? "music-pause" : "music-play"} s={large ? 33 : 27} w={1.6} />
  </button>;
  return <div className={`music-card ${mini ? "music-mini" : ""}`}>
    <div className="music-heading">
      {mini ? <button type="button" className="music-mini-title" data-home-control disabled={editing} onClick={onPlaylist} aria-label={`打开歌单，${track.title}`}>
        <MusicCover cover={track.cover} /><strong>{track.title}</strong>
      </button> : <>
        <MusicCover cover={track.cover} />
        <div className="music-track-name">
          <strong>{track.title}</strong><span>{track.artist || "未知歌手"}</span>
        </div>
        <span className={`music-wave ${playing && motion ? "playing" : ""}`} aria-hidden="true"><i /><i /><i /><i /><i /></span>
      </>}
      {mini && play(false)}
    </div>
    {!mini && <>
      <div className="music-progress">
        <span>{formatTime(time)}</span>
        <input type="range" data-home-control aria-label="播放进度" aria-valuetext={formatTime(time)}
          min={0} max={duration || 1} step="any" value={time} disabled={editing || !duration}
          style={{ "--music-progress": `${duration ? time / duration * 100 : 0}%` } as React.CSSProperties}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
        <span>−{formatTime(Math.ceil(duration - time))}</span>
      </div>
      <div className="music-controls">
        <button type="button" className="music-star" data-home-control disabled={editing} aria-label="收藏歌曲" aria-pressed={track.favorite} onClick={favorite}><GIcon n="star" s={24} /></button>
        <button type="button" data-home-control disabled={editing} aria-label="上一首" onClick={() => advance(-1)}><GIcon n="music-prev" s={25} /></button>
        {play(true)}
        <button type="button" data-home-control disabled={editing} aria-label="下一首" onClick={() => advance(1)}><GIcon n="music-next" s={25} /></button>
        <button type="button" data-home-control disabled={editing} aria-label="打开歌单" onClick={onPlaylist}><GIcon n="music-list" s={23} /></button>
      </div>
    </>}
    {error && <span className="music-error" role="status">{error}</span>}
  </div>;
}
