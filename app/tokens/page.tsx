"use client";
// tokens 日志：今天 / 7 天 / 30 天的趋势（输入蓝、输出青）、Codex 额度、花在哪几块、每一轮；?msg= 打开某一轮的明细
import type { Usage } from "@/lib/model";
import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageShell, useSettingsReturn } from "@/components/Chrome";
import { QuotaStrip, Ring, UsageBar, useCodexLimits } from "@/components/tokens/parts";
import { api, type UsageRow } from "@/lib/api";
import { charNameOf, useStore } from "@/lib/store";
import { PARTS, avgCacheRate, cacheRate, dayKey, fmtK, fmtMs, fmtRate, totalOf, worldbookInjectionLabel } from "@/lib/tokens";
import { CallDetail, KindFilters } from "@/components/tokens/CallLog";
import { Skeleton } from "@/components/ui/skeleton";

export default function TokensPage() {
  return <Suspense><Tokens /></Suspense>;
}

function Tokens() {
  const returnTo = useSettingsReturn();
  const params = useSearchParams();
  const msg = params.get("msg");
  const { messages, settings } = useStore();
  const [range, setRange] = useState<1 | 7 | 30>(7);
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [byModel, setByModel] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const [openAt, setOpenAt] = useState<string | null>(null);
  const [kind, filter] = useState("");
  const [limit, show] = useState(60);
  const showCodex = settings.apiMode === "codex" || !!rows?.some((r) => r.via === "codex");
  const { lim, err } = useCodexLimits(showCodex);

  useEffect(() => {
    let alive = true;
    setRows(null);
    api.getUsage(range === 1 ? 1 : range).then((r) => { if (alive) setRows(r.rows); }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [range]);

  const period = useMemo(() => {
    if (!rows) return [];
    if (range !== 1) return rows;
    const today = dayKey(Date.now());
    return rows.filter((r) => dayKey(r.at) === today);
  }, [rows, range]);

  const counts: Record<string, number> = {};
  for (const row of period) {
    for (const k of [row.kind || "聊天", ...(row.tags || [])]) counts[k] = (counts[k] || 0) + 1;
  }
  const inRange = useMemo(() => kind ? period.filter(row => (row.kind || "聊天") === kind || row.tags?.includes(kind)) : period, [kind, period]);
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
  const hit = avgCacheRate(inRange);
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
    <PageShell title="tokens 日志" {...returnTo}>
      <div className="tk-seg">
        {([[1, "今天"], [7, "7 天"], [30, "30 天"]] as const).map(([v, l]) => (
          <button key={v} type="button" className={range === v ? "on" : ""} onClick={() => { setRange(v); setPick(null); filter(""); show(60); }}>{l}</button>
        ))}
      </div>
      <KindFilters counts={counts} all={period.length} kind={kind} change={k => { filter(k); show(60); }} />
      <div className="tk-card">
        <div className="flex items-start justify-between">
          <div>
            <p className="tk-sub">{range === 1 ? "今天" : `近 ${range} 天`}</p>
            <p className="tk-big">{fmtK(total)}</p>
            <p className="tk-sub">{inRange.length} 次{range === 1 ? "" : ` · 日均 ${fmtK(total / range)}`}{hit === undefined ? "" : ` · 缓存命中 ${fmtRate(hit)}`}</p>
          </div>
          <div className="tk-legend"><span><i style={{ background: "#6e88ae" }} />输入</span><span><i style={{ background: "#70aab2" }} />输出</span></div>
        </div>
        {rows === null ? <Skeleton rows={4} /> : <Trend days={days} pick={pick} setPick={setPick} />}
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
        <h3>每次调用<small>点开看明细</small></h3>
        {inRange.length === 0 && rows !== null && <p className="tk-empty">这段时间还没有记录</p>}
        {inRange.slice(0, limit).map((r) => {
          const open = openAt === r.id;
          return (
            <div key={r.id} className={`tk-row ${open ? "open" : ""}`}>
              <button type="button" className="tk-row-head" onClick={() => setOpenAt(open ? null : r.id)}>
                <span className="t">
                  <span>{r.kind} · {r.ok === false && "失败 · "}{r.title || r.preview || (r.call ? "（通话）" : "（没有正文）")}</span>
                  <small>{new Date(r.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {r.model || r.via} · ↑{fmtK(r.in)} ↓{fmtK(r.out)}{r.real ? ` · 缓存 ${fmtRate(cacheRate(r))}` : " · 估算"}</small>
                </span>
                <i className="tk-chev" />
              </button>
              {open && (
                <div className="tk-detail">
                  <UsageBar u={r} /><CallDetail row={r} />
                  <div className="tk-acts">
                    {r.msgId && <Link href={`/tokens?msg=${encodeURIComponent(r.msgId)}`}>看这一轮</Link>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {inRange.length > limit && <button className="ball-link" onClick={() => show(n => n + 60)}>查看更多</button>}
      </div>
    </PageShell>
  );
}

/** 趋势：圆角柱子，蓝色输入叠青色输出，今天（最后一根）亮着，点一根看那天 */
function Trend({ days, pick, setPick }: { days: { key: string; label: string; in: number; out: number }[]; pick: number | null; setPick: (i: number | null) => void }) {
  const n = days.length;
  const max = Math.max(1, ...days.map((d) => d.in + d.out));
  const sel = pick ?? n - 1;
  const step = n > 10 ? Math.ceil(n / 7) : 1;
  return (
    <div className="tk-bars" role="img" aria-label="tokens 趋势">
      {days.map((d, i) => {
        const on = i === sel;
        const total = d.in + d.out;
        return (
          <button key={d.key} type="button" className={`tk-col ${on ? "on" : ""}`} onClick={() => setPick(pick === i ? null : i)} aria-label={`${d.label} 日 ${fmtK(total)}`}>
            {on && total > 0 && <span className="tk-tip">{i === n - 1 ? "今天" : `${d.label} 日`} {fmtK(total)}</span>}
            <span className="tk-stack" style={{ height: `${Math.max(total ? 6 : 2, (total / max) * 100)}%` }}>
              <i className="o" style={{ flex: d.out }} />
              <i className="in" style={{ flex: d.in || (total ? 0 : 1) }} />
            </span>
            <small>{i % step === 0 || i === n - 1 ? d.label : ""}</small>
          </button>
        );
      })}
    </div>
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
            <p className="tk-sub">tokens{u.firstMs ? ` · 首字 ${fmtMs(u.firstMs)}` : ""}{u.estimateReason === "input_underreported" ? " · 接口没报准，按估算" : u.real ? "" : " · 估算"}</p>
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
        <p className="tk-sub mt-1">↑ {fmtK(u.in)} 输入　↓ {fmtK(u.out)} 输出{u.real ? `　缓存命中 ${fmtK(u.cached || 0)}（${fmtRate(cacheRate(u))}）` : ""}</p>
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
                  {p.key === "worldbook" && u.worldbooks && (
                    <ul className="mt-2 space-y-1">
                      {u.worldbooks.map((book) => (
                        <li key={book.id} className="flex flex-wrap justify-between gap-x-2 text-[13px]">
                          <span>{book.title}</span><small className="tk-sub">{worldbookInjectionLabel(book)}</small>
                        </li>
                      ))}
                      {!u.worldbooks.length && <li className="tk-sub">这一轮没有勾选世界书</li>}
                    </ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </PageShell>
  );
}
