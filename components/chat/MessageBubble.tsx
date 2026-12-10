"use client";

import { playerActionText } from "@/lib/cloud-music";
import { ChatTrace } from "./ChatTrace";
import { ThoughtText } from "./ThoughtText";
import { hasTaskTrace } from "@/lib/chat-steps";
import { Spinner } from "@/components/ui/spinner";
import { messageSide } from "@/lib/chat-send";
import { SongCard } from "@/components/music/CloudControls";
import type { VisionModel } from "@/lib/vision";
import { StickerImage, useMessageExpression } from "./StickerImage";
import { Fragment, memo, useEffect, useRef, useState, type ComponentProps } from "react";
import {
  IconChevron, IconClock, IconHand, IconImage, IconMusic, IconRetry, IconSpark, IconStop, IconTool,
} from "@/components/Icons";
import { fmtDur, messageBubbleParts } from "@/lib/chat-presentation";
import { splitTr, stripTr } from "@/lib/echo-actions";
import { type Card, type Msg, type ReplyAction } from "@/lib/model";
import { useStore, useCharName, CharName } from "@/lib/store";
import { loadVoiceClip, peekVoiceClip, voiceClipKeys } from "@/lib/chat-voice";
import { playBlob, seekVoice, stopPlaying, unlockAudio, voicePlaybackState } from "@/lib/wav";
import { primeVoiceMix } from "@/lib/voice-mix";
import { ProactiveThinking } from "@/components/ProactiveThinking";
import { fileKey } from "@/lib/chat-files";
import { FileChip } from "./FilePreview";
import { chatPhotoKey } from "@/lib/chat-photos";
import { useBlobUrls } from "@/lib/idb";
import { albumFileUrl } from "@/lib/api";
import PhotoViewer from "@/components/album/PhotoViewer";
import { AlbumRequest } from "./AlbumMessage";
import type { ShotMedia } from "@/lib/shot-media";
import LetterCard from "./LetterCard";
import InnerVoiceNote from "./InnerVoiceNote";
import { useMessagePress } from "./useMessagePress";

