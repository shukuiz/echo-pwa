"use client";

import { useEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { IconStop } from "@/components/Icons";
import { loadVoiceClip, peekVoiceClip } from "@/lib/chat-voice";
import { playBlob, seekVoice, stopPlaying, unlockAudio, voicePlaybackState } from "@/lib/wav";
import { primeVoiceMix } from "@/lib/voice-mix";
import { fmtDur } from "@/lib/chat-presentation";
import { stripTr } from "@/lib/echo-actions";

/** 语音条：一条可反复播放的语音 */
const voicePeaks = new Map<string, number[]>();
let waveformContext: AudioContext | undefined;
const fallbackPeaks = (id: string) => Array.from({ length: 28 }, (_, i) => 5 + ((id.charCodeAt(i % id.length) * 17 + i * 29) % 15));

type Props = {
  text: string;
  clipKey: string;
  voice?: { dur?: number; pending?: boolean };
  onRegen: () => Promise<Blob | undefined>;
  toast: (message: string) => void;
  textOpen: boolean;
  interaction?: ComponentPropsWithRef<"div">;
  children?: ReactNode;
  staticView?: boolean;
  picked?: boolean;
};

export default function VoiceBar({ text, clipKey, voice, onRegen, toast, textOpen, interaction, children, staticView, picked }: Props) {
  const owner = useRef({ attempt: 0 });
  const resumeAt = useRef(0);
  useEffect(() => {
    const player = owner.current;
    return () => { player.attempt++; stopPlaying(player); };
  }, []);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [peaks, setPeaks] = useState(() => voicePeaks.get(clipKey) || fallbackPeaks(clipKey));
  const [restored, setRestored] = useState<{ key: string; clip: ReturnType<typeof peekVoiceClip> }>();
  const clip = peekVoiceClip(clipKey) ?? (restored?.key === clipKey ? restored.clip : undefined);
  const blob = clip?.blob;
  useEffect(() => {
    let active = true;
    if (!staticView && !peekVoiceClip(clipKey)) void loadVoiceClip(clipKey).then(found => { if (active) setRestored({ key: clipKey, clip: found }); });
    return () => { active = false; };
  }, [clipKey, staticView]);
  useEffect(() => {
    if (staticView || !blob || voicePeaks.has(clipKey)) return;
    let live = true;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    void blob.arrayBuffer().then(data => {
      waveformContext ??= new Ctx();
      return waveformContext.decodeAudioData(data);
    }).then((buffer) => {
      const channel = buffer.getChannelData(0); const out = Array.from({ length: 28 }, (_, i) => {
        const from = Math.floor(i * channel.length / 28), to = Math.max(from + 1, Math.floor((i + 1) * channel.length / 28));
        let peak = 0; for (let j = from; j < to; j++) peak = Math.max(peak, Math.abs(channel[j]));
        return peak;
      });
      const max = Math.max(...out, 0.01); const normalized = out.map((v) => Math.max(5, Math.round(5 + v / max * 17)));
      voicePeaks.set(clipKey, normalized); if (live) setPeaks(normalized);
    }).catch(() => {});
    return () => { live = false; };
  }, [blob, clipKey, staticView]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => { const s = voicePlaybackState(owner.current); setProgress(s.duration ? s.currentTime / s.duration : 0); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  if (loading || voice?.pending) {
    return <div {...interaction} data-cssg data-who="ai" className="g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md"><div className="voice-bar voice-pending"><Spinner className="size-4" aria-label="正在准备语音" /></div>{children}</div>;
  }
  const dur = clip?.dur || voice?.dur || 0;
  const toggle = async (start = resumeAt.current) => {
    if (staticView) return;
    unlockAudio();
    const ticket = ++owner.current.attempt;
    if (playing) {
      resumeAt.current = voicePlaybackState(owner.current).currentTime;
      stopPlaying(owner.current);
      setPlaying(false);
      return;
    }
    primeVoiceMix();
    setProgress(dur ? start / dur : 0);
    if (!blob) setLoading(true);
    try {
      const audio = blob ?? (await loadVoiceClip(clipKey))?.blob ?? (owner.current.attempt === ticket ? await onRegen() : undefined);
      if (!audio || owner.current.attempt !== ticket) return;
      setLoading(false);
      setPlaying(true);
      await playBlob(audio, owner.current, start, true);
    } catch (e) { toast((e as Error).message || "播放失败"); }
    finally {
      if (owner.current.attempt === ticket) {
        resumeAt.current = 0;
        setLoading(false);
        setPlaying(false);
      }
    }
  };
  // 宽度 = 播放键 + 波纹 + 时长；波纹条数按剩下的空间算，不再压到「0:01」上
  const width = Math.max(150, Math.min(260, 140 + Math.round(dur) * 8));
  const bars = Math.max(6, Math.floor((width - 108) / 5));
  const shown = Array.from({ length: bars }, (_, i) => peaks[Math.floor(i * peaks.length / bars)] || 6);
  return (
    <div {...interaction} data-cssg data-who="ai" className={`g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md${picked ? " part-picked" : ""}`} style={{ width }}>
      <div className="voice-bar">
        <button type="button" aria-label={playing ? "暂停" : "播放"} onClick={() => void toggle()} className="voice-play press">
          <span className="voice-dot">{playing ? <IconStop size={12} /> : <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>}</span>
        </button>
        <button type="button" aria-label="跳转播放位置" className="voice-peaks" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); const f = (e.clientX - r.left) / r.width; if (playing) seekVoice(f * dur, owner.current); else void toggle(f * dur); setProgress(f); }}>
          {shown.map((h, i) => (
            <i key={i} className={`${i / bars < progress ? "played" : ""} ${playing && Math.abs(i / bars - progress) < 0.08 ? "voice-jump" : ""}`} style={{ height: `${h}px`, animationDelay: `${i * 0.04}s` }} />
          ))}
        </button>
        <span className="voice-dur">{dur ? fmtDur(dur * 1000) : "语音"}</span>
      </div>
      {textOpen && text && <div className="voice-text">{stripTr(text)}</div>}
      {children}
    </div>
  );
}
