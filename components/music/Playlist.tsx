"use client";

import { useRef, useState, type PointerEvent } from "react";
import { GIcon } from "@/components/glass/Wall";
import { GSheet } from "@/components/home/Sheets";
import { downscale } from "@/lib/idb";
import { musicText, type MusicTrack, type PlaybackMode } from "@/lib/music-data";
import type { MusicChange } from "@/lib/music-db";
import { MusicCover } from "./MusicCover";
import { useMusic } from "./MusicProvider";

const MODES: [PlaybackMode, string][] = [["sequence", "顺序"], ["repeat", "单曲循环"], ["shuffle", "随机"]];
const AUDIO_TYPES = ".mp3,.m4a,.aac,.wav,.flac,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/flac";
const IMAGE_TYPES = "image/jpeg,image/png,image/webp,image/gif";
type Drop = { id: string; after: boolean };

function TrackForm({ track, onClose, onChange }: {
  track: MusicTrack; onClose: () => void; onChange: (change: MusicChange) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist);
  const [cover, setCover] = useState<File>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const patch = { title: musicText(title) || track.title, artist: musicText(artist), ...(cover ? { cover: await downscale(cover, 512) } : {}) };
      if (await onChange({ kind: "edit", id: track.id, patch })) onClose();
    } finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true);
    try {
      if (await onChange({ kind: "delete", id: track.id })) onClose();
    } finally { setBusy(false); }
  }

  return <form className="music-edit" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <label>歌名<input className="fld" value={title} maxLength={180} onChange={(event) => setTitle(event.target.value)} /></label>
    <label>歌手<input className="fld" value={artist} maxLength={180} onChange={(event) => setArtist(event.target.value)} /></label>
    <div className="music-edit-cover">
      <MusicCover cover={cover ?? track.cover} />
      <label className="music-file-button">
        换封面<input type="file" accept={IMAGE_TYPES} disabled={busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file && IMAGE_TYPES.split(",").includes(file.type)) setCover(file);
        }} />
      </label>
    </div>
    <div className="music-edit-buttons">
      <button type="button" className="music-delete" disabled={busy} onClick={() => void remove()}>删除歌曲</button>
      <button type="button" disabled={busy} onClick={onClose}>取消</button>
      <button type="submit" disabled={busy}>保存</button>
    </div>
  </form>;
}

