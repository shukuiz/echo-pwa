"use client";

import { CharName } from "@/lib/store";
import { useEffect, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { songTime, type LyricLine } from "@/lib/cloud-music";
import { cloudClock, stepCloud, toggleCloud, useCloudPlayer } from "@/lib/cloud-player";
import type { MusicWidgetStyle } from "@/lib/music-widget";
import { Art } from "./CloudControls";
import { playbackLyrics } from "@/lib/floating-lyrics";
import { useMusic } from "./MusicProvider";

type Layout = { variant: MusicWidgetStyle; small: boolean; showLyrics?: boolean };
type Display = {
  cover?: string | Blob; title: string; artist?: string; playing?: boolean; together?: boolean; lyrics?: LyricLine[];
  time?: number; duration?: number; error?: string;
  toggle?: () => void; step?: (delta: -1 | 1) => void; open?: () => void;
};

function WidgetArtwork({ cover, full }: { cover?: string | Blob; full: boolean }) {
  const [local, setLocal] = useState<{ cover: Blob; url?: string }>();
  const [art, setArt] = useState<{ current?: string; previous?: string; failed?: string }>({});
  const blob = cover instanceof Blob ? cover : undefined;
  useEffect(() => {
    if (!blob) return;
    const reader = new FileReader();
    reader.onload = () => setLocal({ cover: blob, url: String(reader.result) });
    reader.onerror = () => setLocal({ cover: blob });
    reader.readAsDataURL(blob);
    return () => { if (reader.readyState === FileReader.LOADING) reader.abort(); };
  }, [blob]);

  const reading = !!blob && local?.cover !== blob;
  const url = typeof cover === "string" ? cover : reading ? undefined : local?.cover === blob ? local?.url : undefined;
  const pending = url && url !== art.current && url !== art.failed ? url : undefined;
  const current = (reading || (url && url !== art.failed)) ? art.current : undefined;
  const previous = current ? art.previous : undefined;
  const layers = [...new Set([previous, current, pending])];
  return <div className="music-widget-art" aria-hidden="true">
    <div className="music-widget-cover">
      <span className="music-widget-cover-placeholder"><GIcon n="music" s={23} /></span>
      {layers.map(src => src && <Art key={src} src={src} eager size={full ? 640 : 256}
        className={src === pending ? "is-loading" : src === current ? "is-current" : "is-previous"}
        onLoad={() => {
          if (src === pending) setArt(state => ({ current: src, previous: state.current }));
        }}
        onUnavailable={() => { if (src === pending) setArt({ failed: src }); }} />)}
    </div>
  </div>;
}

function WidgetDisplay({ variant, small, cover, title, artist, playing, together, lyrics, time = 0, duration = 0, error, toggle, step, open, showLyrics = true }: Layout & Display) {
  const { current, next } = playbackLyrics(showLyrics ? lyrics ?? [] : [], time);
  const control = (icon: string, label: string, action?: () => void, play = false) =>
    <button data-home-control type="button" className={play ? "music-widget-play" : undefined} onClick={action} disabled={!action}
      tabIndex={open ? undefined : -1} aria-label={label}><GIcon n={icon} s={small ? 16 : 22} /></button>;
  const play = control(playing ? "music-pause" : "music-play", playing ? "暂停" : "播放", toggle, true);
  const progress = <div className={`music-widget-progress${time > 0 ? "" : " resting"}`} aria-hidden="true"><i style={{ width: `${Math.min(100, duration ? time / duration * 100 : 0)}%` }} /></div>;
  return <div className={`music-widget music-widget-${variant}${small ? " music-widget-small" : ""}`}>
    {open && <button type="button" className="music-widget-open" aria-label={`打开音乐，${title}`} onClick={event => { if (event.detail === 0) open(); }} />}
    <WidgetArtwork cover={cover} full={variant === "f"} />
    <div className="music-widget-info">
      {together && <span className="music-widget-together"><GIcon n="headphones" s={13} /><CharName /> 也在听</span>}
      <strong title={title}>{title}</strong>
      {current ? <div className="music-widget-lyrics">
        <span key={current.ms} className="music-widget-lyric-current">{current.text}</span>
        {!small && next && <span className="music-widget-lyric-next">{next.text}</span>}
      </div> : artist && <span className="music-widget-artist">{artist}</span>}
      {error && <small className="music-widget-error" role="status">{error}</small>}
    </div>
    {variant === "b" && <div className="music-widget-meter">{progress}<div><span>{songTime(time)}</span><span>−{songTime(duration - time)}</span></div></div>}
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
  return <WidgetDisplay {...layout} cover={song?.cover} title={song?.name || "打开音乐"} artist={song?.artists}
    playing={p.playing} together={!!p.roomId} lyrics={p.lyrics}
    time={cloudClock().ms} duration={p.durationMs} error={p.error} open={editing ? undefined : open}
    toggle={!editing && song ? toggleCloud : undefined} step={!editing && song ? delta => void stepCloud(delta) : undefined} />;
}

export function LocalMusicWidget({ editing, open, ...layout }: Layout & { editing: boolean; open: () => void }) {
  const p = useMusic(), track = p.current ?? p.tracks[0];
  return <WidgetDisplay {...layout} cover={track?.cover} title={track?.title || "打开本地歌单"} artist={track?.artist}
    playing={p.position.playing} time={p.position.time * 1000} duration={p.position.duration * 1000}
    error={p.error} open={editing ? undefined : open} toggle={!editing && track ? p.toggle : undefined} step={!editing && track ? p.advance : undefined} />;
}
