"use client";

import { useEffect, useRef, useState } from "react";

type UndoOperation = {
  label: string;
  commit: () => void | Promise<void>;
  restore: () => void;
  onError?: (error: unknown) => void;
};
type Pending = UndoOperation & { timer: ReturnType<typeof setTimeout> };

export function useUndo() {
  const pending = useRef<Pending[]>([]);
  const active = useRef(false);
  const [visible, setVisible] = useState<Pending>();
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  function remove(operation: Pending) {
    clearTimeout(operation.timer);
    pending.current = pending.current.filter((item) => item !== operation);
    if (active.current) setVisible(pending.current.at(-1));
  }

  function enqueue(operation: UndoOperation) {
    // Leave the existing resource untouched until the undo window closes, retaining its ID and metadata.
    const timer = setTimeout(async () => {
      remove(item);
      try { await operation.commit(); }
      catch (error) { operation.restore(); operation.onError?.(error); }
    }, 5000);
    const item = { ...operation, timer };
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
