"use client";

import { useEffect, useRef, useState } from "react";
import { NativeEmpty, NativePage } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { apiUrl } from "@/lib/api";
import { cowatchAPI, CowatchLoading, dateLabel, durationLabel, timeLabel, useCowatchRead, type CowatchDetail } from "../shared";

function Session({ session }: { session: CowatchDetail }) {
  const audio = useRef<HTMLAudioElement>();
  const [playing, setPlaying] = useState<string>();
  const [error, setError] = useState("");
  const messages = [...session.messages].sort((a, b) => a.at - b.at);
  const videoIds = new Set(session.videos.map(video => video.id));
  const unassigned = messages.filter(message => !message.videoId || !videoIds.has(message.videoId));
  useEffect(() => () => audio.current?.pause(), []);

  function play(voice: string) {
    audio.current?.pause();
    setPlaying(undefined);
    setError("");
    if (playing === voice) return;
    const source = new Audio(apiUrl(`${cowatchAPI}/sessions/${session.id}/voice/${encodeURIComponent(voice)}`));
    audio.current = source;
    const stop = () => {
      if (audio.current === source) setPlaying(undefined);
    };
    const fail = () => {
      stop();
      if (audio.current === source) setError("暂时放不了这段朗读。");
    };
    source.addEventListener("ended", stop, { once: true });
    source.addEventListener("error", fail, { once: true });
    setPlaying(voice);
    void source.play().catch(fail);
  }

  function bubble(message: CowatchDetail["messages"][number]) {
    const spoken = message.voice;
    return <div key={message.id} className={`cowatch-message ${message.role === "user" ? "is-user" : ""}`}>
      <time className="ios-caption" dateTime={new Date(message.at).toISOString()}>{timeLabel(message.at)}</time>
      <div className="cowatch-bubble">
        {message.ja && <p lang="ja">{message.ja}</p>}
        {message.zh && <p className={message.ja ? "cowatch-translation" : undefined}>{message.zh}</p>}
        {spoken && <button className="cowatch-play" type="button" aria-label={playing === spoken ? "停止朗读" : "重听日语"} onClick={() => play(spoken)}>
          <GIcon n={playing === spoken ? "cowatchPause" : "play"} s={17} />
        </button>}
      </div>
    </div>;
  }

  return <>
    {error && <p className="ios-caption cowatch-feedback" role="alert">{error}</p>}
    <div className="cowatch-timeline">
      {unassigned.map(bubble)}
      {session.videos.map(video => <section className="cowatch-video" key={video.id}>
        <header><h2>{video.label || "未识别视频"}</h2><time className="ios-caption">{timeLabel(video.startedAt)}</time></header>
        {messages.filter(message => message.videoId === video.id).map(bubble)}
      </section>)}
      {!session.videos.length && !messages.length && <NativeEmpty icon="cowatch" title="这场还没有对话" />}
    </div>
    <section className="cowatch-section">
      <h2 className="ios-group-title">这场的剧情记忆</h2>
      {session.memories.length ? <>
        {session.memories.map(card => <article className="ios-card cowatch-memory" key={card.key}>
          <h3>{card.title}</h3>
          <p>{card.content}</p>
          {card.aiTake && <><h4>祂的看法</h4><p>{card.aiTake}</p></>}
        </article>)}
        <p className="ios-caption cowatch-feedback">在记忆网页里可改</p>
      </> : <p className="ios-caption cowatch-feedback">这场还没有写入剧情记忆。</p>}
    </section>
  </>;
}

export default function CowatchSessionPage({ params }: { params: { id: string } }) {
  const { data, error, retry } = useCowatchRead<CowatchDetail>(`${cowatchAPI}/sessions/${encodeURIComponent(params.id)}`, 10_000);
  return <NativePage title="共看详情" className="cowatch-page" back="/cowatch" backLabel="记录"
    sub={data && `${dateLabel(data.startedAt)} · ${durationLabel(data.durationMs)}`}>
    {data ? <Session key={data.id} session={data} /> : <CowatchLoading error={error} retry={retry} />}
  </NativePage>;
}
