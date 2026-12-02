"use client";

import { useEffect, useRef, useState } from "react";

type UndoOperation = {
  label: string;
  commit: () => void | Promise<void>;
  restore: () => void;
  onError?: (error: unknown) => void;
};
type Pending = UndoOperation & { timer: ReturnType<typeof setTimeout>; finish: () => Promise<void> };

const waiting = new Set<Pending>();

function finishOnExit(event: PageTransitionEvent) {
  if (!event.persisted) waiting.forEach((operation) => { void operation.finish(); });
}

export function useUndo() {
  const pending = useRef<Pending[]>([]);
  const active = useRef(false);
  const [visible, setVisible] = useState<Pending>();
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  function remove(operation: Pending) {
    clearTimeout(operation.timer);
    waiting.delete(operation);
    if (!waiting.size) window.removeEventListener("pagehide", finishOnExit);
    pending.current = pending.current.filter((item) => item !== operation);
    if (active.current) setVisible(pending.current.at(-1));
  }

  function enqueue(operation: UndoOperation) {
    // Keep the server record and ID available while undo is offered.
    async function finish() {
      if (!waiting.has(item)) return;
      remove(item);
      try { await operation.commit(); }
      catch (error) { operation.restore(); operation.onError?.(error); }
    }

    const timer = setTimeout(() => { void finish(); }, 5000);
    const item = { ...operation, timer, finish };
    if (!waiting.size) window.addEventListener("pagehide", finishOnExit);
    waiting.add(item);
    pending.current.push(item);
    setVisible(item);
  }

  return {
    enqueue,
    notice: visible && <div className="ios-undo" role="status">
      <span>{visible.label}</span>
      <button onClick={() => { remove(visible); visible.restore(); }}>撤销</button>
    </div>,
  };
}
