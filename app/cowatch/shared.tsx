"use client";

import { useEffect, useState } from "react";
import { jsonFetch } from "@/lib/api";
import { NativeEmpty } from "@/components/NativePage";
import "./cowatch.css";

export const cowatchAPI = "/api/cowatch";

export type CowatchSettings = {
  level: "mute" | "quiet" | "sometimes" | "chatty";
  microphone: boolean;
  readJapanese: boolean;
  rememberPlot: boolean;
};

export type CowatchRecord = {
  id: string;
  startedAt: number;
  durationMs: number;
  videos: string[];
  echoCount: number;
};

export type CowatchDetail = {
  id: string;
  startedAt: number;
  endedAt: number | null;
  durationMs: number;
  videos: { id: string; label: string; startedAt: number }[];
  messages: { id: string; role: "user" | "echo"; at: number; ja: string; zh: string; voice: string | null; videoId: string | null }[];
  memories: { key: string; title: string; label?: string; content: string; aiTake?: string; pending?: boolean }[];
  interludes?: { key: string; text: string }[];
  ordinary?: string;
};

const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });
const time = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const dateLabel = (at: number) => date.format(at);
export const timeLabel = (at: number) => time.format(at);
const minutes = (duration: number) => Math.max(0, Math.floor(duration / 60_000));
export const activeLabel = (startedAt: number, now: number) => `正在一起看 · 已 ${minutes(now - startedAt)} 分钟`;
export const durationLabel = (duration: number) => {
  const count = minutes(duration);
  return count >= 60 ? `${Math.floor(count / 60)} 小时 ${count % 60} 分钟` : count ? `${count} 分钟` : "不到 1 分钟";
};

export function useCowatchRead<T>(url: string, interval = 0) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>();
  const [revision, reload] = useState(0);
  useEffect(() => {
    let pending: AbortController | undefined;
    const load = (initial: boolean) => {
      if (initial) setResult(undefined);
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const signal = request.signal;
      jsonFetch<T>(url, { signal, cache: "no-store", redirect: "error" }).then(data => {
        if (!signal.aborted) setResult({ url, data });
      }, (error: unknown) => {
        if (!signal.aborted) setResult({ url, error: error instanceof Error ? error.message : "暂时读不到共看记录" });
      }).finally(() => {
        if (pending === request) pending = undefined;
      });
    };
    load(true);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) load(true); };
    const resume = () => { if (!document.hidden) load(true); };
    const timer = interval ? window.setInterval(() => {
      if (!document.hidden && (!pending || pending.signal.aborted)) load(false);
    }, interval) : undefined;
    // 每次完成后才允许下一次轮询，恢复页面时仍会重新读取。
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", resume);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [url, interval, revision]);
  const current = result?.url === url ? result : undefined;
  return { ...current, retry: () => { setResult(undefined); reload(value => value + 1); } };
}

export function CowatchLoading({ error, retry }: { error?: string; retry: () => void }) {
  return error ? <NativeEmpty icon="cowatch" title="读取失败">
    {error} <button className="cowatch-retry" onClick={retry}>重试</button>
  </NativeEmpty> : <div className="cowatch-skeleton" role="status" aria-label="正在读取共看记录">
    <span /><span /><span />
  </div>;
}