/** 喇叭图标（图标库里没有，内联一个） */
function IconSpeaker({ size = 15, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 9.5v5h3l4.5 3.5v-12L7 9.5H4z" /><path d="M16 8.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

export function Avatar({ mine = false, hidden = false, override, onPat }: {
  mine?: boolean; hidden?: boolean; override?: string; onPat?: (mine: boolean) => void;
}) {
  const { settings } = useStore();
  const lastTap = useRef<number>();
  const src = override ?? (mine ? settings.avatarMe : settings.avatarEcho);
  const avatar = src
    ? <img src={src} alt={mine ? "我" : "祂"} className={`ec-avatar h-9 w-9 shrink-0 self-start rounded-full object-cover ${hidden ? "invisible" : ""}`} />
    : <span data-cssg className={`g ec-avatar ec-avatar-empty grid h-9 w-9 shrink-0 place-items-center self-start rounded-full text-[14px] ${hidden ? "invisible" : ""}`} style={{ "--r": "999px" } as React.CSSProperties}>
      {mine ? "我" : "祂"}
    </span>;
  if (!onPat || hidden) return avatar;
  return <button type="button" className="ec-pat-avatar" aria-label={mine ? "拍一拍自己" : "拍一拍祂"}
    onClick={event => {
      const elapsed = lastTap.current === undefined ? Infinity : event.timeStamp - lastTap.current;
      if (event.detail === 0 || elapsed <= 300) {
        lastTap.current = undefined;
        onPat(mine);
      } else lastTap.current = event.timeStamp;
    }}>{avatar}</button>;
}

/** 语音条：一条可反复播放的语音 */
const voicePeaks = new Map<string, number[]>();
const fallbackPeaks = (id: string) => Array.from({ length: 28 }, (_, i) => 5 + ((id.charCodeAt(i % id.length) * 17 + i * 29) % 15));

function VoiceBar({ m, text, part = 0, clipKey, onRegen, toast, textOpen, control, staticView, picked }: { m: Msg; text: string; part?: number; clipKey: string; onRegen: (m: Msg, part: number) => Promise<Blob | undefined>; toast: (message: string) => void; textOpen: boolean; control: BubbleControl; staticView?: boolean; picked?: boolean }) {
  const interaction = useBubbleInteraction(control);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [peaks, setPeaks] = useState(() => voicePeaks.get(clipKey) || fallbackPeaks(`${m.id}:${part}`));
  const [restored, setRestored] = useState(() => peekVoiceClip(clipKey));
  const clip = peekVoiceClip(clipKey) ?? restored;
  const blob = clip?.blob;
  useEffect(() => {
    let active = true;
    if (!staticView && !peekVoiceClip(clipKey)) void loadVoiceClip(clipKey).then(found => { if (active) setRestored(found); });
    return () => { active = false; };
  }, [clipKey, staticView]);
  useEffect(() => {
    if (staticView || !blob || voicePeaks.has(clipKey)) return;
    let live = true;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    void blob.arrayBuffer().then((data) => ctx.decodeAudioData(data)).then((buffer) => {
      const channel = buffer.getChannelData(0); const out = Array.from({ length: 28 }, (_, i) => {
        const from = Math.floor(i * channel.length / 28), to = Math.max(from + 1, Math.floor((i + 1) * channel.length / 28));
        let peak = 0; for (let j = from; j < to; j++) peak = Math.max(peak, Math.abs(channel[j]));
        return peak;
      });
      const max = Math.max(...out, 0.01); const normalized = out.map((v) => Math.max(5, Math.round(5 + v / max * 17)));
      voicePeaks.set(clipKey, normalized); if (live) setPeaks(normalized);
      void ctx.close().catch(() => {});
    }).catch(() => { void ctx.close().catch(() => {}); });
    return () => { live = false; };
  }, [blob, clipKey, staticView]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => { const s = voicePlaybackState(); setProgress(s.duration ? s.currentTime / s.duration : 0); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  if (m.voices?.[part]?.pending) {
    return <div {...interaction} data-cssg data-who="ai" className="g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md"><div className="voice-bar voice-pending"><Spinner className="size-4" aria-label="正在生成语音" /></div><BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} /></div>;
  }
  const dur = clip?.dur || m.voices?.[part]?.dur || 0;
  const toggle = async () => {
    if (staticView) return;
    unlockAudio();
    if (playing) { stopPlaying(); setPlaying(false); return; }
    primeVoiceMix();
    setProgress(0); setPlaying(true);
    try {
      const audio = blob ?? (await loadVoiceClip(clipKey))?.blob ?? await onRegen(m, part);
      if (audio) await playBlob(audio, undefined, 0, true);
    } catch (e) { toast((e as Error).message || "播放失败"); }
    finally { setPlaying(false); }
  };
  // 宽度 = 播放键 + 波纹 + 时长；波纹条数按剩下的空间算，不再压到「0:01」上
  const width = Math.max(150, Math.min(260, 140 + Math.round(dur) * 8));
  const bars = Math.max(6, Math.floor((width - 108) / 5));
  const shown = Array.from({ length: bars }, (_, i) => peaks[Math.floor(i * peaks.length / bars)] || 6);
  return (
    <div {...interaction} data-cssg data-who="ai" className={`g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md${picked ? " part-picked" : ""}`} style={{ width }}>
      <div className="voice-bar">
        <button type="button" aria-label={playing ? "暂停" : "播放"} onClick={toggle} className="voice-play press">
          <span className="voice-dot">{playing ? <IconStop size={12} /> : <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>}</span>
        </button>
        <button type="button" aria-label="跳转播放位置" className="voice-peaks" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); const f = (e.clientX - r.left) / r.width; if (!playing) toggle(); seekVoice(f * (dur || 0)); setProgress(f); }}>
          {shown.map((h, i) => (
            <i key={i} className={`${i / bars < progress ? "played" : ""} ${playing && Math.abs(i / bars - progress) < 0.08 ? "voice-jump" : ""}`} style={{ height: `${h}px`, animationDelay: `${i * 0.04}s` }} />
          ))}
        </button>
        <span className="voice-dur">{dur ? fmtDur(dur * 1000) : "语音"}</span>
      </div>
      {textOpen && text && <div className="voice-text">{stripTr(text)}</div>}
      <BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} />
    </div>
  );
}

