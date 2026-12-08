"use client";

import { useEffect, useRef, useState } from "react";
import { Trace, TraceStep } from "@/components/ui/trace";
import { CodeBlock } from "@/components/ui/code-block";
import { ThoughtText } from "./ThoughtText";
import { stepTitle, uniqueStepLinks, type ChatStep } from "@/lib/chat-steps";

function Details({ step, reasoning, open, translate, live }: {
  step: ChatStep; reasoning?: string; open: boolean; translate: boolean; live: boolean;
}) {
  const detail = step.detail;
  const links = uniqueStepLinks(detail?.items ?? []);
  if (step.kind === "thinking") return <>
    {detail?.error && <p role="alert">{detail.error}</p>}
    <ThoughtText text={detail?.text || reasoning || ""} open={open} live={live} translate={translate} />
  </>;
  if (detail?.error) return <CodeBlock code={detail.error} />;
  if (step.kind === "sources" || step.kind === "search" && links.length) return <ul className="space-y-2">
    {links.map(item => <li key={item.url}>
      <a href={item.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{item.title}</a>
      {step.kind === "search" && item.content && <p>{item.content}</p>}
    </li>)}
  </ul>;
  if (detail?.items?.length) return <ul className="space-y-2">
    {detail.items.map((item, index) => <li key={index} className="echo-trace-card">
      {item.title && <b>{item.title}</b>}
      {item.content && <p className="whitespace-pre-wrap">{item.content}</p>}
    </li>)}
  </ul>;
  if (detail?.text) return <CodeBlock code={detail.text} />;
  return <p>{step.title_args?.query || step.title_args?.name || stepTitle(step)}</p>;
}

export function ChatTrace({ steps, reasoning, streaming, translate = true }: {
  steps: ChatStep[]; reasoning?: string; streaming: boolean; translate?: boolean;
}) {
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [replay, setReplay] = useState<{ index: number; running: boolean }>();
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const visible = steps.filter(step => !(step.kind === "write_letter" && step.status === "error" && step.detail?.error === "邮局没有新增待寄信件"));
  const ordered = [...visible.filter(step => step.kind !== "sources"), ...visible.filter(step => step.kind === "sources")];
  const complete = !streaming && steps.every(step => step.status !== "running");
  const anyOpen = ordered.some(step => choices[step.id]);

  function play() {
    if (timers.current.length || !complete) return;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const interval = (ms: number, min: number, max: number) => reduced ? min : Math.max(min, Math.min(max, ms));
    let offset = 0;
    ordered.forEach((step, index) => {
      const duration = interval(step.durationMs ?? 0, 180, 950);
      timers.current.push(setTimeout(() => setReplay({ index, running: true }), offset));
      offset += duration;
      timers.current.push(setTimeout(() => setReplay({ index, running: false }), offset));
      if (ordered[index + 1]) offset += interval(ordered[index + 1].startedAt - (step.endedAt ?? step.startedAt), 80, 380);
    });
    timers.current.push(setTimeout(() => { setReplay(undefined); timers.current = []; }, offset + 180));
  }

  if (!ordered.length) return null;
  return <div className="echo-chat-trace" data-onwp>
    {complete && (anyOpen || replay) && <button type="button" onClick={play} disabled={!!replay} className="echo-trace-replay">
      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3 12a9 9 0 1 1 9 9 9 9 0 0 1-6.7-3M3 12V4m0 8h8" />
      </svg>
      {replay ? "重播中…" : "重播"}
    </button>}
    <Trace>
      {ordered.map((step, index) => {
        if (step.kind === "write_letter" && step.status === "error")
          return <li key={step.id} hidden={!!replay && index > replay.index} className="text-mute"><small role="status">{stepTitle(step)}</small></li>;
        const playing = !!replay?.running && replay.index === index;
        const display = playing ? { ...step, status: "running" as const } : step;
        const open = choices[step.id] ?? display.status === "running";
        return <TraceStep key={step.id} hidden={!!replay && index > replay.index} status={display.status} title={stepTitle(display)} open={open}
          onToggle={() => setChoices(old => ({ ...old, [step.id]: !open }))}>
          <Details step={step} open={open && !replay} translate={translate} live={step.status === "running"} reasoning={step.status === "running" ? reasoning : undefined} />
        </TraceStep>;
      })}
    </Trace>
  </div>;
}