export function Playlist({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tracks, mode, current, position, change, select, importFiles, ready, error } = useMusic();
  const [editing, setEditing] = useState<string>();
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState("");
  const [drop, setDrop] = useState<Drop>();
  const drag = useRef<{ id: string; group: string; pointer: number }>();
  const editTrack = tracks.find(({ id }) => id === editing);

  async function write(update: MusicChange) {
    try { await change(update); setMessage(""); return true; }
    catch { setMessage("歌单保存失败，请重试"); return false; }
  }
  async function pick(files: File[]) {
    setImporting(true);
    setMessage("");
    try {
      const { added, skipped } = await importFiles(files);
      setMessage(skipped.length ? `导入 ${added} 首。当前设备无法读取：${skipped.join("、")}` : `已导入 ${added} 首`);
    } catch {
      setMessage("导入失败，请检查设备存储空间后重试");
    } finally {
      setImporting(false);
    }
  }

  function setTarget(event: PointerEvent<HTMLButtonElement>) {
    const moving = drag.current;
    if (!moving || moving.pointer !== event.pointerId) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-music-track]");
    const sheet = event.currentTarget.closest(".gsheet");
    const frame = sheet?.getBoundingClientRect();
    if (frame && event.clientY < frame.top + 28) sheet?.scrollBy(0, -16);
    else if (frame && event.clientY > frame.bottom - 30) sheet?.scrollBy(0, 16);
    if (!hit?.dataset.musicTrack || hit.dataset.musicTrack === moving.id || hit.dataset.musicGroup !== moving.group) {
      setDrop(undefined);
      return undefined;
    }
    const rect = hit.getBoundingClientRect();
    const next = { id: hit.dataset.musicTrack, after: event.clientY > rect.top + rect.height / 2 };
    setDrop(next);
    return next;
  }

  function row(track: MusicTrack, group: string, tracksInGroup: MusicTrack[], index: number) {
    const active = current?.id === track.id;
    function move(direction: -1 | 1) {
      const target = tracksInGroup[index + direction];
      if (target) void write({ kind: "move", id: track.id, target: target.id, after: direction > 0 });
    }
    return <li key={track.id} className="music-track-row" data-music-track={track.id} data-music-group={group}
      data-drop={drop?.id === track.id ? (drop.after ? "after" : "before") : undefined}>
      <button type="button" className="music-track-select" aria-current={active ? "true" : undefined} onClick={() => select(track.id)}>
        <MusicCover cover={track.cover} />
        <span><strong>{track.title}</strong><small>{track.artist || "未知歌手"}</small></span>
        {active && position.playing && <GIcon n="music" s={15} />}
      </button>
      <button type="button" className="music-star" aria-label={`收藏 ${track.title}`} aria-pressed={track.favorite}
        onClick={() => void write({ kind: "favorite", id: track.id })}><GIcon n="star" s={17} /></button>
      <button type="button" aria-label={`编辑 ${track.title}`} onClick={() => { setEditing(track.id); setMessage(""); }}><GIcon n="pen" s={17} /></button>
      <button type="button" className="music-grip" aria-label={`排序 ${track.title}，可用上下方向键`}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          move(event.key === "ArrowUp" ? -1 : 1);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          drag.current = { id: track.id, group, pointer: event.pointerId };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={setTarget}
        onPointerUp={(event) => {
          const target = setTarget(event);
          if (drag.current?.id === track.id && target) void write({ kind: "move", id: track.id, target: target.id, after: target.after });
          drag.current = undefined; setDrop(undefined);
        }}
        onPointerCancel={() => { drag.current = undefined; setDrop(undefined); }}
        onLostPointerCapture={() => { drag.current = undefined; setDrop(undefined); }}>
        <GIcon n="music-grip" s={17} />
      </button>
    </li>;
  }

  const groups = [
    { name: "收藏", tracks: tracks.filter(({ favorite }) => favorite) },
    { name: "歌曲", tracks: tracks.filter(({ favorite }) => !favorite) },
  ];

  return <GSheet open={open} onClose={onClose}>
    <div className="sh-h"><b><GIcon n="music-list" s={20} />{editTrack ? "编辑歌曲" : "歌单"}</b><button onClick={editTrack ? () => setEditing(undefined) : onClose}>完成</button></div>
    {editTrack ? <>
      <TrackForm key={editTrack.id} track={editTrack} onClose={() => setEditing(undefined)} onChange={write} />
      {message && <p className="music-message" role="status">{message}</p>}
    </> : <>
      <label className={`gbtn music-file-button ${importing ? "busy" : ""}`}>
        <GIcon n="plus" s={19} />{importing ? "正在导入…" : "导入歌曲"}
        <input type="file" multiple accept={AUDIO_TYPES} disabled={importing} onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) void pick(files);
        }} />
      </label>
      {message && <p className="music-message" role="status">{message}</p>}
      <div className="seg music-modes" aria-label="播放方式">
        {MODES.map(([value, label]) => <button key={value} type="button" className={value === mode ? "on" : ""} aria-pressed={value === mode}
          onClick={() => void write({ kind: "mode", mode: value })}>{label}</button>)}
      </div>
      {!tracks.length && <p className="music-list-empty">{ready ? "还没有歌 ( ˘ᵕ˘ ) 点这里导入" : error || "正在读取歌单…"}</p>}
      {groups.filter((group) => group.tracks.length).map((group) => <section className="music-group" key={group.name}>
        <h3>{group.name}</h3><ul>{group.tracks.map((track, index) => row(track, group.name, group.tracks, index))}</ul>
      </section>)}
    </>}
  </GSheet>;
}
