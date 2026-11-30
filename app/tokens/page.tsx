"use client";
// tokens 日志：今天 / 7 天 / 30 天的趋势（输入蓝、输出青）、Codex 额度、花在哪几块、每一轮；?msg= 打开某一轮的明细
import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageShell } from "@/components/Chrome";
import { QuotaStrip, Ring, UsageBar, useCodexLimits } from "@/components/tokens/parts";
import { api, type Usage, type UsageRow } from "@/lib/api";
import { charNameOf, useStore } from "@/lib/store";
import { PARTS, dayKey, fmtK, fmtMs, totalOf } from "@/lib/tokens";

export default function TokensPage() {
  return <Suspense><Tokens /></Suspense>;
}

function Tokens() {
  const params = useSearchParams();
  const msg = params.get("msg");
  const { messages, settings } = useStore();
  const [range, setRange] = useState<1 | 7 | 30>(7);
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [byModel, setByModel] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const [openAt, setOpenAt] = useState<number | null>(null);
  const showCodex = settings.apiMode === "codex" || !!rows?.some((r) => r.via === "codex");
  const { lim, err } = useCodexLimits(showCodex);

  useEffect(() => {
    let alive = true;
    setRows(null);
    api.getUsage(range === 1 ? 1 : range).then((r) => { if (alive) setRows(r.rows); }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [range]);

  const inRange = useMemo(() => {
    if (!rows) return [];
    if (range !== 1) return rows;
    const today = dayKey(Date.now());
    return rows.filter((r) => dayKey(r.at) === today);
  }, [rows, range]);

  const days = useMemo(() => {
    const n = range === 1 ? 1 : range;
    const out: { key: string; label: string; in: number; out: number }[] = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      out.push({ key: dayKey(d.getTime()), label: String(d.getDate()), in: 0, out: 0 });
    }
    for (const r of inRange) {
      const b = out.find((x) => x.key === dayKey(r.at));
      if (b) { b.in += r.in || 0; b.out += r.out || 0; }
    }
    return out;
  }, [inRange, range]);

  const total = inRange.reduce((s, r) => s + totalOf(r), 0);
  const parts = PARTS.map((p) => ({ ...p, v: inRange.reduce((s, r) => s + (r.parts?.[p.key] || 0), 0) }));
  const partMax = Math.max(1, ...parts.map((p) => p.v));
  const models = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of inRange) { const k = r.model || (r.via === "codex" ? "Codex" : "未知模型"); m.set(k, (m.get(k) || 0) + totalOf(r)); }
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [inRange]);

  if (msg) {
    const m = messages.find((x) => x.id === msg);
    const u: Usage | undefined = m?.usage || rows?.find((r) => r.msgId === msg);
    return <TurnDetail u={u} text={m?.text || rows?.find((r) => r.msgId === msg)?.preview || ""} at={m?.at} who={charNameOf(settings)} />;
  }

  return (
    <PageShell title="tokens 日志" right={
      <div className="tk-seg">
        {([[1, "今天"], [7, "7 天"], [30, "30 天"]] as const).map(([v, l]) => (
          <button key={v} type="button" className={range === v ? "on" : ""} onClick={() => { setRange(v); setPick(null); }}>{l}</button>
        ))}
      </div>
    }>
      <div className="tk-card">
        <div className="flex items-start justify-between">
          <div>
            <p className="tk-sub">{range === 1 ? "今天" : `近 ${range} 天`}</p>
            <p className="tk-big">{fmtK(total)}</p>
            <p className="tk-sub">{inRange.length} 轮{range === 1 ? "" : ` · 日均 ${fmtK(total / range)}`}</p>
          </div>
          <div className="tk-legend"><span><i style={{ background: "#6e88ae" }} />输入</span><span><i style={{ background: "#70aab2" }} />输出</span></div>
        </div>
        {rows === null ? <p className="tk-empty">正在读…</p> : <Trend days={days} pick={pick} setPick={setPick} />}
      </div>

      {showCodex && (
        <div className="tk-card">
          <h3>Codex 额度<small>{lim?.plan ? lim.plan.charAt(0).toUpperCase() + lim.plan.slice(1) : ""}</small></h3>
          <QuotaStrip lim={lim} err={err} />
        </div>
      )}

      <div className="tk-card">
        <h3>花在哪<button type="button" className="text-[12px] font-normal text-[color:var(--tk-blue)]" onClick={() => setByModel((v) => !v)}>{byModel ? "按部分 ›" : "按模型 ›"}</button></h3>
        {!byModel ? (
          <div className="tk-break">
            {parts.map((p) => (
              <div key={p.key}>
                <div className="r"><span>{p.label}</span><span>{fmtK(p.v)} · {total ? Math.round((p.v / Math.max(1, parts.reduce((s, x) => s + x.v, 0))) * 100) : 0}%</span></div>
                <div className="tk-track"><i style={{ width: `${(p.v / partMax) * 100}%`, background: p.color }} /></div>
              </div>
            ))}
          </div>
        ) : (
          <div className="tk-break">
            {models.length === 0 && <p className="tk-empty">还没有记录</p>}
            {models.map(([name, v], i) => (
              <div key={name}>
                <div className="r"><span>{name}</span><span>{fmtK(v)}</span></div>
                <div className="tk-track"><i style={{ width: `${(v / (models[0]?.[1] || 1)) * 100}%`, background: i % 2 ? "#70aab2" : "#6e88ae" }} /></div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="tk-card">
        <h3>每一轮<small>点开看明细</small></h3>
        {inRange.length === 0 && rows !== null && <p className="tk-empty">这段时间还没有记录</p>}
        {inRange.slice(0, 80).map((r) => {
          const open = openAt === r.at;
          return (
            <div key={r.at} className={`tk-row ${open ? "open" : ""}`}>
              <button type="button" className="tk-row-head" onClick={() => setOpenAt(open ? null : r.at)}>
                <span className="t">
                  <span>{r.preview || (r.call ? "（通话）" : "（没有正文）")}</span>
                  <small>{new Date(r.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {r.model || r.via} · ↑{fmtK(r.in)} ↓{fmtK(r.out)}{r.real ? "" : " · 估算"}</small>
                </span>
                <i className="tk-chev" />
              </button>
              {open && (
                <div className="tk-detail">
                  <UsageBar u={r} />
                  <div className="tk-acts">
                    {r.msgId && <Link href={`/tokens?msg=${encodeURIComponent(r.msgId)}`}>看这一轮</Link>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </PageShell>
  );
}

/** 趋势图：输入蓝色面积 + 输出青色面积，点一下看那天 */
function Trend({ days, pick, setPick }: { days: { key: string; label: string; in: number; out: number }[]; pick: number | null; setPick: (i: number | null) => void }) {
  const W = 320, H = 120, padX = 8, top = 22, bottom = 100;
  const maxIn = Math.max(1, ...days.map((d) => d.in));
  const maxOut = Math.max(1, ...days.map((d) => d.out));
  const n = days.length;
  const x = (i: number) => (n === 1 ? W / 2 : padX + (i * (W - padX * 2)) / (n - 1));
  const y = (v: number, max: number) => bottom - (v / max) * (bottom - top);
  const line = (key: "in" | "out", max: number) => days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[key], max).toFixed(1)}`).join(" ");
  const area = (key: "in" | "out", max: number) => `${line(key, max)} L${x(n - 1)},${bottom} L${x(0)},${bottom} Z`;
  const step = n > 10 ? Math.ceil(n / 7) : 1;
  return (
    <svg viewBox={`0 0 ${W} ${H + 14}`} className="mt-3 w-full" role="img" aria-label="tokens 趋势">
      {[0, 1, 2, 3].map((g) => <line key={g} x1={padX} x2={W - padX} y1={top + (g * (bottom - top)) / 3} y2={top + (g * (bottom - top)) / 3} stroke="rgba(110,136,174,.12)" />)}
      {n > 1 && <>
        <path d={area("in", maxIn)} fill="rgba(110,136,174,.18)" />
        <path d={line("in", maxIn)} fill="none" stroke="#6e88ae" strokeWidth="2" strokeLinejoin="round" />
        <path d={area("out", maxOut * 2)} fill="rgba(112,170,178,.16)" />
        <path d={line("out", maxOut * 2)} fill="none" stroke="#70aab2" strokeWidth="1.6" strokeLinejoin="round" />
      </>}
      {n === 1 && <rect x={W / 2 - 18} y={y(days[0].in, maxIn)} width="36" height={bottom - y(days[0].in, maxIn)} rx="8" fill="#6e88ae" />}
      {days.map((d, i) => (
        <g key={d.key}>
          <rect x={x(i) - (W / n) / 2} y={0} width={W / n} height={bottom + 4} fill="transparent" onClick={() => setPick(pick === i ? null : i)} />
          {(i % step === 0 || i === n - 1) && <text x={x(i)} y={H + 8} textAnchor="middle" fontSize="9" fill="#9aa0aa">{d.label}</text>}
        </g>
      ))}
      {pick !== null && days[pick] && (
        <g pointerEvents="none">
          <circle cx={x(pick)} cy={y(days[pick].in, maxIn)} r="4" fill="#fff" stroke="#6e88ae" strokeWidth="2" />
          <rect x={Math.min(W - 92, Math.max(0, x(pick) - 46))} y={Math.max(0, y(days[pick].in, maxIn) - 26)} width="92" height="18" rx="6" fill="#3c4658" />
          <text x={Math.min(W - 46, Math.max(46, x(pick)))} y={Math.max(12, y(days[pick].in, maxIn) - 13)} textAnchor="middle" fontSize="10" fill="#fff">{days[pick].label} 日 ↑{fmtK(days[pick].in)} ↓{fmtK(days[pick].out)}</text>
        </g>
      )}
    </svg>
  );
}

function TurnDetail({ u, text, at, who }: { u?: Usage; text: string; at?: number; who: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!u) return <PageShell title="这一轮"><p className="tk-card tk-empty">这条没有 tokens 记录（更新前发的消息没有）</p></PageShell>;
  const sum = PARTS.reduce((s, p) => s + (u.parts?.[p.key] || 0), 0) || 1;
  let acc = 0;
  return (
    <PageShell title="这一轮" sub={at ? new Date(at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : undefined}>
      <div className="tk-card">
        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="tk-sub">{u.model || u.via || ""}</p>
            <p className="tk-big">{fmtK(totalOf(u))}</p>
            <p className="tk-sub">tokens{u.firstMs ? ` · 首字 ${fmtMs(u.firstMs)}` : ""}{u.real ? "" : " · 估算"}</p>
          </div>
          <svg viewBox="0 0 44 44" className="h-[92px] w-[92px] -rotate-90">
            {PARTS.map((p) => {
              const v = (u.parts?.[p.key] || 0) / sum; const c = 2 * Math.PI * 17;
              const el = <circle key={p.key} cx="22" cy="22" r="17" fill="none" stroke={p.color} strokeWidth="6" strokeDasharray={`${Math.max(0, v * c - 0.6)} ${c}`} strokeDashoffset={-acc * c} />;
              acc += v; return el;
            })}
          </svg>
        </div>
        <p className="mt-3 text-[14px]">{text.slice(0, 80) || `（${who} 的回复）`}</p>
        <p className="tk-sub mt-1">↑ {fmtK(u.in)} 输入　↓ {fmtK(u.out)} 输出{u.cached ? `　缓存命中 ${fmtK(u.cached)}` : ""}</p>
      </div>
      <div className="tk-card">
        <h3>点开每一块看是什么</h3>
        {PARTS.map((p) => {
          const v = u.parts?.[p.key] || 0;
          const isOpen = open === p.key;
          return (
            <div key={p.key} className={`tk-row ${isOpen ? "open" : ""}`}>
              <button type="button" className="tk-row-head" onClick={() => setOpen(isOpen ? null : p.key)}>
                <span style={{ width: 4, alignSelf: "stretch", borderRadius: 2, background: p.color }} />
                <span className="t"><span className="font-semibold">{p.label}</span><small>{p.hint}</small></span>
                <b className="text-[14px] tabular-nums">{fmtK(v)}</b>
              </button>
              {isOpen && (
                <div className="tk-detail">
                  <div className="flex items-center gap-3">
                    <Ring value={(v / sum) * 100} color={p.color} size={40} />
                    <p className="tk-sub">占这一轮的 {Math.round((v / sum) * 100)}%。{p.key === "memory" ? "用 Serein 网关时，它自己召回的记忆卡在网关那边，不算在这里。" : p.key === "history" && u.via === "codex" ? "Codex 自己保管整段对话，这里是它这一轮读进去的上下文。" : ""}</p>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </PageShell>
  );
}
