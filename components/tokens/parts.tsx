"use client";
import type { Usage } from "@/lib/model";
import { useEffect, useState } from "react";
import { api, type CodexLimits } from "@/lib/api";
import { PARTS, fmtK, resetText } from "@/lib/tokens";

export function Ring({ value, color, size = 44 }: { value: number; color: string; size?: number }) {
  const r = 18, c = 2 * Math.PI * r;
  return (
    <span className="tk-ring" style={{ width: size, height: size }}>
      <svg viewBox="0 0 44 44" style={{ width: size, height: size }}>
        <circle cx="22" cy="22" r={r} fill="none" stroke="rgba(110,136,174,.15)" strokeWidth="5" />
        <circle cx="22" cy="22" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.max(0, Math.min(100, value)) / 100) * c} ${c}`} />
      </svg>
      <b>{Math.round(value)}</b>
    </span>
  );
}

/** Codex 额度：剩多少（100 - 已用），5 小时窗口蓝色、每周青色 */
export function useCodexLimits(enabled: boolean) {
  const [lim, setLim] = useState<CodexLimits | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api.codexLimits().then((r) => { if (alive) setLim(r); }).catch((e) => { if (alive) setErr((e as Error).message || "额度没读到"); });
    return () => { alive = false; };
  }, [enabled]);
  return { lim, err };
}

export function QuotaStrip({ lim, err }: { lim: CodexLimits | null; err?: string }) {
  if (err) return <p className="tk-empty" style={{ padding: "10px 0" }}>Codex 额度没读到：{err}</p>;
  if (!lim) return <div className="tk-quota"><p>正在读 Codex 额度…</p></div>;
  const left = (w: CodexLimits["primary"]) => (w ? 100 - w.usedPercent : 0);
  return (
    <div className="tk-quota">
      {lim.primary && (
        <div>
          <Ring value={left(lim.primary)} color="#6e88ae" />
          <p>Codex · {lim.primary.windowMins && lim.primary.windowMins < 1440 ? `${Math.round(lim.primary.windowMins / 60)} 小时` : "短期"}<b>剩 {Math.round(left(lim.primary))}%</b>{resetText(lim.primary.resetsAt)}</p>
        </div>
      )}
      {lim.secondary && (
        <div>
          <Ring value={left(lim.secondary)} color="#70aab2" />
          <p>本周<b>剩 {Math.round(left(lim.secondary))}%</b>{resetText(lim.secondary.resetsAt)}</p>
        </div>
      )}
      {!lim.primary && !lim.secondary && <p>这个账号没返回额度信息</p>}
    </div>
  );
}

/** 一轮的分块色条 + 小标签 */
export function UsageBar({ u, chips = true }: { u: Usage; chips?: boolean }) {
  const total = PARTS.reduce((s, p) => s + (u.parts?.[p.key] || 0), 0) || 1;
  return (
    <>
      <div className="tk-bar">
        {PARTS.map((p) => {
          const v = u.parts?.[p.key] || 0;
          return v > 0 ? <i key={p.key} style={{ width: `${(v / total) * 100}%`, background: p.color }} /> : null;
        })}
      </div>
      {chips && (
        <div className="tk-chips">
          {PARTS.map((p) => (u.parts?.[p.key] || 0) > 0 && (
            <span key={p.key}><i style={{ background: p.color }} />{p.label} {fmtK(u.parts[p.key])}</span>
          ))}
        </div>
      )}
    </>
  );
}
