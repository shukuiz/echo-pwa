import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { lehuiApi, type WorldSong } from "@/lib/lehui";
import Link from "next/link";
import { musicGet, readMusic } from "@/lib/music-api";
import type { ListenRecord, MusicAccount, Song, SongList } from "@/lib/cloud-music";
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

type Pick = (song: { share: string } | { songId: number }) => void;

function SongRow({ name, sub, cover, locked, pick }: { name: string; sub?: string; cover?: string; locked: boolean; pick: () => void }) {
  return <button type="button" className="work-recent work-pick" disabled={locked} onClick={pick}>
    <Vinyl sticker={cover} />
    <div><strong>{name}</strong>{sub && <span>{sub}</span>}</div>
    <span className="work-pick-tag">选这首</span>
  </button>;
}

function RecentSongs({ locked, pick }: { locked: boolean; pick: Pick }) {
  const [recent, setRecent] = useState<ListenRecord[]>();
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    musicGet<ListenRecord[]>("history", { limit: 30 }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setRecent([...new Map(rows.map(row => [row.id, row])).values()].slice(0, 6));
    }).catch(() => { if (!controller.signal.aborted) setHistoryError(true); });
    return () => controller.abort();
  }, []);
  return <>
    {historyError && <p className="work-sheet-note">暂时读不到收听记录</p>}
    {!historyError && !recent && <p className="work-sheet-note" role="status">正在读取收听记录…</p>}
    {recent?.length === 0 && <p className="work-sheet-note">还没有收听记录</p>}
    {recent?.map(song => <SongRow key={song.id} name={song.name} sub={song.artist} cover={song.cover} locked={locked}
      pick={() => pick({ songId: song.id })} />)}
  </>;
}

const shownTracks = 400;

/** 复用音乐 App 的歌单接口：先列出网易云歌单，点进去点一首就直接放进这张唱片。 */
function PlaylistSongs({ locked, pick }: { locked: boolean; pick: Pick }) {
  const [lists, setLists] = useState<SongList[]>();
  const [state, setState] = useState<"loading" | "ready" | "offline" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<SongList>();
  const [tracks, setTracks] = useState<Song[]>();
  const [trackError, setTrackError] = useState(false);

  useEffect(() => {
    let live = true;
    setState("loading");
    readMusic<MusicAccount>("login/status").then(async account => {
      if (!live) return;
      if (!account.loggedIn) { setState("offline"); return; }
      const rows = await readMusic<SongList[]>("user/playlist");
      if (live) { setLists(rows); setState("ready"); }
    }).catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [attempt]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setTracks(undefined);
    setTrackError(false);
    musicGet<Song[]>("playlist/track/all", { id: open.id }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setTracks(rows);
    }).catch(() => { if (!controller.signal.aborted) setTrackError(true); });
    return () => controller.abort();
  }, [open]);

  if (state === "loading") return <p className="work-sheet-note" role="status">正在翻歌单…</p>;
  if (state === "offline") return <div className="work-sheet-note">
    还没连上网易云哦，先去「音乐」扫码登录，回来就能从歌单里挑。
    <Link className="work-inline-link" href="/music">去连接网易云</Link>
  </div>;
  if (state === "error") return <div className="work-sheet-note">
    歌单暂时打不开
    <button type="button" className="work-inline-link" onClick={() => setAttempt(value => value + 1)}>再试一次</button>
  </div>;
  if (open) return <>
    <button type="button" className="work-list-back" onClick={() => setOpen(undefined)}><Icon name="back" /><span>全部歌单</span></button>
    <p className="work-recent-label">{open.name}</p>
    {trackError && <p className="work-sheet-note">这个歌单暂时打不开，换一个试试</p>}
    {!trackError && !tracks && <p className="work-sheet-note" role="status">正在取歌…</p>}
    {tracks?.length === 0 && <p className="work-sheet-note">歌单里还没有歌</p>}
    {tracks?.slice(0, shownTracks).map((song, index) => <SongRow key={`${song.id}-${index}`} name={song.name} sub={song.artists}
      cover={song.cover} locked={locked} pick={() => pick({ songId: song.id })} />)}
    {tracks && tracks.length > shownTracks && <p className="work-sheet-note">只列出前 {shownTracks} 首，其余的可以复制链接粘贴</p>}
  </>;
  if (!lists?.length) return <p className="work-sheet-note">还没有歌单</p>;
  return <>{lists.map(list => <button key={list.id} type="button" className="work-recent work-pick" onClick={() => setOpen(list)}>
    <span className="work-list-cover" aria-hidden="true" style={list.cover ? { backgroundImage: `url("${list.cover}")` } : undefined} />
    <div><strong>{list.name}</strong><span>{list.count} 首</span></div>
    <Icon name="down" className="work-chevron" />
  </button>)}</>;
}

export function MusicSheet({ who, dismiss, shareSong, locked, error }: {
  who: string; dismiss: () => void; shareSong: Pick; locked: boolean; error: string;
}) {
  const [share, setShare] = useState("");
  const [tab, setTab] = useState<"recent" | "lists">("recent");
  const field = useRef<HTMLInputElement>(null);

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
    <div className="work-tabs" role="tablist" aria-label="选歌方式">
      <button type="button" role="tab" aria-selected={tab === "recent"} onClick={() => setTab("recent")}>最近听的</button>
      <button type="button" role="tab" aria-selected={tab === "lists"} onClick={() => setTab("lists")}>从歌单选</button>
    </div>
    <div className="work-song-pane" role="tabpanel" aria-live="polite">
      {tab === "recent" ? <RecentSongs locked={locked} pick={shareSong} /> : <PlaylistSongs locked={locked} pick={shareSong} />}
    </div>
  </WorkshopSheet>;
}
