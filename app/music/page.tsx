"use client";

import { Suspense, useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { NativeChevron, NativeIcon, NativePage, NativeSearch, NativeSegments, NativeSwitch } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { Art, PlayButton } from "@/components/music/CloudControls";
import { colors, songTime, type ListenRecord, type MusicAccount, type Song, type SongList } from "@/lib/cloud-music";
import { configureCloud, playList, primeCloudAudio, resetCloud, useCloudPlayer } from "@/lib/cloud-player";
import { peekRead } from "@/lib/read-cache";
import { musicGet, musicPath, musicPost, prefetchMusicHome, readMusic } from "@/lib/music-api";
import { useStore } from "@/lib/store";
import Connect from "./Connect";
import { LyricSettings } from "@/components/music/LyricSettings";
import { Playlist } from "@/components/music/Playlist";
import NowPlaying, { Quality } from "./NowPlaying";
import TogetherRoom from "./TogetherRoom";
import MusicPerspective from "./MusicPerspective";
import { Skeleton } from "@/components/ui/skeleton";
import "./music.css";

const href = (view: string) => "/music?view=" + view;
const listHref = (list: SongList, from = "home") => href("list") + "&from=" + from + "&id=" + list.id + "&title=" + encodeURIComponent(list.name);
function useResource<T>(route: string, query: string, revision: number, accountId?: number) {
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  const params = Object.fromEntries(new URLSearchParams(query));
  const path = musicPath(route, params);
  const key = path + "|" + (accountId ?? "");
  const cached = route && route !== "personal_fm" ? peekRead<T>(path) : undefined;
  useEffect(() => {
    if (!route) return;
    const ac = new AbortController();
    const request = route === "personal_fm" ? musicGet<T>(route, {}, ac.signal)
      : readMusic<T>(route, Object.fromEntries(new URLSearchParams(query)));
    request
      .then(data => { if (!ac.signal.aborted) setResult({ key, data }); })
      .catch(e => { if (!ac.signal.aborted) setResult({ key, data: e.status === 409 ? undefined : peekRead<T>(path), error: e.message }); });
    return () => ac.abort();
  }, [key, path, route, query, revision]);
  return result?.key === key ? result : cached === undefined ? undefined : { key, data: cached };
}
function Entry({ label, icon, go }: { label: string; icon: string; go: () => void }) {
  return <button className="cm-row" onClick={go}><NativeIcon name={icon} /><span>{label}</span><NativeChevron /></button>;
}
function MusicPage() {
  const router = useRouter(), params = useSearchParams();
  const view = params.get("view") || "home", id = params.get("id") || "";
  const go = (v: string) => router.push(href(v));
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  const status = useResource<MusicAccount>("login/status", "", revision);
  const user = status?.data, active = !!user?.loggedIn;
  const perspective = active && view === "perspective";
  const [historyLimit, setHistoryLimit] = useState(60);
  const sharedLists = useResource<SongList[]>(perspective && user.allowPlaylists ? "room/playlists" : "", "", revision, user?.accountId);
  const listening = useResource<ListenRecord[]>(perspective ? "history" : "", "limit=" + historyLimit, revision, user?.accountId);
  const lists = useResource<SongList[]>(active && ["home", "mine"].includes(view) ? "user/playlist" : "", "", revision, user?.accountId);
  const charts = useResource<SongList[]>(active && view === "charts" ? "toplist" : "", "", revision, user?.accountId);
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(query.trim()), 320); return () => clearTimeout(t); }, [query]);
  const source = view === "list" ? "playlist/track/all" : view === "daily" ? "recommend/songs" : view === "fm" ? "personal_fm" : view === "search" && search ? "cloudsearch" : "";
  const tracks = useResource<Song[]>(active ? source : "", view === "list" ? "id=" + id : view === "search" ? "keywords=" + encodeURIComponent(search) : "", revision, user?.accountId);
  // 登录状态和歌单同时取（以前要等登录状态回来才取歌单）；下面的 useResource 会接上这两个请求
  useEffect(() => { if (["home", "mine"].includes(view)) prefetchMusicHome(); }, [view]);
  const p = useCloudPlayer(), current = p.queue[p.index];

  const { toast } = useStore();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (user) configureCloud({ aware: user.aware, allowControl: user.allowControl !== false });
  }, [user]);
  async function update(key: "aware" | "allowPlaylists" | "allowControl" | "noticeAnomalies", value: boolean) {
    setBusy(true);
    try {
      await musicPost("settings", { [key]: value });
      if (key === "aware") configureCloud({ aware: value });
      if (key === "allowControl") configureCloud({ allowControl: value });
      reload();
    }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  }
  const favorite = lists?.data?.find(l => l.favorite) || lists?.data?.[0];
  async function favoritePlay() {
    if (!favorite || busy) return;
    primeCloudAudio();
    setBusy(true);
    try { const songs = await musicGet<Song[]>("playlist/track/all", { id: favorite.id }); if (!songs.length) toast("歌单里还没有歌曲"); else { playList(songs); go("player"); } }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  }
  const accountPage = active && view === "mine", home = active && view === "home";
  const title = !user ? "音乐" : !active ? "连接网易云" : ({ search: "搜索", list: params.get("title") || "歌单", daily: "每日推荐", fm: "私人 FM", charts: "排行榜", settings: "音乐设置", together: "一起听" }[view] || "音乐");
  const parent = view === "settings" ? "mine" : view === "list" && ["mine", "charts"].includes(params.get("from") || "") ? params.get("from")! : "home";
  const back = href(parent);
  const style = { "--music-ac": p.color } as CSSProperties;
  const error = status?.error || lists?.error || charts?.error || tracks?.error;
  const showError = error && <div role="alert" className="cm-empty">{error} <button onClick={reload}>重试</button>{error.includes("扫码") && <button onClick={reload}>重新连接</button>}</div>;
  if (view === "player" && active) return <div className="cm-app" style={style}><NowPlaying close={() => router.back()} /></div>;
  if (view === "local") return <div className="cm-app" style={style}><Playlist open onClose={() => go("home")} /></div>;
  if (view === "together" && active) return <div className="cm-app" style={style}><TogetherRoom /></div>;
  if (view === "perspective" && active) return <div className="cm-app" style={style}>
    <MusicPerspective account={user} from={params.get("from") === "mine" ? "mine" : "together"}
      playlists={sharedLists} listening={listening} retry={reload}
      more={listening?.data?.length === historyLimit ? () => setHistoryLimit(n => n + 60) : undefined} />
  </div>;
  const tabbar = <div className="cm-bottom">
    {current && <div className="cm-mini"><Link href={href("player")}><Art src={current.cover} /><span><b>{current.name}</b><small>{p.error || (p.roomId ? "echo 也在听" : current.artists)}</small></span></Link><PlayButton playing={p.playing} /></div>}
    <nav aria-label="音乐导航">{[["home","音乐","music"],["together","一起听","together"],["mine","我的","person"]].map(([v, label, icon]) =>
      <Link href={href(v)} key={v} aria-current={view === v ? "page" : undefined}><NavIcon icon={icon} />{label}</Link>)}</nav>
  </div>;
  return <div className="cm-app" style={style}><NativePage className="cm-page" title={title} back={!active || home || accountPage ? "/" : back}
    backLabel={!active || home || accountPage ? "桌面" : parent === "mine" ? "我的" : parent === "charts" ? "排行榜" : "音乐"}
    right={active && view !== "search" && <Link href={href("search")} aria-label="搜索音乐"><GIcon n="search" s={24} /></Link>} footer={active && tabbar}>
    {showError}
    {!user && !error && <Skeleton rows={4} className="cm-empty" />}
    {user && !active && <Connect connected={reload} />}
    {(home || accountPage) && <NativeSegments label="音乐分段" value={view} options={[{ value: "home", label: "发现" }, { value: "mine", label: "我的" }]} onChange={go} />}
    {home && <>
      <section className="cm-hero"><div><Link href={favorite ? listHref(favorite) : href("mine")}><h2>我喜欢的音乐</h2><small>{favorite ? favorite.count + " 首" : "收藏的歌曲"}{user?.vip ? " · 黑胶 VIP" : ""}</small></Link>
      <PlayButton playing={false} run={favoritePlay} disabled={!favorite || busy} /></div><Art src={favorite?.cover} size={300} eager /></section>
      <div className="cm-group"><Entry icon="cal" label="每日推荐" go={() => go("daily")} /><Entry icon="music" label="私人 FM" go={() => go("fm")} /><Entry icon="chart" label="排行榜" go={() => go("charts")} /></div></>}
    {accountPage && <><div className="cm-account cm-group"><Art src={user.avatar} /><div><b>{user.nickname}</b><small>{user.vip ? "黑胶 VIP" : "网易云音乐"}</small></div></div><div className="cm-group"><Entry label="她的音乐" icon="music" go={() => go("perspective&from=mine")} /><Entry label="设置" icon="gear" go={() => go("settings")} /></div></>}
    {(home || accountPage) && <><h2 className="cm-heading">{home ? "我的歌单" : "全部歌单"}</h2><div className="cm-grid">{lists?.data?.filter(l => !home || l.id !== favorite?.id).map(l =>
      <Link key={l.id} href={listHref(l, view)}><Art src={l.cover} size={300} /><b>{l.name}</b><small>{l.count} 首</small></Link>)}</div>{lists?.data?.length === 0 && <p className="cm-empty">还没有歌单</p>}</>}
    {active && view === "charts" && <div className="cm-group">{charts?.data?.map(l => <Link key={l.id} className="cm-row" href={listHref(l, view)}><Art src={l.cover} /><span>{l.name}</span><NativeChevron /></Link>)}</div>}
    {active && view === "search" && <NativeSearch value={query} onChange={setQuery} label="搜索歌曲" placeholder="歌名、歌手或专辑" />}
    {active && source && (!tracks ? <Skeleton rows={6} className="cm-empty" /> : tracks.data && <div className="cm-group">
      {!tracks.data.length && <p className="cm-empty">没有找到歌曲</p>}
      {tracks.data.map((s, i) => <button key={s.id + "-" + i} className="cm-row" onClick={() => { playList(tracks.data!, i, view === "fm"); go("player"); }}>
        <Art src={s.cover} /><span>{s.name}<small>{s.artists}</small></span><small>{songTime(s.durationMs)}</small></button>)}</div>)}
    {active && view === "settings" && <><h2 className="cm-heading">外观主色</h2><div className="cm-group cm-swatches">{Object.entries(colors).map(([name, color]) =>
      <button aria-pressed={color === p.color} key={color} onClick={() => configureCloud({ color })}><i style={{ background: color }} />{name}</button>)}</div>
      <div className="cm-group"><label className="cm-row"><span>默认音质</span><Quality /></label></div>
      <div className="cm-group">{([["aware","让 echo 知道我在听什么"],["allowPlaylists","允许 echo 看我的歌单"],["allowControl","允许 echo 操作播放器"],["noticeAnomalies","让 echo 留意我的反常"]] as const).map(([key, label]) =>
        <div className="cm-row" key={key}><span>{label}</span><NativeSwitch label={label} checked={key === "allowControl" || key === "noticeAnomalies" ? user[key] !== false : user[key]} disabled={busy} onChange={value => void update(key, value)} /></div>)}</div>
      <div className="cm-group"><LyricSettings /></div>
      <button className="cm-primary" disabled={busy} onClick={async () => { setBusy(true); try { await musicPost("logout"); resetCloud(); router.replace("/music"); reload(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } }}>退出网易云登录</button></>}
  </NativePage></div>;
}
function NavIcon({ icon }: { icon: string }) {
  if (icon === "person" || icon === "together") return <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none"><circle cx={icon === "person" ? 12 : 9} cy="8" r="3.5"/><path d={icon === "person" ? "M4 21c0-8 16-8 16 0" : "M2 21c0-8 14-8 14 0M16 15q6 0 6 6"}/>{icon === "together" && <circle cx="18" cy="9" r="2.4"/>}</svg>;
  return <GIcon n={icon} />;
}
export default function Page() { return <Suspense><MusicPage /></Suspense>; }
