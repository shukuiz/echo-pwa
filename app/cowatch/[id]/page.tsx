"use client";

import { useEffect, useRef, useState } from "react";
import { NativeEmpty, NativePage } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { apiUrl, jsonFetch } from "@/lib/api";
import { cowatchAPI, CowatchLoading, dateLabel, durationLabel, timeLabel, useCowatchRead, type CowatchDetail } from "../shared";

function Session({ session, reload }: { session: CowatchDetail; reload: () => void }) {
  const audio = useRef<HTMLAudioElement>();
  const deletion = useRef<AbortController>();
  const [playing, setPlaying] = useState<string>();
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<string>();
  const [deleteError, setDeleteError] = useState("");
  const messages = [...session.messages].sort((a, b) => a.at - b.at);
  const videoIds = new Set(session.videos.map(video => video.id));
  const unassigned = messages.filter(message => !message.videoId || !videoIds.has(message.videoId));
  const records = [
    ...session.memories.map(card => ({ ...card, label: card.label || card.title })),
    ...(session.ordinary ? [{ key: "ordinary", label: session.ordinary }] : []),
    ...(session.interludes || []).map(item => ({ key: item.key, label: item.text })),
  ];
  useEffect(() => () => {
    audio.current?.pause();
    deletion.current?.abort();
  }, []);

  async function remove(key: string) {
    if (deletion.current) return;
    const controller = new AbortController();
    deletion.current = controller;
    setDeleting(key);
    setDeleteError("");
    try {
      await jsonFetch(`${cowatchAPI}/sessions/${session.id}/records/${encodeURIComponent(key)}`,
        { method: "DELETE", signal: controller.signal, redirect: "error" });
      if (!controller.signal.aborted) reload();
    } catch (failure) {
      if (!controller.signal.aborted) setDeleteError(failure instanceof Error ? failure.message : "暂时删不了这条记录");
    } finally {
      deletion.current = undefined;
      if (!controller.signal.aborted) setDeleting(undefined);
    }
  }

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
    <section className="cowatch-section">
      <h2 className="ios-group-title">这场记下了</h2>
      {records.length ? <div className="ios-group">
        {records.map(record => <article className="cowatch-memory" key={record.key}>
          <header>
            <h3>{record.label}</h3>
            <button type="button" className="cowatch-delete" disabled={!!deleting} aria-label={`删除${record.label}`}
              onClick={() => void remove(record.key)}>{deleting === record.key ? "正在删除…" : "删除"}</button>
          </header>
          {"content" in record && <>
            <p>{record.content.replace(/^【一起看的剧，不是真实发生的事】\n/, "")}</p>
            {record.aiTake && <p>祂的看法：{record.aiTake}</p>}
            {record.pending && <p className="ios-caption">等待同步到记忆</p>}
          </>}
        </article>)}
      </div> : <p className="ios-caption cowatch-feedback">这场还没有记下内容。</p>}
      {deleteError && <p className="ios-caption cowatch-feedback" role="alert">{deleteError}</p>}
    </section>
    {error && <p className="ios-caption cowatch-feedback" role="alert">{error}</p>}
    <div className="cowatch-timeline">
      {unassigned.map(bubble)}
      {session.videos.filter(video => messages.some(message => message.videoId === video.id)).map(video => <section className="cowatch-video" key={video.id}>
        <header><h2>{video.label || "未识别视频"}</h2><time className="ios-caption">{timeLabel(video.startedAt)}</time></header>
        {messages.filter(message => message.videoId === video.id).map(bubble)}
      </section>)}
      {!messages.length && <NativeEmpty icon="cowatch" title="这场还没有对话" />}
    </div>
  </>;
}

export default function CowatchSessionPage({ params }: { params: { id: string } }) {
  const { data, error, retry } = useCowatchRead<CowatchDetail>(`${cowatchAPI}/sessions/${encodeURIComponent(params.id)}`, 10_000);
  return <NativePage title="共看详情" className="cowatch-page" back="/cowatch" backLabel="记录"
    sub={data && `${dateLabel(data.startedAt)} · ${durationLabel(data.durationMs)}`}>
    {data ? <Session key={data.id} session={data} reload={retry} /> : <CowatchLoading error={error} retry={retry} />}
  </NativePage>;
}
