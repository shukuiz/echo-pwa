"use client";

import { SongCard } from "@/components/music/CloudControls";
import { StickerImage, useMessageExpression } from "./StickerImage";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  IconChevron, IconClock, IconCode, IconHand, IconImage, IconMusic, IconRetry, IconSpark, IconStop, IconTool, IconWand,
} from "@/components/Icons";
import { api } from "@/lib/api";
import { fmtDur, splitTextIntoBubbles } from "@/lib/chat-presentation";
import { splitTr, stripTr } from "@/lib/echo-actions";
import { fileKindLabel, type Card, type Msg, type ReplyAction } from "@/lib/model";
import { useStore } from "@/lib/store";
import { getVoiceBlob, playBlob, seekVoice, stopPlaying, unlockAudio, voicePlaybackState } from "@/lib/wav";
import { FileChip, fileKey } from "./FilePreview";
import InnerVoiceNote from "./InnerVoiceNote";

/** 喇叭图标（图标库里没有，内联一个） */
function IconSpeaker({ size = 15, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 9.5v5h3l4.5 3.5v-12L7 9.5H4z" /><path d="M16 8.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

export function Avatar({ mine = false, hidden = false }: { mine?: boolean; hidden?: boolean }) {
  const { settings } = useStore();
  const src = mine ? settings.avatarMe : settings.avatarEcho;
  if (src) return <img src={src} alt={mine ? "我" : "echo"} className={`ec-avatar h-9 w-9 shrink-0 self-start rounded-full object-cover ${hidden ? "invisible" : ""}`} />;
  return (
    <span data-cssg className={`g ec-avatar ec-avatar-empty grid h-9 w-9 shrink-0 place-items-center self-start rounded-full text-[14px] ${hidden ? "invisible" : ""}`} style={{ "--r": "999px" } as React.CSSProperties}>
      {mine ? "我" : "e"}
    </span>
  );
}

/** 语音条：一条可反复播放的语音；音频在内存里，刷新后失效可重新生成 */
const voicePeaks = new Map<string, number[]>();
const fallbackPeaks = (id: string) => Array.from({ length: 28 }, (_, i) => 5 + ((id.charCodeAt(i % id.length) * 17 + i * 29) % 15));

function VoiceBar({ m, text, part = 0, onRegen, toast, textOpen, press }: { m: Msg; text: string; part?: number; onRegen: (m: Msg) => void; toast: (message: string) => void; textOpen: boolean; press: Record<string, unknown> }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [peaks, setPeaks] = useState(() => voicePeaks.get(`${m.id}:${part}`) || fallbackPeaks(`${m.id}:${part}`));
  const blob = getVoiceBlob(m.id, part);
  useEffect(() => {
    if (!blob || voicePeaks.has(`${m.id}:${part}`)) return;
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
      voicePeaks.set(`${m.id}:${part}`, normalized); if (live) setPeaks(normalized);
      void ctx.close().catch(() => {});
    }).catch(() => { void ctx.close().catch(() => {}); });
    return () => { live = false; };
  }, [blob, m.id, part]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => { const s = voicePlaybackState(); setProgress(s.duration ? s.currentTime / s.duration : 0); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  if (m.voice?.pending) {
    return <div {...press} data-cssg data-who="ai" className="g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md"><div className="voice-bar voice-pending">{Array.from({ length: 16 }, (_, i) => <i key={i} style={{ height: `${6 + (i * 7) % 15}px` }} />)}</div></div>;
  }
  if (!blob) {
    return (
      <button type="button" onClick={() => onRegen(m)} className="press mt-1.5 flex items-center gap-1.5 pl-1 text-[12px] text-rose underline underline-offset-2" data-onwp>
        <IconSpeaker size={13} /> 语音条失效，点此重新生成
      </button>
    );
  }
  const dur = m.voice?.dur || 0;
  const toggle = () => {
    unlockAudio();
    if (playing) { stopPlaying(); setPlaying(false); return; }
    setProgress(0); setPlaying(true);
    void playBlob(blob).catch((e) => toast((e as Error).message || "播放失败")).finally(() => setPlaying(false));
  };
  const width = Math.max(120, Math.min(260, 120 + Math.round(dur) * 8));
  const bars = Math.max(10, Math.round((width - 100) / 5));
  const shown = Array.from({ length: bars }, (_, i) => peaks[Math.floor(i * peaks.length / bars)] || 6);
  return (
    <div {...press} data-cssg data-who="ai" className="g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md" style={{ width }}>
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
      {textOpen && text && <div className="voice-text">{stripTr(text)}{splitTr(text).trs.map((t, i) => <div key={i} className="voice-tr">{t}</div>)}</div>}
    </div>
  );
}

function ThinkLine({ think, defaultOpen = false, live = false, translate = true }: { think: NonNullable<Msg["think"]>; defaultOpen?: boolean; live?: boolean; translate?: boolean }) {
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? defaultOpen;
  const box = useRef<HTMLParagraphElement>(null);
  // 思考翻译：展开时才请求（不展开不花钱），翻完缓存在组件里；失败就保持原文
  const [zh, setZh] = useState("");
  const [orig, setOrig] = useState(false);
  const [tr, setTr] = useState<"idle" | "loading" | "done" | "none">("idle");
  const asked = useRef("");
  // 边想边写：展开时跟着滚到最新一行
  useEffect(() => { if (live && open && box.current) box.current.scrollTop = box.current.scrollHeight; }, [think.text, live, open]);
  useEffect(() => {
    if (!translate || !open || live || tr !== "idle") return;
    const t = (think.text || "").trim();
    if (!t || asked.current === t) return;
    asked.current = t;
    setTr("loading");
    api.translateThought(t)
      .then((r) => { if (r?.text) { setZh(r.text); setTr("done"); } else setTr("none"); })
      .catch(() => setTr("none"));
  }, [open, live, translate, think.text, tr]);
  const showingZh = tr === "done" && !!zh && !orig;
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
          <p ref={box} className={`max-w-full whitespace-pre-wrap break-words ${live ? "max-h-40 overflow-y-auto" : ""}`}>{mdBold(showingZh ? zh : think.text)}</p>
          {!live && (tr === "loading" || tr === "done") && (
            <div className="mt-1 flex items-center gap-2 text-[11.5px] opacity-70" data-onwp>
              {tr === "loading" ? <span>正在翻译…</span> : <button type="button" onClick={() => setOrig(!orig)} className="underline underline-offset-2">{orig ? "看译文" : "看原文"}</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 长按 500ms 或右键：触发 cb；手指一动（滚动）就取消；长按触发后吞掉随后的那次点击 */
/** 思考框里只认 **加粗**，别把星号露出来 */
function mdBold(text: string) {
  return String(text ?? "").split(/(\*\*[^*\n]+\*\*)/g).map((seg, i) => /^\*\*[^*\n]+\*\*$/.test(seg) ? <b key={i} className="text-ink">{seg.slice(2, -2)}</b> : seg.replace(/\*\*/g, ""));
}

function useLongPress(cb: (el: HTMLElement) => void, disabled: boolean, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clear = () => { clearTimeout(timer.current); start.current = null; };
  useEffect(() => clear, []);
  if (disabled) return {};
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      const el = e.currentTarget;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { fired.current = true; start.current = null; navigator.vibrate?.(8); cb(el); }, ms);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s0 = start.current;
      if (s0 && Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > 8) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      clear();
      if (!fired.current) cb(e.currentTarget);
      fired.current = false;
    },
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (fired.current) { e.stopPropagation(); e.preventDefault(); fired.current = false; }
    },
  };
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
    <div className="flex items-end gap-2 animate-rise">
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

export default function MessageBubble({ voiceTextOpen, m, quiet, latest, selecting, split, translateThink, translateShow, onMenu, onAction, busy, onSpeak, speaking, onVoice, toast, groupFirst }: { voiceTextOpen: boolean; m: Msg; quiet: boolean; latest: boolean; selecting: boolean; split: boolean; translateThink: boolean; translateShow: "below" | "tap" | "off"; onMenu: (el: HTMLElement, m: Msg, part?: number) => void; onAction: (a: ReplyAction) => void; busy: boolean; onSpeak: (m: Msg) => void; speaking: string | null; onVoice: (m: Msg) => void; toast: (message: string) => void; groupFirst: boolean }) {
  const mine = m.role === "user";
  const expression = useMessageExpression(m);
  const [zoom, setZoom] = useState<string | null>(null);
  const hasImages = !!(m.images && m.images.length);
  const press = useLongPress((el) => onMenu(el, m, Number(el.closest<HTMLElement>("[data-part]")?.dataset.part || 0)), selecting || m.status === "streaming");
  const thoughts = !mine && m.reasoning?.trim() ? <ThinkLine think={{ text: m.reasoning, tags: [] }} defaultOpen={!quiet} live={m.status === "streaming" && !m.text} translate={translateThink} />
    : !mine && m.think ? <ThinkLine think={m.think} defaultOpen={!quiet} translate={translateThink} />
    : null;
  const paper = !mine && m.status !== "streaming" && m.innerVoice?.trim()
    ? <div className="pl-10"><InnerVoiceNote text={m.innerVoice} at={m.at} /></div>
    : null;
  // 只拆「echo 的、生成完成的、开关打开的、短回复」；流式/我方/小作文都保持单气泡
  const parts = expression.text ? (!mine && split && m.status === "done" ? splitTextIntoBubbles(expression.text) : [expression.text]) : [];
  const multi = parts.length > 1;
  const translation = !mine && m.card?.type === "translate" ? m.card.target : null;
  const [showTranslation, setShowTranslation] = useState(translateShow === "below");
  const bubbleClass = `g bub ec-bubble inline-block whitespace-pre-wrap break-words px-4 py-2.5 text-[15px] leading-[22px] transition ${selecting ? "" : "active:scale-[0.98]"} ${
    mine ? "me float-right rounded-[22px] rounded-br-md" : "ai rounded-[22px] rounded-bl-md"
  }${multi ? " animate-rise" : ""}`;
  const bubbleStyle = (i: number) => multi ? { animationDelay: `${i * 0.28}s`, animationFillMode: "both" as const } : undefined;
  if (m.card?.type === "player_command" && !expression.text && m.status === "done")
    return <p className="cm-command-note">{m.card.label}</p>;
  if (!expression.text && !expression.sticker && !expression.unavailable && !m.card && !hasImages && m.status !== "error") {
    return (thoughts || paper) && (
      <div className="pt-2">
        {thoughts}
        {paper}
        {m.status === "stopped" && <p className="pl-10 text-[12px]" data-onwp>已停止生成</p>}
        {m.note && <p className="pl-10 text-[12px]" data-onwp>{m.note}</p>}
      </div>
    );
  }
  if (m.status === "error" && !expression.text && !expression.sticker && !expression.unavailable) {
    return (
      <div className="pt-2">
        {thoughts}
        {paper}
        <ErrorCard m={m} onAction={onAction} busy={busy} />
      </div>
    );
  }
  return (
    <div className="pt-2 animate-rise">
    {m.room === "music" && groupFirst && <small className={`cm-room-tag ${mine ? "text-right" : ""}`}>一起听</small>}
    {thoughts}
    {paper}
    <div className={`flex items-end gap-2 ${mine ? "justify-end" : ""}`}>
      {!mine && <Avatar hidden={!groupFirst} />}
      <div className={`max-w-[80%] ${m.card && m.status === "done" ? "w-[80%]" : ""}`}>
        {hasImages && (
          <div className={`mb-1.5 flex flex-wrap gap-1.5 ${mine ? "justify-end" : ""}`}>
            {m.images!.map((src, i) => (
              <button key={i} type="button" onClick={() => setZoom(src)} className="press overflow-hidden rounded-xl">
                <img src={src} alt="" className="ec-image h-24 w-24 object-cover" />
              </button>
            ))}
          </div>
        )}
        {!!m.files?.length && (
          <div className={`mb-1.5 flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
            {m.files.map((f, i) => (
              <FileChip key={i} mine={mine} name={f.name}
                sub={`${f.chars > 1000 ? `${Math.round(f.chars / 1000)}k 字` : `${f.chars} 字`} · 点开预览`}
                onOpen={() => window.dispatchEvent(new CustomEvent("echo-file-preview", { detail: { name: f.name, text: f.text || undefined, key: fileKey(m.id, i), from: mine ? "me" : "ta", chars: f.chars } }))} />
            ))}
          </div>
        )}
        {<div className={`ec-bubbles${multi ? ` flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}` : ""}`}>
          {parts.map((p, i) => { const trs = mine ? [] : splitTr(p).trs; return (
            <Fragment key={i}>
            {!mine && m.voice && (m.voice.part ?? 0) === i ? <VoiceBar m={m} text={p} part={i} onRegen={onVoice} toast={toast} textOpen={voiceTextOpen} press={{ ...press, "data-part": i } as unknown as Record<string, unknown>} /> : <div
              {...press}
              data-part={i}
              data-cssg
              data-who={mine ? "me" : "ai"}
              data-hue={mine ? "me" : undefined}
              data-tint={mine ? "0.22" : undefined}
              className={bubbleClass}
              style={bubbleStyle(i)}
            >
              {splitTr(p).text}
              {m.status === "streaming" && i === parts.length - 1 && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-blink bg-rose" />}
            </div>}
            {trs.length > 0 && translateShow !== "off" && (
              translateShow === "tap" && !showTranslation
                ? <button type="button" onClick={() => setShowTranslation(true)} className="ec-tr block min-h-11 px-2 text-left text-[13px] text-mute" data-onwp>看翻译</button>
                : <div className="ec-tr px-2 pt-0.5 text-[13px] leading-5" data-onwp onClick={translateShow === "tap" ? () => setShowTranslation(false) : undefined}>{trs.join(" ")}</div>
            )}
            </Fragment>
          ); })}
        </div>}
        {mine && <div className="clear-both" />}
        {expression.sticker && <div {...press} className="ep-message-sticker" data-part="0"><StickerImage sticker={expression.sticker} /></div>}
        {expression.unavailable && <p {...press} className="ep-message-sticker-missing" data-onwp>表情包不在这台设备上</p>}
        {translation && translateShow !== "off" && (
          translateShow === "tap" && !showTranslation ? (
            <button type="button" onClick={() => setShowTranslation(true)} className="mt-1 min-h-11 px-2 text-left text-[13px] text-mute">看翻译</button>
          ) : translateShow === "tap" ? (
            <button type="button" onClick={() => setShowTranslation(false)} className="mt-1 min-h-11 px-2 text-left text-[13px] leading-5 text-mute">{translation}</button>
          ) : <div className="mt-1 px-2 text-[13px] leading-5 text-mute">{translation}</div>
        )}
        {m.card && m.card.type !== "translate" && m.card.type !== "player_command" && m.status === "done" && <ResultCard card={m.card} />}
        {m.status === "stopped" && <p className="mt-1 pl-2 text-[12px]" data-onwp>已停止生成，写出的字留着</p>}
        {m.note && <p className="mt-1 pl-2 text-[12px]" data-onwp>{m.note}</p>}
      </div>
      {mine && <Avatar mine hidden={!groupFirst} />}
    </div>
    {m.card?.type === "player_command" && m.status === "done" && <p className="cm-command-note">{m.card.label}</p>}
    {m.status === "error" && <div className="mt-1.5"><ErrorCard m={m} onAction={onAction} busy={busy} /></div>}
    {zoom && (
      <div className="fixed inset-0 z-[80] grid place-items-center bg-black/80 p-4" onClick={() => setZoom(null)}>
        <img src={zoom} alt="" className="max-h-[88vh] max-w-[92vw] rounded-lg object-contain" />
      </div>
    )}
    </div>
  );
}

/* ---------- 结果卡片 ---------- */

function ResultCard({ card }: { card: Exclude<Card, { type: "player_command" }> }) {
  const [playing, setPlaying] = useState<number | null>(null);
  const [big, setBig] = useState<number | null>(null);
  const shell = "mt-2 animate-pop overflow-hidden rounded-[22px] bg-tile shadow-soft";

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

  if (card.type === "file")
    return (
      <div className={shell}>
        <div className="flex items-center gap-3 px-4 pt-3">
          <span className="orb h-9 w-9 shrink-0">{card.kind === "miniapp" ? <IconCode size={18} /> : <IconWand size={18} />}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium">{card.name}</p>
            <p className="text-[12px] text-mute">{fileKindLabel[card.kind]} · 已存入文件柜</p>
          </div>
        </div>
        <pre className="mx-3 mt-2 max-h-28 overflow-hidden whitespace-pre-wrap rounded-xl bg-fog px-3 py-2 font-mono text-[12px] leading-5 text-ink/80">{card.preview}</pre>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("echo-file-preview", { detail: { name: card.name, text: card.content || card.preview, from: "ta" } }))} className="press m-3 block w-[calc(100%-24px)] rounded-capsule bg-sakura/40 py-2 text-center text-[15px] text-rose">点开预览</button>
      </div>
    );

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
