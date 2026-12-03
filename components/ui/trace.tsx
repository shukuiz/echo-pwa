"use client";

import { useId, type ReactNode } from "react";
import { IconChevron } from "@/components/Icons";
import { Spinner } from "./spinner";

export function Trace({ children }: { children: ReactNode }) {
  return <ol aria-label="任务流程" className="echo-trace">{children}</ol>;
}

export function TraceStep({ title, status, open, onToggle, children, hidden }: {
  title: string; status: "running" | "done" | "error"; open: boolean; hidden?: boolean; onToggle: () => void; children: ReactNode;
}) {
  const id = useId();
  return <li hidden={hidden} data-status={status} className="echo-trace-step">
    <button type="button" className="echo-trace-trigger" aria-controls={id} aria-expanded={open} onClick={onToggle}>
      {status === "running" ? <Spinner className="size-3.5" aria-hidden="true" /> :
        <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d={status === "done" ? "m20 6-11 11-5-5" : "m18 6-12 12M6 6l12 12"} />
        </svg>}
      <span className={`truncate ${status === "running" ? "echo-shimmer" : ""}`} title={title}>{title}</span>
      <IconChevron size={13} className={`ml-auto shrink-0 ${open ? "" : "-rotate-90"}`} />
    </button>
    <div id={id} hidden={!open} className="echo-trace-detail">{children}</div>
  </li>;
}
