"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";
import { NativeEmpty, NativePage } from "@/components/NativePage";
import type { AiStudioPair, QuotaStatus } from "@/lib/quota-types";
import "./quota.css";

type QuotaResult = { resetAt: number; remainingMs: number } | { available: false } | { checkedAt: number };

export function QuotaScreen<T extends QuotaResult>({ title, back, controls, read, subtitle, children }: {
  title: string;
  back?: string;
  controls?: ReactNode;
  read: (signal: AbortSignal, fresh: boolean) => Promise<T>;
  subtitle?: (data: T, now: number) => ReactNode;
  children: (data: T, now: number) => ReactNode;
}) {
  const [result, setResult] = useState<{ read: typeof read; data?: T; error?: string }>();
  const [now, setNow] = useState(0);
  const current = useRef<AbortController>();
  const activeResult = result?.read === read ? result : undefined;
  const data = activeResult?.data;
  const error = activeResult?.error;
  const load = useCallback((fresh: boolean) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setResult(undefined);
    read(controller.signal, fresh).then((data) => {
      if (controller.signal.aborted) return;
      setNow(Date.now());
      setResult({ read, data });
    }, (error: unknown) => {
      if (!controller.signal.aborted) {
        setResult({ read, error: (error instanceof Error && error.message) || "暂时读不到额度" });
      }
    });
  }, [read]);

  useEffect(() => {
    load(true);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) load(true); };
    window.addEventListener("pageshow", restore);
    return () => {
      current.current?.abort();
      window.removeEventListener("pageshow", restore);
    };
  }, [load]);

  useEffect(() => {
    if (!data) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const rollover = "remainingMs" in data ? window.setTimeout(() => load(true), data.remainingMs + 1000) : undefined;
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(rollover);
    };
  }, [data, load]);

  const loading = !data && !error;
  return <NativePage title={title} className="quota-page" back={back} backLabel={back ? "额度" : "桌面"}
    sub={data && subtitle?.(data, now)}
    right={<button type="button" className="ios-icon-button" aria-label="刷新额度" disabled={loading} onClick={() => load(false)}>
      <GIcon n="retry" s={22} />
    </button>}>
    {controls}
    {loading ? <p className="quota-loading" role="status"><GIcon n="retry" s={17} />正在读取额度…</p>
      : data ? children(data, now)
        : <NativeEmpty icon="quota" title="读取失败">{error}</NativeEmpty>}
  </NativePage>;
}

const number = new Intl.NumberFormat("zh-CN");
const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
const percentFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const formatCount = (value: number) => number.format(value);
export const formatCompact = (value: number) => compact.format(value);
export const formatPercent = (value: number) => `${percentFormat.format(value)}%`;
export const formatTime = (at: number) => timestamp.format(at);

export function remainingTime(at: number, now: number) {
  const minutes = Math.max(0, Math.ceil((at - now) / 60_000));
  const days = Math.floor(minutes / 1440);
  return `${days ? `${days} 天 ` : ""}${Math.floor(minutes / 60) % 24}:${String(minutes % 60).padStart(2, "0")}`;
}

export function QuotaMetrics({ items }: { items: { label: string; value: number | string }[] }) {
  return <dl className="quota-metrics">
    {items.map(({ label, value }) => <div className="ios-card" key={label}>
      <dt>{label}</dt>
      <dd title={typeof value === "number" ? formatCount(value) : undefined}>{typeof value === "number" ? compact.format(value) : value}</dd>
    </div>)}
  </dl>;
}

export const statusLabels: Record<QuotaStatus, string> = {
  available: "可用", cooldown: "冷却", exhausted: "用完", unavailable: "不可用",
};

export function StatusDot({ status }: { status: QuotaStatus }) {
  return <span className="quota-dot" data-status={status} aria-hidden="true" />;
}

export function QuotaProgress({ percent, label, exhausted = false }: {
  percent: number; label: string; exhausted?: boolean;
}) {
  const width = Math.min(100, Math.max(0, percent));
  const tone = exhausted || width === 100 ? "red" : width >= 80 ? "orange" : undefined;
  return <span className="quota-progress" role="progressbar" aria-label={label} aria-valuenow={width} data-tone={tone}>
    <span style={{ width: `${width}%` }} />
  </span>;
}

export function QuotaPairRow({ pair, name, now, chevron }: {
  pair: AiStudioPair; name: string; now: number; chevron?: ReactNode;
}) {
  const { requests, successes, observedLimit } = pair;
  const status = pair.status === "cooldown" && now >= pair.cooldownUntil ? "exhausted" : pair.status;
  let subtitle = statusLabels[status];
  if (status === "cooldown" && pair.status === "cooldown") {
    const wait = Math.ceil((pair.retryAt - now) / 60_000);
    subtitle += wait > 0 ? ` · 约 ${wait} 分钟后可重试` : " · 预计可重试";
  }
  const requestsLabel = observedLimit === null ? `${formatCount(requests)} 次`
    : `${formatCount(successes)} / ${formatCount(observedLimit)}`;
  return <>
    <StatusDot status={status} />
    <span className="ios-row-text">
      <span className="quota-row-line"><span>{name}</span><strong>{requestsLabel}</strong></span>
      <small>{subtitle}{observedLimit === null ? " · 实测上限还没碰到过" : requests !== successes && ` · 请求 ${formatCount(requests)} 次`}</small>
      {observedLimit !== null && <QuotaProgress label={`${name}实测额度`}
        percent={observedLimit > 0 ? (successes / observedLimit) * 100 : (status === "exhausted" || successes > 0 ? 100 : 0)}
        exhausted={status === "exhausted"} />}
    </span>
    {chevron}
  </>;
}

export function MissingAiStudio({ reason }: { reason: string }) {
  return <NativeEmpty icon="quota" title="没找到 AIStudio2API">{reason}</NativeEmpty>;
}