export function ThinkLine({ think, defaultOpen = false, live = false, translate = true }: { think: NonNullable<Msg["think"]>; defaultOpen?: boolean; live?: boolean; translate?: boolean }) {
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? defaultOpen;
  return (
    <div className="ec-think mb-1.5 pl-10">
      <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]" data-onwp>
        <button aria-expanded={open} onClick={() => setExpanded(!open)} className="flex min-h-11 items-center gap-1">
          <IconClock size={14} /> {live ? <>正在思考<span className="animate-blink">…</span></> : "思考过程"} <IconChevron size={13} className={`transition ${open ? "" : "-rotate-90"}`} />
        </button>
        {think.tags.map((t, i) => (
          <span key={i} className={`flex items-center gap-1 rounded-capsule px-2 py-0.5 [text-shadow:none] ${t.kind === "memory" ? "bg-sakura/60 text-rose" : "bg-white/50 text-[#3d393b]"}`}>
            {t.kind === "memory" ? <IconSpark size={12} /> : t.kind === "hand" ? <IconHand size={12} /> : <IconTool size={12} />}
            {t.label}
          </span>
        ))}
      </div>
      {open && (
        <div className="thinkbox -mt-2 max-w-full rounded-xl bg-tile/90 px-3 py-2 text-[13px] leading-[1.6] text-mute">
          <ThoughtText text={think.text} live={live} open={open} translate={translate} />
        </div>
      )}
    </div>
  );
}

type BubbleControl = {
  part: number;
  reaction?: Msg["reaction"];
  onHold?: (el: HTMLElement) => void;
  onSwipe?: () => void;
};

function useBubbleInteraction({ part, onHold, onSwipe }: Pick<BubbleControl, "part" | "onHold" | "onSwipe">) {
  const gesture = useMessagePress({ hold: onHold, swipe: onSwipe });
  return {
    "data-part": part,
    "data-swipeable": onSwipe ? "" : undefined,
    ...gesture,
  };
}

function BubbleOverlays({ reaction, swipeable }: { reaction?: Msg["reaction"]; swipeable: boolean }) {
  return <>
    {reaction && <span className="ec-reaction" aria-label={`表情回应 ${reaction.emoji}`}>{reaction.emoji}</span>}
    {swipeable && <span className="ec-swipe-reply" aria-hidden>↩</span>}
  </>;
}

function TextBubble({ control, mine, bubbleClass, picked, text, streaming }: {
  control: BubbleControl; mine: boolean; bubbleClass: string; picked: boolean; text: string; streaming: boolean;
}) {
  const interaction = useBubbleInteraction(control);
  return <div
    {...interaction}
    data-cssg
    data-who={mine ? "me" : "ai"}
    data-hue={mine ? "me" : undefined}
    data-tint={mine ? "0.22" : undefined}
    className={`${bubbleClass}${picked ? " part-picked" : ""}`}
  >
    {text}
    {streaming && <span className="ec-stream-caret animate-blink" aria-hidden />}
    <BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} />
  </div>;
}

function ImageBubble({ src, onZoom, control }: { src: string; onZoom: () => void; control: BubbleControl }) {
  const interaction = useBubbleInteraction(control);
  return <button type="button" onClick={onZoom} aria-label="查看图片" {...interaction} className="press rounded-xl">
    <img src={src} alt="" className="ec-image block h-24 w-24 rounded-xl object-cover" />
    <BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} />
  </button>;
}

