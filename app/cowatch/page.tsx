"use client";

import Link from "next/link";
import { NativeChevron, NativeEmpty, NativePage } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { activeLabel, cowatchAPI, CowatchLoading, dateLabel, durationLabel, useCowatchRead, type CowatchRecord } from "./shared";

type Records = { active: { id: string; startedAt: number } | null; sessions: CowatchRecord[] };

export default function CowatchPage() {
  const { data, error, retry } = useCowatchRead<Records>(cowatchAPI + "/sessions", 10_000);
  const settings = <Link className="ios-icon-button" href="/cowatch/settings" aria-label="共看设置"><GIcon n="gear" s={22} /></Link>;
  return <NativePage title="记录" className="cowatch-page" right={settings}>
    {!data ? <CowatchLoading error={error} retry={retry} /> : <>
      {data.active && <Link className="cowatch-active" href={`/cowatch/${data.active.id}`}>
        <GIcon n="cowatch" s={20} /><span>{activeLabel(data.active.startedAt, Date.now())}</span><NativeChevron />
      </Link>}
      {data.sessions.length > 0 ? <div className="ios-group">
        {data.sessions.map(session => <Link className="ios-row" href={`/cowatch/${session.id}`} key={session.id}>
          <span className="ios-row-text">
            <span className="cowatch-row-time"><time dateTime={new Date(session.startedAt).toISOString()}>{dateLabel(session.startedAt)}</time>
              <span>{durationLabel(session.durationMs)}</span></span>
            <span className="cowatch-video-name">{session.videos.slice(0, 2).join("、") || "未识别视频"}
              {session.videos.length > 2 && `等 ${session.videos.length} 个`}</span>
            <small>祂说了 {session.echoCount} 句</small>
          </span>
          <NativeChevron />
        </Link>)}
      </div> : !data.active && <NativeEmpty icon="cowatch" title="还没有共看记录">在 iPhone 的共看小壳开始直播后，可以来这里回看。</NativeEmpty>}
    </>}
  </NativePage>;
}
