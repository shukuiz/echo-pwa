"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";
import { lineAt, songTime, type LyricLine } from "@/lib/cloud-music";
import { stepCloud, toggleCloud, useCloudPlayer } from "@/lib/cloud-player";
import type { MusicWidgetStyle } from "@/lib/music-widget";
import { Art } from "./CloudControls";
import { MusicCover } from "./MusicCover";
import { useMusic } from "./MusicProvider";

type Layout = { variant: MusicWidgetStyle; small: boolean };
type Display = {
  cover: ReactNode; title: string; artist?: string; playing?: boolean; together?: boolean; lyrics?: LyricLine[];
  time?: number; duration?: number; instrumental?: boolean; error?: string; showLyrics?: boolean;
  toggle?: () => void; step?: (delta: -1 | 1) => void; open?: () => void;
};

function RollingLyrics({ lines, time }: { lines: LyricLine[]; time: number }) {
  const row = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const index = lineAt(lines, time);
  useEffect(() => {
    const item = row.current, container = list.current;
    if (item && container) {
      const top = item.offsetTop - container.clientHeight * .28;
      container.scrollTo({ top, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  }, [index, lines]);
  return <div className="music-widget-lyrics" ref={list}>
    {lines.map((line, i) => <p key={i} ref={i === index ? row : null} aria-current={i === index ? "true" : undefined}>{line.text}</p>)}
  </div>;
}

function WidgetDisplay({ variant, small, cover, title, artist, playing, together, lyrics, time = 0, duration = 0, instrumental, error, toggle, step, open, showLyrics = true }: Layout & Display) {
  const control = (icon: string, label: string, action?: () => void, play = false) =>
    <button data-home-control type="button" className={play ? "music-widget-play" : undefined} onClick={action} disabled={!action}
      tabIndex={open ? undefined : -1} aria-label={label}><GIcon n={icon} s={small ? 16 : 22} /></button>;
  const play = control(playing ? "music-pause" : "music-play", playing ? "暂停" : "播放", toggle, true);
  const progress = <div className={`music-widget-progress${time > 0 ? "" : " resting"}`} aria-hidden="true"><i style={{ width: `${Math.min(100, duration ? time / duration * 100 : 0)}%` }} /></div>;
  return <div className={`music-widget music-widget-${variant}${small ? " music-widget-small" : ""}`}>
    {open && <button type="button" className="music-widget-open" aria-label={`打开音乐，${title}`} onClick={event => { if (event.detail === 0) open(); }} />}
    <div className="music-widget-art">{cover}</div>
    <div className="music-widget-info">
      {together && <span className="music-widget-together"><GIcon n="headphones" s={13} />echo 也在听</span>}
      <strong title={title}>{title}</strong>
      <span className="music-widget-artist">{artist}</span>
      {error && <small className="music-widget-error" role="status">{error}</small>}
    </div>
    {variant === "b" && <>
      {showLyrics && lyrics?.length ? <RollingLyrics lines={lyrics} time={time} /> :
        <p className="music-widget-lyrics">{showLyrics ? (instrumental ? "纯音乐，请欣赏" : "暂无歌词") : null}</p>}
      <div className="music-widget-meter">{progress}<div><span>{songTime(time)}</span><span>−{songTime(duration - time)}</span></div></div>
    </>}
    {!small && (variant === "d" || variant === "e") && progress}
    <div className="music-widget-controls">
      {!small && control("music-prev", "上一首", step && (() => step(-1)))}
      {play}
      {!small && control("music-next", "下一首", step && (() => step(1)))}
    </div>
  </div>;
}

export function CloudMusicWidget({ editing, open, ...layout }: Layout & { editing: boolean; open: () => void }) {
  const p = useCloudPlayer(), song = p.queue[p.index];
  return <WidgetDisplay {...layout} cover={<Art src={song?.cover} />} title={song?.name || "打开音乐"} artist={song?.artists}
    playing={p.playing} together={!!p.roomId} lyrics={p.lyrics} showLyrics={p.widgetLyrics} instrumental={p.instrumental}
    time={p.positionMs} duration={p.durationMs} error={p.error} open={editing ? undefined : open}
    toggle={!editing && song ? toggleCloud : undefined} step={!editing && song ? delta => void stepCloud(delta) : undefined} />;
}

export function LocalMusicWidget({ editing, open, ...layout }: Layout & { editing: boolean; open: () => void }) {
  const p = useMusic(), track = p.current ?? p.tracks[0];
  return <WidgetDisplay {...layout} cover={<MusicCover cover={track?.cover} />} title={track?.title || "打开本地歌单"} artist={track?.artist}
    playing={p.position.playing} time={p.position.time * 1000} duration={p.position.duration * 1000}
    error={p.error} open={editing ? undefined : open} toggle={!editing && track ? p.toggle : undefined} step={!editing && track ? p.advance : undefined} />;
}
