"use client";

import { CharName } from "@/lib/store";
import Link from "next/link";
import { Art } from "@/components/music/CloudControls";
import { RoomAvatar } from "@/components/music/RoomAvatar";
import { RoomHeader } from "@/components/music/RoomHeader";
import type { ListenRecord, MusicAccount, SongList } from "@/lib/cloud-music";
import { Skeleton } from "@/components/ui/skeleton";

type Resource<T> = { data?: T; error?: string };

function timeline(rows: ListenRecord[], timeZone: string) {
  const dates = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const times = new Intl.DateTimeFormat("zh-CN", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const local = Object.fromEntries(dates.formatToParts(new Date()).map(p => [p.type, p.value]));
  const today = [local.year, local.month, local.day].join("-");
  const yesterday = new Date(Date.parse(today + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);
  const groups = new Map<string, (ListenRecord & { time: string })[]>();
  for (const row of rows) {
    const { hour, minute } = Object.fromEntries(times.formatToParts(row.startedAt).map(p => [p.type, p.value]));
    const time = hour + ":" + minute;
    const label = row.day === today ? "今天" : row.day === yesterday && Number(hour) >= 18 ? "昨晚" : row.day;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push({ ...row, time });
  }
  return [...groups];
}

export default function MusicPerspective({ account, from, playlists, listening, retry, more }: {
  account: MusicAccount;
  from: "mine" | "together";
  playlists?: Resource<SongList[]>;
  listening?: Resource<ListenRecord[]>;
  retry: () => void;
  more?: () => void;
}) {
  const groups = timeline(listening?.data ?? [], account.timeZone || "Asia/Shanghai");
  const loading = (state: Resource<unknown> | undefined, empty: string) => !state ? <Skeleton rows={3} className="cm-empty" /> :
    <p className="cm-empty" role={state?.error ? "alert" : undefined}>{state?.error || (state ? empty : "正在读取…")}
      {state?.error && <> <button onClick={retry}>重试</button></>}</p>;
  return <div className="ios-page cm-perspective">
    <RoomHeader title="她的音乐" back={"/music?view=" + from} backLabel={from === "mine" ? "返回我的" : "返回一起听"} />
    <main className="cm-perspective-main">
      <section aria-labelledby="her-playlists">
        <div className="cm-perspective-profile"><RoomAvatar mine /><div>
          <h2 id="her-playlists">她的歌单</h2><small>创建 · 收藏</small>
        </div></div>
        {!account.allowPlaylists ? <p className="cm-empty">在<Link href="/music?view=settings">音乐设置</Link>里打开「允许<CharName />看我的歌单」。</p> :
          playlists?.data?.length ? <ul className="cm-grid cm-perspective-grid">{playlists.data.map(list =>
            <li key={list.id}><Art src={list.cover} /><b>{list.name}</b><small>{list.count} 首</small></li>)}</ul>
            : loading(playlists, "还没有分享的歌单")}
      </section>
      <section aria-labelledby="her-history">
        <h2 id="her-history">收听记录</h2>
        {!groups.length && loading(listening, "还没有收听记录")}
        {groups.map(([label, rows]) => <div className="cm-history-group" key={label}>
          <h3>{label}</h3>
          <ul>{rows.map(row => <li key={row.id + "-" + row.startedAt}>
            <Art src={row.cover} /><span><b>{row.name}</b><small>听了 {Math.floor(row.listenedSec / 60)} 分 {row.listenedSec % 60} 秒</small></span>
            <time dateTime={new Date(row.startedAt).toISOString()}>{row.time}</time>
          </li>)}</ul>
        </div>)}
        {more && <button className="cm-primary" onClick={more}>查看更多</button>}
      </section>
    </main>
  </div>;
}
