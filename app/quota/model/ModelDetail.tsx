"use client";

import { useCallback } from "react";
import { NativeEmpty, NativePage } from "@/components/NativePage";
import { api } from "@/lib/api";
import type { AiStudioModel } from "@/lib/quota-types";
import {
  formatCompact, formatCount, formatTime, MissingAiStudio, QuotaMetrics, QuotaPairRow, QuotaScreen, remainingTime,
} from "../QuotaScreen";

function HistoryChart({ days }: { days: Extract<AiStudioModel, { available: true }>["days"] }) {
  const peak = Math.max(1, ...days.map(({ requests }) => requests));
  return <div className="ios-card">
    <ol className="quota-chart" aria-label="最近 7 个额度日的请求次数">
      {days.map(({ date, requests, hitLimit }) => {
        const shortDate = date.slice(5).replace("-", "/");
        return <li key={date} data-limited={hitLimit} aria-label={`${shortDate}，${requests} 次请求${hitLimit ? "，碰到上限" : ""}`}>
          <span className="quota-chart-count" title={formatCount(requests)}>{formatCompact(requests)}</span>
          <span className="quota-chart-bar" aria-hidden="true" style={{ height: `${requests / peak * 100}%` }} />
          <span className="quota-chart-date">{shortDate}</span>
        </li>;
      })}
    </ol>
    <p className="ios-caption quota-chart-note"><span aria-hidden="true" />红色表示当天碰到上限</p>
  </div>;
}

function ModelContent({ data, now }: { data: AiStudioModel; now: number }) {
  if (!data.available) return <MissingAiStudio reason={data.reason} />;
  return <>
    <QuotaMetrics items={[
      { label: "今天请求", value: data.requests },
      { label: "今天 tokens", value: data.tokens },
      { label: "成功率", value: data.successRate === null ? "—" : `${(data.successRate * 100).toFixed(1).replace(/\.0$/, "")}%` },
    ]} />
    <p className="quota-note ios-caption">{data.firstLimitedAt === null ? "今天还没碰到上限" : `今天首次被限 · ${formatTime(data.firstLimitedAt)}`}</p>
    <h2 className="ios-group-title">各账号用量</h2>
    <div className="ios-group">
      {data.accounts.map((pair) => <div key={pair.account} className="ios-row">
        <QuotaPairRow pair={pair} name={pair.account} now={now} />
      </div>)}
    </div>
    <h2 className="ios-group-title">最近 7 个额度日</h2>
    <HistoryChart days={data.days} />
  </>;
}

export function ModelDetail({ model }: { model: string }) {
  const read = useCallback((signal: AbortSignal) => api.quotaAiStudioModel(model, signal), [model]);
  if (!model) {
    return <NativePage title="模型详情" className="quota-page" back="/quota" backLabel="额度">
      <NativeEmpty icon="quota" title="未指定模型">请从额度页选择一个模型查看详情。</NativeEmpty>
    </NativePage>;
  }
  return <QuotaScreen key={model} title={model} back="/quota" read={read}
    subtitle={(data, now) => data.available && `距今日额度重置 ${remainingTime(data.resetAt, now)}`}>
    {(data, now) => <ModelContent data={data} now={now} />}
  </QuotaScreen>;
}
