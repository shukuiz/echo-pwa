import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { lehuiApi, type WorldSong } from "@/lib/lehui";
import { musicGet } from "@/lib/music-api";
import type { ListenRecord } from "@/lib/cloud-music";
import type { PlotSpot, WorkshopImage } from "@/lib/lehui-types";
import { Icon } from "./Parts";

export function Vinyl({ sticker, className = "" }: { sticker?: string; className?: string }) {
  return <span className={`work-vinyl ${className}`} aria-hidden="true">
    <span className="work-sticker" style={sticker ? { backgroundImage: `url("${sticker}")` } : undefined} />
  </span>;
}

export function SongCard({ song }: { song: WorldSong }) {
  return <article className="work-song" aria-label={`分享歌曲 ${song.name}`}>
    <Vinyl sticker={song.cover} />
    <div className="work-sleeve">
      <span className="work-cover" aria-hidden="true" style={song.cover ? { backgroundImage: `url("${song.cover}")` } : undefined} />
      <div className="work-song-meta">
        <strong title={song.name}>{song.name}</strong>
        <span>网易云音乐</span>
        <small><Icon name="loop" />单曲循环</small>
      </div>
    </div>
  </article>;
}

export const developing = (image: WorkshopImage) =>
  image.status === "queued" || image.status === "writing" || image.status === "drawing";

function imageStatus(image: WorkshopImage) {
  if (image.status === "queued") return "排队中…";
  if (image.status === "writing") return "正在写提示词…";
  if (image.status === "drawing") return "正在画，大约一两分钟";
  if (image.status === "failed") return image.message;
  return "";
}

export function PlotSpots({ spots }: { spots?: PlotSpot[] }) {
  if (!spots?.length) return null;
  return <ul className="work-spots" aria-label="剧情点">
    {spots.map(spot => <li key={spot.name}><strong>{spot.name}</strong> {spot.beat}</li>)}
  </ul>;
}

export function ImageCard({ image, active, selected, locked, draw, accept, cardRef }: {
  image: WorkshopImage; active: boolean; selected: boolean; locked: boolean;
  draw: () => void; accept: () => void; cardRef?: (node: HTMLElement | null) => void;
}) {
  const done = image.status === "done";
  return <article className="work-image" ref={cardRef} aria-label="世界背景">
    <div className="work-development" style={done ? { backgroundImage: `url("${lehuiApi.image(image.imageId)}")` } : undefined}
      role={done ? "img" : undefined} aria-label={done ? image.scene : undefined}>
      {!done && <span role="status">{imageStatus(image)}</span>}
    </div>
    <p className="work-image-label" title={image.scene}>{image.label} · {image.scene}</p>
    {done && <PlotSpots spots={image.spots} />}
    {active && <div className="work-image-actions">
      <button type="button" className="outline" onClick={draw} disabled={locked || developing(image)}>换一张</button>
      <button type="button" className="solid" onClick={accept} disabled={locked || !done || selected}>{selected ? "已选" : "就用这张"}</button>
    </div>}
    {done && image.prompt && <details className="work-prompt">
      <summary>查看这张图的提示词</summary>
      <p>{image.prompt}</p>
    </details>}
  </article>;
}

export function WorkshopSheet({ title, dismiss, children }: { title: string; dismiss: () => void; children: ReactNode }) {
  const sheet = useRef<HTMLDialogElement>(null);
  useEffect(() => { sheet.current?.showModal(); }, []);
  return <dialog ref={sheet} className="work-dialog" aria-labelledby="work-dialog-title"
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <div className="work-sheet">
      <button className="work-grab" type="button" aria-label="关闭面板" onClick={dismiss} />
      <h2 id="work-dialog-title">{title}</h2>
      {children}
    </div>
  </dialog>;
}

export function MusicSheet({ who, dismiss, shareSong, locked, error }: {
  who: string; dismiss: () => void; shareSong: (song: { share: string } | { songId: number }) => void; locked: boolean; error: string;
}) {
  const [recent, setRecent] = useState<ListenRecord[]>();
  const [historyError, setHistoryError] = useState(false);
  const [share, setShare] = useState("");
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    musicGet<ListenRecord[]>("history", { limit: 30 }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setRecent([...new Map(rows.map(row => [row.id, row])).values()].slice(0, 6));
    }).catch(() => { if (!controller.signal.aborted) setHistoryError(true); });
    return () => controller.abort();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (share.trim()) shareSong({ share });
  }

  async function paste() {
    try {
      const value = (await navigator.clipboard.readText()).trim().slice(0, 4000);
      if (value) { setShare(value); shareSong({ share: value }); return; }
    } catch { /* Manual paste remains available when clipboard access is denied. */ }
    field.current?.focus();
  }

  return <WorkshopSheet title={`放一首歌给${who}`} dismiss={dismiss}>
    <form className="work-paste" onSubmit={submit}>
      <Icon name="link" />
      <input ref={field} aria-label="网易云歌曲链接" placeholder="粘贴网易云歌曲链接" value={share} maxLength={4000}
        enterKeyHint="go" onChange={event => setShare(event.target.value)} />
      {share.trim()
        ? <button type="submit" disabled={locked}>分享</button>
        : <button type="button" onClick={() => void paste()} disabled={locked}>粘贴</button>}
    </form>
    {error && <p className="work-error" role="alert">{error}</p>}
    <p className="work-recent-label">最近听的</p>
    {historyError && <p className="work-sheet-note">暂时读不到收听记录</p>}
    {!historyError && !recent && <p className="work-sheet-note" role="status">正在读取收听记录…</p>}
    {recent?.length === 0 && <p className="work-sheet-note">还没有收听记录</p>}
    {recent?.map(song => <div key={song.id} className="work-recent">
      <Vinyl sticker={song.cover} />
      <div><strong>{song.name}</strong>{song.artist && <span>{song.artist}</span>}</div>
      <button type="button" className="outline" disabled={locked} onClick={() => shareSong({ songId: song.id })}>分享</button>
    </div>)}
  </WorkshopSheet>;
}
