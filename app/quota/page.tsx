"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { NativeChevron, NativeEmpty, NativeSegments } from "@/components/NativePage";
import { api } from "@/lib/api";
import type { AiStudioPair, AiStudioQuota, CodexQuota, CodexQuotaWindow } from "@/lib/quota-types";
import {
  formatCount, formatPercent, formatTime, MissingAiStudio, QuotaMetrics, QuotaPairRow, QuotaProgress, QuotaScreen, remainingTime, StatusDot, statusLabels,
} from "./QuotaScreen";

type Source = "aistudio" | "codex";

function AiStudioContent({ data, now }: { data: AiStudioQuota; now: number }) {
  if (!data.available) return <MissingAiStudio reason={data.reason} />;
  const pairsByAccount = new Map<string, { model: string; pair: AiStudioPair }[]>(
    data.accounts.map(({ account }) => [account, []]),
  );
  for (const { model, accounts } of data.models) {
    for (const pair of accounts) pairsByAccount.get(pair.account)?.push({ model, pair });
  }
  return <>
    <QuotaMetrics items={[
      { label: "今天请求", value: data.requests },
      { label: "今天 tokens", value: data.tokens },
      { label: "可用账号", value: `${data.availableAccountCount}/${data.accountCount}` },
    ]} />
    <h2 className="ios-group-title">账号</h2>
    {data.accounts.length ? <div className="ios-group">
      {data.accounts.map(({ account, requests, tokens, modelsUsed, lastRequestAt, tier, availableModelCount }) => {
        const info = [
          `${formatCount(tokens)} tokens`,
          availableModelCount === undefined ? `用过 ${modelsUsed} 个模型` : `用过 ${modelsUsed} 个模型 · ${availableModelCount} 个可用`,
          tier === undefined ? null : `等级 ${tier}`,
        ].filter(Boolean).join(" · ");
        return <div className="ios-row" key={account}>
          <span className="ios-row-text">
            <span className="quota-row-line"><span>{account}</span><strong>{formatCount(requests)} 次</strong></span>
            <small>{info}</small>
            <small>最近请求 {formatTime(lastRequestAt)}</small>
          </span>
        </div>;
      })}
    </div> : <p className="ios-card ios-caption">还没有账号的请求记录</p>}

    <h2 className="ios-group-title">今天用过的模型</h2>
    {data.models.length && data.accounts.length ? <>
      {data.accounts.map(({ account }) => <section className="quota-model-group" key={account}>
        <h3 className="quota-model-account">{account}</h3>
        <div className="ios-group">
          {pairsByAccount.get(account)?.map(({ model, pair }) => <Link className="ios-row" key={model} href={`/quota/model?name=${encodeURIComponent(model)}`}>
            <QuotaPairRow pair={pair} name={model} now={now} chevron={<NativeChevron />} />
          </Link>)}
        </div>
      </section>)}
      <ul className="quota-legend ios-caption" aria-label="状态图例">
        {Object.entries(statusLabels).map(([status, label]) => <li key={status}><StatusDot status={status as keyof typeof statusLabels} />{label}</li>)}
      </ul>
    </> : <p className="ios-card ios-caption">{data.models.length ? "模型请求没有关联账号" : "今天还没有模型请求"}</p>}
    {data.unusedModelCount > 0 && <p className="quota-note ios-caption">其余 {data.unusedModelCount} 个模型今天没用过</p>}
  </>;
}

function CodexWindow({ window, now }: { window: CodexQuotaWindow; now: number }) {
  return <div className="ios-row">
    <div className="ios-row-text">
      <span className="quota-row-line"><span>{window.name}</span><strong>{formatPercent(window.usedPercent)}</strong></span>
      <small>{window.resetsAt === null ? "重置时间未知" : `${remainingTime(window.resetsAt * 1000, now)} 重置`}</small>
      <QuotaProgress label={`${window.name}已用额度`} percent={window.usedPercent} />
    </div>
  </div>;
}

function planLabel(plan: string | null) {
  if (!plan) return "";
  if (plan.toLowerCase() === "edu") return "Edu";
  return plan[0].toUpperCase() + plan.slice(1);
}

function reachedLimitLabel(type: string | null) {
  if (!type || /^(none|not_?reached)$/i.test(type)) return null;
  const lower = type.toLowerCase();
  if (lower.includes("weekly")) return "已触发本周额度上限";
  if (lower.includes("daily")) return "已触发每日额度上限";
  if (lower.includes("hour") || lower.includes("primary")) return "已触发短期额度上限";
  if (lower.includes("secondary")) return "已触发周期额度上限";
  return "已触发额度上限";
}

function CodexContent({ data, now }: { data: CodexQuota; now: number }) {
  if (!data.accounts.length) return <NativeEmpty icon="quota" title="没找到 Codex 账号">请在 Echo 后端配置 Codex 账号目录。</NativeEmpty>;
  return <>
    {data.accounts.map((account, index) => {
      const plan = account.available ? planLabel(account.planType) : "";
      const windows = account.available ? Object.entries(account.rateLimits).filter((entry): entry is [string, CodexQuotaWindow] => entry[1] !== null) : [];
      const limitHint = account.available ? reachedLimitLabel(account.rateLimitReachedType) : null;
      return <section key={`${index}-${account.label}`}>
        <h2 className="ios-group-title">{account.label}{plan && ` · ${plan}`}</h2>
        <div className="ios-group">
          {!account.available ? <div className="ios-row">
            <StatusDot status="unavailable" />
            <span className="ios-row-text">读取失败<small>{account.reason}</small></span>
          </div> : windows.length ? windows.map(([key, window]) => <CodexWindow key={key} window={window} now={now} />)
            : <div className="ios-row"><span className="ios-row-text">暂无额度窗口</span></div>}
        </div>
        {limitHint && <p className="quota-note ios-caption quota-limit-hint"><StatusDot status="exhausted" />{limitHint}</p>}
      </section>;
    })}
    <p className="quota-note ios-caption">上次检查 {formatTime(data.checkedAt)} · 百分比表示已用额度，倒计时以 Codex 返回的重置时间为准。</p>
  </>;
}

export default function QuotaPage() {
  const [source, setSource] = useState<Source>("aistudio");
  const read = useCallback((signal: AbortSignal, fresh: boolean) => source === "aistudio"
    ? api.quotaAiStudio(signal) : api.quotaCodex(signal, fresh), [source]);
  const controls = <NativeSegments<Source> label="额度来源" value={source} onChange={setSource}
    options={[{ value: "aistudio", label: "AI Studio" }, { value: "codex", label: "Codex" }]} />;
  return <QuotaScreen<AiStudioQuota | CodexQuota> title="额度" controls={controls} read={read}
    subtitle={(data, now) => "resetAt" in data && `距今日额度重置 ${remainingTime(data.resetAt, now)}`}>
    {(data, now) => "checkedAt" in data ? <CodexContent data={data} now={now} /> : <AiStudioContent data={data} now={now} />}
  </QuotaScreen>;
}
