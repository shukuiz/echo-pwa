"use client";

import { playerActionText } from "@/lib/cloud-music";
import { ChatTrace } from "@/components/chat/ChatTrace";
import { PatLine, QuotedMessage, ThinkLine } from "@/components/chat/MessageBubble";
import { hasTaskTrace } from "@/lib/chat-steps";
import { messageSide } from "@/lib/chat-send";
import { ProactiveReadMarker } from "@/components/ProactiveReadMarker";

// 历史窗口：每一窗一段对话，旧的只读保存；点开可以从头翻到尾，看当时写下的窗影
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { SongCard } from "@/components/music/CloudControls";
import { NativePage } from "@/components/NativePage";
import { StickerImage, useMessageExpression } from "@/components/chat/StickerImage";
import { albumFileUrl } from "@/lib/api";
import PhotoViewer from "@/components/album/PhotoViewer";
import InnerVoiceNote from "@/components/chat/InnerVoiceNote";
import { useChatWidgetSeen } from "@/components/chat/useChatWidgetSeen";
import { GIcon } from "@/components/glass/Wall";
import { api, type ChatWindow, type WindowList, type HistoryMessage } from "@/lib/api";
import { widgetHistory } from "@/lib/chat-widget";
import { useStore, charNameOf } from "@/lib/store";
import { availableWindowModel, showsThinkingSummary, useWindowModel, windowThinking } from "@/lib/window-model";

const day = (t: number) => { const d = new Date(t); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };
const hm = (t?: number) => { const d = new Date(t === undefined ? NaN : t); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export default function WindowsPage() {
  return <Suspense><Windows /></Suspense>;
}

function Windows() {
  const params = useSearchParams();
  const id = params.get("id");
  return id ? <WindowView key={id} id={id} focus={params.get("focus")} end={params.get("end")} /> : <WindowList />;
}

function WindowList() {
  const { ready } = useStore();
  const [list, setList] = useState<WindowList | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { if (ready) api.getWindows().then(setList).catch((e) => setErr((e as Error).message)); }, [ready]);
  return (
    <NativePage title="历史窗口" className="winpage" sub={<small className="mute">{list ? `共 ${list.windows.length} 窗` : "一窗一段对话"}</small>}
      right={<Link href="/chat/window" className="ios-icon-button" aria-label="换窗"><GIcon n="win" s={19} /></Link>}>
      {err && <section className="ios-card"><p className="warn" role="alert">{err}</p></section>}
      {list?.windows.map((w) => <WindowCard key={w.id} w={w} active={w.id === list.activeId} />)}
      {list && list.windows.length === 1 && <p className="hint" style={{ textAlign: "center" }}>换过一次窗以后，旧窗口会出现在这里</p>}
    </NativePage>
  );
}

function WindowCard({ w, active }: { w: ChatWindow; active: boolean }) {
  const router = useRouter();
  const go = () => (active ? router.push("/chat") : router.push(`/chat/windows?id=${encodeURIComponent(w.id)}`));
  return (
    <button type="button" className="ios-card wcard" onClick={go}>
      <span className="wh">
        <b>{w.title}</b>
        {active ? <span className="tag on">当前</span> : <span className="tag">只读</span>}
      </span>
      <span className="wm">{day(w.createdAt)}{w.archivedAt ? ` — ${day(w.archivedAt)}` : " 至今"} · {active ? "正在聊" : `${w.messageCount} 条`}</span>
      {w.shadow ? <span className="ws">窗影 · {w.shadow.title}</span> : !active ? <span className="ws dim2">这一窗没写窗影</span> : null}
    </button>
  );
}

