"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { readRecap, type RecapStatus } from "@/lib/recap";

export function useRecap() {
  const [recap, setRecap] = useState<RecapStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loaded = recap !== null;
  const pending = recap?.pending === true;

  useEffect(() => {
    if (busy || (loaded && !pending)) return;
    const controller = new AbortController();
    let timer: number;

    async function load() {
      try {
        const next = await readRecap(controller.signal);
        if (controller.signal.aborted) return;
        setRecap(next);
        setLoadError("");
        if (next.pending) timer = window.setTimeout(load, 1500);
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoadError(error instanceof ApiError
          ? error.status === 404 ? "需要接通新版 Echo 后端" : error.message
          : "小本本暂时读不到");
        if (pending) timer = window.setTimeout(load, 5000);
      }
    }

    if (loaded) timer = window.setTimeout(load, 1500);
    else void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [attempt, busy, loaded, pending]);

  function reload() {
    setRecap(null);
    setLoadError("");
    setWriteError("");
    setAttempt((n) => n + 1);
  }

  async function update(action: () => Promise<RecapStatus>) {
    setBusy(true);
    setWriteError("");
    try {
      const next = await action();
      setRecap(next);
      setLoadError("");
      return true;
    } catch (error) {
      setWriteError(error instanceof Error ? error.message : "操作没成功，请再试一次");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { recap, busy, loadError, writeError, reload, update };
}