function FileBubble({ control, ...props }: ComponentProps<typeof FileChip> & { control: BubbleControl }) {
  const interaction = useBubbleInteraction(control);
  return <FileChip {...props} interaction={interaction}
    overlay={<BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} />} />;
}

function StickerBubble({ who, sticker, alt, control }: {
  who: "me" | "ai"; sticker: string | NonNullable<ReturnType<typeof useMessageExpression>["sticker"]>; alt: string; control: BubbleControl;
}) {
  const interaction = useBubbleInteraction(control);
  return <div {...interaction} className="ep-message-sticker" data-who={who}>
    {typeof sticker === "string"
      // eslint-disable-next-line @next/next/no-img-element -- 截图表情已转换成本机 data URL
      ? <span className="ep-sticker-art"><img src={sticker} alt={alt} /></span>
      : <StickerImage sticker={sticker} />}
    <BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} />
  </div>;
}

function MissingBubble({ who, text, control }: { who: "me" | "ai"; text: string; control: BubbleControl }) {
  const interaction = useBubbleInteraction(control);
  return <p {...interaction} className="ep-message-sticker-missing" data-who={who} data-onwp>
    {text}
    <BubbleOverlays reaction={control.reaction} swipeable={!!control.onSwipe} />
  </p>;
}

export function PatLine({ m, onDelete }: {
  m: Pick<Msg, "role" | "patSelf" | "patSuffix"> & { id?: string | null };
  onDelete?: (id: string) => void;
}) {
  const name = useCharName();
  const id = m.id;
  const gesture = useMessagePress({ hold: id && onDelete ? () => onDelete(id) : undefined });
  const echo = m.role === "echo";
  const suffix = m.patSuffix ?? (echo ? "的小脸" : "的脑袋");
  return <div className="ec-pat" {...gesture}>
    {echo ? <><strong>{name}</strong> 拍了拍你{suffix}</>
      : m.patSelf ? <>你拍了拍自己{suffix}</>
        : <>你拍了拍 <strong>{name}</strong>{suffix && ` ${suffix}`}</>}
  </div>;
}

export function QuotedMessage({ quote, onJump }: { quote: NonNullable<Msg["quote"]>; onJump?: (id: string, part?: number) => void }) {
  const name = useCharName();
  const label = `${quote.who === "me" ? "我" : name}：${quote.text}`;
  return onJump ? <button type="button" className="ec-quote" onClick={() => onJump(quote.id, quote.part)} title={label}>{label}</button>
    : <span className="ec-quote">{label}</span>;
}

const ACTION_LABEL: Record<ReplyAction, string> = { retry: "重试", settings: "去设置", relogin: "重新登录", continue: "接着说" };
const KIND_ACTIONS: Record<string, ReplyAction[]> = {
  login: ["relogin", "settings"], quota: ["settings", "retry"], network: ["retry"], param: ["settings", "retry"],
  timeout: ["retry", "settings"], busy: ["retry"], other: ["retry", "settings"],
};