function WindowView({ id, focus, end }: { id: string; focus: string | null; end: string | null }) {
  const { ready, settings, toast } = useStore();
  const model = availableWindowModel(useWindowModel(id), settings);
  const thinking = windowThinking(settings, model?.connection);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getWindow>> | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    api.getWindow(id, controller.signal).then(setData).catch((e) => {
      if (!controller.signal.aborted) setErr((e as Error).message);
    });
    return () => controller.abort();
  }, [ready, id]);
  useEffect(() => {
    if (!data || !focus) return;
    (document.getElementById("archive-msg-" + focus) || document.getElementById("archive-msg-" + end))?.scrollIntoView({ block: "center" });
  }, [data, focus, end]);
  function jumpToQuote(messageId: string) {
    const target = document.getElementById("archive-msg-" + messageId);
    if (!target) { toast("引用的原消息已经不在了"); return; }
    target.scrollIntoView({ block: "center" });
    target.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 750, easing: "ease-out" });
  }
  const messages = useMemo(() => widgetHistory(data?.messages ?? []), [data]);
  useChatWidgetSeen(messages, id, false, !!data);
  const w = data?.window;
  const s = w?.shadow?.sections;
  return (
    <NativePage title={w?.title || "历史窗口"} className="winpage"
      sub={<small className="mute">{w ? `只读 · ${day(w.createdAt)}${w.archivedAt ? " — " + day(w.archivedAt) : ""} · ${data?.messages.length ?? 0} 条` : "只读"}</small>}>
      {err && <section className="ios-card"><p className="warn" role="alert">{err}</p></section>}
      {s && (
        <section className="ios-card">
          <h3><GIcon n="star" s={16} />这一窗的窗影 · {w?.shadow?.title}</h3>
          <div className="shadow">
            {([["user_view", "我眼中的你"], ["self_view", "我眼中的自己"], ["recent_events", "这一窗发生的事"]] as const).map(([k, label]) => s[k] ? (
              <details key={k}><summary>{label}</summary><p>{s[k]}</p></details>
            ) : null)}
          </div>
        </section>
      )}
      <div className="wlog" aria-label="这一窗的聊天（只读）">
        {data?.messages.map((m, i) => !m.interactionOnly && <div key={m.id ?? i} id={m.id ? "archive-msg-" + m.id : undefined}>
          {m.kind === "pat" ? <PatLine m={m} /> : <ArchivedMessage m={m} onQuote={jumpToQuote} canShowSummary={showsThinkingSummary(settings.showThinkingSummary !== false, thinking, m)} />}
        </div>)}
        {data && !data.messages.length && <p className="hint" style={{ textAlign: "center" }}>这一窗没有聊天记录</p>}
      </div>
      <p className="hint" style={{ textAlign: "center", paddingBottom: 12 }}>历史窗口只能看，不能改；想接着聊，回到当前窗口就好</p>
    </NativePage>
  );
}

function ArchivedMessage({ m, canShowSummary, onQuote }: { m: HistoryMessage; canShowSummary: boolean; onQuote: (id: string) => void }) {
  const expression = useMessageExpression(m);
  const [photo, setPhoto] = useState(false);
  const picture = m.album?.picture;
  const { settings } = useStore();
  const visibleSteps = canShowSummary ? m.steps : m.steps?.filter(step => step.kind !== "thinking");
  const trace = m.role === "echo" && (hasTaskTrace(visibleSteps) ? <ChatTrace steps={visibleSteps!} reasoning={canShowSummary ? m.reasoning : undefined} streaming={false} translate={settings.thinkTranslate !== false} />
    : canShowSummary && m.reasoning?.trim() && <ThinkLine think={{ text: m.reasoning, tags: [] }} translate={settings.thinkTranslate !== false} />);
  if (!trace && !expression.text && !expression.sticker && !expression.unavailable && !m.innerVoice?.trim() && !m.album && !m.imageCount && !m.files?.length && !m.quote && m.card?.type !== "song" && m.card?.type !== "player_command") return null;
  return <div className={`wmsg ${messageSide(m.role) === "me" ? "me" : ""}`}>
    {trace}
    {m.proactive && m.at != null && <ProactiveReadMarker source="chat" at={m.at} />}
    {m.role === "echo" && m.innerVoice?.trim() && <InnerVoiceNote text={m.innerVoice} at={m.at} />}
    {m.card?.type === "song" && <SongCard song={m.card} />}
    {m.card?.type === "player_command" && <p className="cm-command-note">{charNameOf(settings)}{playerActionText(m.card)}</p>}
    {m.quote && <QuotedMessage quote={m.quote} onJump={onQuote} />}
    {expression.text && <div className={`g bub ${m.role === "user" ? "me" : "ai"}`} data-hue={m.role === "user" ? "me" : undefined} data-tint={m.role === "user" ? "0.22" : undefined}>{expression.text}</div>}
    {picture && <button onClick={() => setPhoto(true)} aria-label="查看图片">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={albumFileUrl(picture.id)} className="h-24 w-24 rounded-xl object-cover" alt={picture.caption || "聊天图片"} />
    </button>}
    {photo && picture && <PhotoViewer src={albumFileUrl(picture.id)} label={picture.caption || "聊天图片"} onClose={() => setPhoto(false)} />}
    {m.album?.request && <p className="album-request">祂想看：{m.album.request.reason}</p>}
    {expression.sticker && <div className="ep-message-sticker"><StickerImage sticker={expression.sticker} /></div>}
    {expression.unavailable && <p className="ep-message-sticker-missing">表情包不在这台设备上</p>}
    {!!m.imageCount && <p>此处没有可预览的原图</p>}
    {m.files?.map((file, i) => <p key={i}>{file.name}</p>)}
    <small>{m.reaction && <span className="ec-archive-reaction" aria-label={`表情回应 ${m.reaction.emoji}`}>{m.reaction.emoji}</span>}{m.room === "music" && "一起听 · "}{hm(m.at)}</small>
  </div>;
}