/** 出错卡片：说人话的原因 + 能做的事；已经写出的字照样留在上面的气泡里 */
function ErrorCard({ m, onAction, busy }: { m: Msg; onAction: (a: ReplyAction) => void; busy: boolean }) {
  const acts = (m.actions?.length ? m.actions : KIND_ACTIONS[m.errorKind || "other"] || ["retry"]).filter((a) => a !== "continue");
  return (
    <div className="flex items-end gap-2">
      {!m.text && <Avatar />}
      <div className={`g ec-error reply-err ${m.text ? "ml-10" : ""}`} data-cssg data-tint="0.12" role="alert">
        <p className="t">{m.text ? "这条没写完 (；´д｀)" : "回复失败了 (；´д｀)"}</p>
        {m.errorMessage && <p className="d">{m.errorMessage}</p>}
        {m.text && <p className="d mute">已经写出的字都留着</p>}
        <div className="acts">
          {acts.map((a) => (
            <button key={a} type="button" disabled={busy && a === "retry"} onClick={() => onAction(a)} className={a === "retry" ? "on" : ""}>
              {a === "retry" && <IconRetry size={15} />}{ACTION_LABEL[a]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type Capture = { media: ShotMedia; showAvatar: boolean; avatar: string; paper: boolean };
type BubbleProps = {
  capture?: Capture; stickerChatModel?: VisionModel; voiceTextOpen: string[] | false; m: Msg;
  quiet: boolean; showThinkingSummary: boolean; latest: boolean; selecting: boolean; pickedParts?: number[];
  split: boolean; translateThink: boolean; translateShow: "below" | "tap" | "off";
  onMenu: (el: HTMLElement, m: Msg, part?: number) => void; onAction: (a: ReplyAction) => void;
  busy: boolean; onSpeak: (m: Msg) => void; speaking: string | null;
  onVoice: (m: Msg, part: number) => Promise<Blob | undefined>; toast: (message: string) => void; groupFirst: boolean;
  onQuote?: (m: Msg, text: string, part?: number) => void;
  onJump?: (id: string, part?: number) => void;
  onPat?: (mine: boolean) => void;
  onPatDelete?: (id: string) => void;
};

function MessageBubble({ capture, stickerChatModel, voiceTextOpen, m, quiet, showThinkingSummary, latest,
  selecting, pickedParts, split, translateThink, translateShow, onMenu, onAction, busy, onSpeak,
  speaking, onVoice, toast, groupFirst, onQuote, onJump, onPat }: BubbleProps) {
  const mine = messageSide(m.role) === "me";
  const liveExpression = useMessageExpression(m, stickerChatModel, !!capture);
  const expression = capture ? { ...capture.media.expression, unavailable: !!capture.media.expression.name && !capture.media.expression.sticker }
    : liveExpression;
  const expressionName = capture?.media.expression.name || m.stickerLabel?.name || "表情";
  const [zoom, setZoom] = useState<string | null>(null);
  const picture = m.album?.picture;
  const cached = useBlobUrls(!capture && !m.images?.length ? Array.from({ length: m.imageCount ?? 0 }, (_, i) => chatPhotoKey(m.id, i)) : []);
  const sent = m.images?.length ? m.images : cached.filter((src): src is string => !!src);
  const images = capture ? capture.media.images : picture ? [albumFileUrl(picture.id), ...sent] : sent;
  const hasImages = images.length > 0;
  const interactions = !capture && !selecting && m.status !== "streaming";
  function bubbleControl(part: number, text: string, segmented = false, reaction?: Msg["reaction"]): BubbleControl {
    const snapshot = stripTr(text).trim();
    return {
      part,
      reaction,
      onHold: interactions ? (el: HTMLElement) => onMenu(el, m, part) : undefined,
      onSwipe: interactions && onQuote && snapshot ? () => onQuote(m, snapshot, segmented ? part : undefined) : undefined,
    };
  }
  const canShowSummary = showThinkingSummary;
  const visibleSteps = canShowSummary ? m.steps : m.steps?.filter(step => step.kind !== "thinking");
  const thoughts = !mine && hasTaskTrace(visibleSteps) ? <ChatTrace key={m.genId ?? m.id} steps={visibleSteps!} reasoning={canShowSummary ? m.reasoning : undefined} streaming={m.status === "streaming"} translate={translateThink} />
    : !mine && canShowSummary && m.reasoning?.trim() ? <ThinkLine think={{ text: m.reasoning, tags: [] }} defaultOpen={!quiet} live={m.status === "streaming" && !m.text} translate={translateThink} />
    : !mine && canShowSummary && m.think ? <ThinkLine think={m.think} defaultOpen={!quiet} translate={translateThink} />
    : null;
  const paper = (!capture || capture.paper) && !mine && m.innerVoice?.trim()
    ? <div className="pl-10"><InnerVoiceNote expanded={!!capture} text={m.innerVoice} at={m.at} /></div>
    : !capture && latest && m.innerVoiceRequested && m.status === "done"
      ? <p className="pl-10 text-[12px]" data-onwp>这条回复没有附心声纸条</p> : null;
  const beforeBubble = !capture && (thoughts || (canShowSummary && m.proactiveThinking)) && (
    <div className="ec-message-thoughts">
      {thoughts}
      {canShowSummary && m.proactive && <ProactiveThinking thinking={m.proactiveThinking} />}
    </div>
  );
  const parts = expression.text ? messageBubbleParts({ ...m, text: expression.text }, split) : [];
  const firstBubble = parts.findIndex((part, i) => !!m.voices?.[i] || !!stripTr(part));
  const clipKeys = m.voices ? voiceClipKeys(m, parts) : [];
  const translation = !mine && m.card?.type === "translate" ? m.card.target : null;
  const [showTranslation, setShowTranslation] = useState(translateShow === "below");
  const [openParts, setOpenParts] = useState<number[]>([]);
  const toggleTranslation = (part: number) => setOpenParts(previous => previous.includes(part)
    ? previous.filter(index => index !== part) : [...previous, part]);
  const bubbleClass = `g bub ec-bubble inline-block whitespace-pre-wrap break-words px-4 py-2.5 text-[15px] leading-[22px] transition ${selecting ? "" : "active:scale-[0.98]"} ${
    mine ? "me float-right rounded-[22px] rounded-br-md" : "ai rounded-[22px] rounded-bl-md"
  }`;
  if (m.card?.type === "player_command" && !expression.text && m.status === "done")
    return <>{beforeBubble}<p className="cm-command-note"><CharName />{playerActionText(m.card)}</p></>;
  if (!expression.text && !expression.sticker && !expression.unavailable && !m.card && !m.album?.request && !m.letterIds?.length && !hasImages && !m.imageCount && !m.files?.length && !m.quote && m.status !== "error") {
    return (beforeBubble || paper) && (
      <div className="pt-2">
        {paper}
        {beforeBubble}
        {m.status === "stopped" && <p className="pl-10 text-[12px]" data-onwp>已停止生成</p>}
        {m.note && <p className="pl-10 text-[12px]" data-onwp>{m.note}</p>}
      </div>
    );
  }
  if (m.status === "error" && !expression.text && !expression.sticker && !expression.unavailable) {
    return (
      <div className="pt-2">
        {paper}
        {beforeBubble}
        <ErrorCard m={m} onAction={onAction} busy={busy} />
      </div>
    );
  }
  return (
    <div className="pt-2">
    {m.room === "music" && groupFirst && <small className={`cm-room-tag ${mine ? "text-right" : ""}`}>一起听</small>}
    {paper}
    {beforeBubble}
    <div className={`flex items-end gap-2 ${mine ? "justify-end" : ""}`}>
      {!mine && (!capture || capture.showAvatar) && <Avatar hidden={!groupFirst} override={capture?.avatar} onPat={interactions ? onPat : undefined} />}
      <div className={`min-w-0 max-w-[80%] ${m.card && m.status === "done" ? "w-[80%]" : ""}`}>
        {m.quote && <QuotedMessage quote={m.quote} onJump={interactions ? onJump : undefined} />}
        {hasImages && (
          <div className={`mb-1.5 flex flex-wrap gap-1.5 ${mine ? "justify-end" : ""}`}>
            {images.map((src, i) => (
              <ImageBubble key={i} src={src} onZoom={() => setZoom(src)}
                control={bubbleControl(0, picture?.caption || "图片", false, i === 0 && !parts.length && !expression.sticker ? m.reaction : undefined)} />
            ))}
          </div>
        )}
        {picture?.caption && <p className="mb-1 text-[13px]" data-onwp>{picture.caption}</p>}
        {m.album?.request && <AlbumRequest id={m.id} request={m.album.request} capture={!!capture} />}
        {!hasImages && !!m.imageCount && <MissingBubble who={messageSide(m.role)} text="此处没有可预览的原图"
          control={bubbleControl(0, "图片", false, firstBubble < 0 ? m.reaction : undefined)} />}
        {m.letterIds?.map(id => <LetterCard key={id} id={id} prepared={capture ? capture.media.letters[id] ?? null : undefined} />)}
        {!!m.files?.length && (
          <div className={`mb-1.5 flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
            {m.files.map((f, i) => (
              <FileBubble key={i} mine={mine} name={f.name} bytes={f.bytes} chars={f.chars}
                cacheKey={fileKey(m.id, i)} text={f.text} toast={toast}
                control={bubbleControl(0, `附件：${f.name}`, false, i === 0 && !parts.length && !hasImages && !expression.sticker ? m.reaction : undefined)} />
            ))}
          </div>
        )}
        {<div className={`ec-bubbles flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
          {parts.map((p, i) => { const trs = mine ? [] : splitTr(p).trs; const control = bubbleControl(i, !mine && m.voices?.[i] ? (stripTr(p).trim() || "语音") : p, parts.length > 1, i === firstBubble ? m.reaction : undefined); return (
            <Fragment key={i}>
            {!mine && m.voices?.[i] ? <VoiceBar key={clipKeys[i]} clipKey={clipKeys[i]} staticView={!!capture} m={m} text={p} part={i} onRegen={onVoice} toast={toast} textOpen={!!voiceTextOpen && voiceTextOpen.includes(`${m.id}:${i}`)} control={control} picked={!!pickedParts?.includes(i)} /> : !splitTr(p).text && trs.length ? null : <TextBubble
              control={control}
              mine={mine}
              bubbleClass={bubbleClass}
              picked={!!pickedParts?.includes(i)}
              text={splitTr(p).text}
              streaming={!capture && m.status === "streaming" && i === parts.length - 1}
            />}
            {trs.length > 0 && translateShow !== "off" && (
              translateShow === "tap" && !openParts.includes(i)
                ? <button type="button" onClick={() => toggleTranslation(i)} className="ec-tr block min-h-11 px-2 text-left text-[13px] text-mute" data-onwp>看翻译</button>
                : <div className="ec-tr px-2 pt-0.5 text-[13px] leading-5" data-onwp onClick={translateShow === "tap" ? () => toggleTranslation(i) : undefined}>{trs.join(" ")}</div>
            )}
            </Fragment>
          ); })}
        </div>}
        {mine && <div className="clear-both" />}
        {expression.sticker && <StickerBubble who={messageSide(m.role)} sticker={expression.sticker}
          alt={capture?.media.expression.name || "表情"}
          control={bubbleControl(0, expressionName, false, !parts.length ? m.reaction : undefined)} />}
        {expression.unavailable && <MissingBubble who={messageSide(m.role)} text={capture?.media.expression.name || "表情包不在这台设备上"}
          control={bubbleControl(0, expressionName, false, !parts.length && !hasImages ? m.reaction : undefined)} />}
        {translation && translateShow !== "off" && (
          translateShow === "tap" && !showTranslation ? (
            <button type="button" onClick={() => setShowTranslation(true)} className="mt-1 min-h-11 px-2 text-left text-[13px] text-mute">看翻译</button>
          ) : translateShow === "tap" ? (
            <button type="button" onClick={() => setShowTranslation(false)} className="mt-1 min-h-11 px-2 text-left text-[13px] leading-5 text-mute">{translation}</button>
          ) : <div className="mt-1 px-2 text-[13px] leading-5 text-mute">{translation}</div>
        )}
        {m.card && m.card.type !== "translate" && m.card.type !== "player_command" && m.status === "done" && <ResultCard card={m.card.type === "song" && capture ? { ...m.card, cover: capture.media.cover || "" } : m.card} />}
        {m.status === "stopped" && <p className="mt-1 pl-2 text-[12px]" data-onwp>已停止生成，写出的字留着</p>}
        {m.note && <p className="mt-1 pl-2 text-[12px]" data-onwp>{m.note}</p>}
      </div>
      {mine && (!capture || capture.showAvatar) && <Avatar mine hidden={!groupFirst} override={capture?.avatar} onPat={interactions ? onPat : undefined} />}
    </div>
    {m.card?.type === "player_command" && m.status === "done" && <p className="cm-command-note"><CharName />{playerActionText(m.card)}</p>}
    {m.status === "error" && <div className="mt-1.5"><ErrorCard m={m} onAction={onAction} busy={busy} /></div>}
    {zoom && <PhotoViewer src={zoom} label={picture?.caption || "聊天图片"} onClose={() => setZoom(null)} />}
    </div>
  );
}

/* ---------- 结果卡片 ---------- */

function ResultCard({ card }: { card: Exclude<Card, { type: "player_command" }> }) {
  const [playing, setPlaying] = useState<number | null>(null);
  const [big, setBig] = useState<number | null>(null);
  const shell = "mt-2 overflow-hidden rounded-[22px] bg-tile shadow-soft";

  if (card.type === "song") return <SongCard song={card} />;
  if (card.type === "images")
    return (
      <div className={shell + " p-2"}>
        <div className="grid grid-cols-2 gap-2">
          {card.items.map((it, i) => (
            <button
              key={i}
              onClick={() => setBig(big === i ? null : i)}
              className={`press relative grid place-items-center overflow-hidden rounded-2xl text-[34px] ${big === i ? "col-span-2 aspect-[16/10]" : "aspect-square"}`}
              style={{ background: `linear-gradient(150deg, ${it.from}, ${it.to})` }}
            >
              <IconImage size={30} className="text-white/80" />
              <span className="absolute bottom-1.5 left-2 rounded-capsule bg-white/70 px-2 py-0.5 text-[12px] text-[#3d393b]">{it.title}</span>
            </button>
          ))}
        </div>
      </div>
    );

  if (card.type === "music")
    return (
      <div className={shell + " divide-y divide-line"}>
        {card.tracks.map((t, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-fog to-sakura/60 text-orb"><IconMusic size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium">{t.title}</p>
              <p className="truncate text-[13px] text-mute">{t.artist} · {t.dur}</p>
            </div>
            <button
              aria-label={playing === i ? "暂停" : "播放"}
              onClick={() => setPlaying(playing === i ? null : i)}
              className={`press grid h-9 w-9 place-items-center rounded-full ${playing === i ? "bg-rose text-white" : "bg-orb text-white"}`}
            >
              {playing === i ? <IconStop size={14} /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>}
            </button>
          </div>
        ))}
      </div>
    );

  if (card.type === "file") return <FileChip name={card.name} text={card.content}
    fileId={card.fileId} excerpt={card.preview} />;

  if (card.type === "diff")
    return (
      <div className={shell}>
        <p className="px-4 pt-3 text-[13px] text-mute">修改结果 · {card.file}</p>
        <div className="m-3 mt-2 overflow-hidden rounded-xl bg-fog font-mono text-[12px] leading-6">
          {card.lines.map((l, i) => (
            <div key={i} className={`truncate px-3 ${l.t === "+" ? "bg-sakura/30 text-rose" : l.t === "-" ? "text-mute line-through decoration-mute/50" : ""}`}>
              {l.t} {l.s}
            </div>
          ))}
        </div>
      </div>
    );

  return (
    <div className={shell + " p-4"}>
      <p className="text-[13px] text-mute">原文</p>
      <p className="text-[15px]">{card.source}</p>
      <div className="my-2.5 h-px bg-line" />
      <p className="text-[13px] text-rose">译文</p>
      <p className="text-[15px] font-medium">{card.target}</p>
    </div>
  );
}

// 流式输出时只有正在写的那条消息对象会变，其余气泡跳过重渲染（父组件传入的回调需保持稳定）
export default memo(function ChatMessage(props: BubbleProps) {
  if (props.m.kind === "pat") return <PatLine m={props.m} onDelete={props.selecting || props.capture ? undefined : props.onPatDelete} />;
  if (props.m.interactionOnly) return null;
  return <MessageBubble {...props} />;
});
