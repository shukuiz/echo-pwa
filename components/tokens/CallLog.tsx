"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { jsonFetch, type UsageRow } from "@/lib/api";
import { useStore } from "@/lib/store";
import { cacheRate, fmtK, fmtMs, fmtRate } from "@/lib/tokens";
import { QuotaStrip, useCodexLimits } from "./parts";

type Page = {
  rows: UsageRow[];
  counts: Record<string, number>;
  tokens: number;
  total: number;
  all: number;
  next?: string;
};
type Detail = { messages: unknown[]; raw: string; error?: string };

export function KindFilters({
  counts,
  all,
  kind,
  change,
  offline,
}: {
  counts: Page["counts"];
  all: number;
  kind: string;
  change: (kind: string) => void;
  offline?: boolean;
}) {
  return (
    <div className="call-filters">
      {Object.entries({ "": all, ...counts }).map(([key, n]) => (
        <button type="button" key={key} aria-pressed={kind === key} onClick={() => change(key)}>
          {key ? (offline ? key.replace(/^线下/, "") : key) : "全部"} {n}
        </button>
      ))}
    </div>
  );
}

function via(row: UsageRow) {
  return row.via === "api" || row.via === "codex" || !row.via ? "主接口" : row.via;
}

export function CallDetail({ row }: { row: UsageRow }) {
  const [detail, set] = useState<Detail | null>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    if (!row.id || row.id.startsWith("old-")) {
      set(null);
      return;
    }
    jsonFetch<{ detail: Detail | null }>("/api/usage/" + encodeURIComponent(row.id), {
      signal: controller.signal,
      cache: "no-store",
    }).then(
      (r) => set(r.detail),
      () => {
        if (!controller.signal.aborted) fail(true);
      },
    );
    return () => controller.abort();
  }, [row.id]);
  return (
    <section className="call-detail">
      <h3>
        {row.kind} · {row.title || row.preview}
      </h3>
      <p>
        {new Date(row.at).toLocaleString("zh-CN")} · {via(row)} · {row.model}
      </p>
      <p>
        输入 {row.in} · 输出 {row.out} · {row.real ? "缓存 " + (row.cached || 0) : "估算"} · {fmtMs(row.ms)}
      </p>
      {failed ? (
        "读取失败，请重新打开"
      ) : detail === null ? (
        "明细已清理，只剩数字"
      ) : !detail ? (
        "读取中…"
      ) : (
        <>
          <h4>完整提示词</h4>
          <pre>{JSON.stringify(detail.messages, null, 2)}</pre>
          {detail.raw && (
            <>
              <h4>返回原文</h4>
              <pre>{detail.raw}</pre>
            </>
          )}
          {detail.error && (
            <>
              <h4>错误</h4>
              <pre className="call-error">{detail.error}</pre>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function CallLog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { chatWindowId, settings } = useStore();
  const room = document.querySelector<HTMLElement>(".of-room")?.dataset;
  const offline = !!room?.session;
  const scope = offline
    ? "sessionId=" + encodeURIComponent(room!.session!)
    : "windowId=" + encodeURIComponent(chatWindowId || "current");
  const codex = !offline && settings.apiMode === "codex";
  const { lim, err } = useCodexLimits(codex);
  const [kind, filter] = useState("");
  const [page, setPage] = useState<Page>();
  const [cursor, more] = useState("");
  const [selected, select] = useState<UsageRow>();
  const [error, fail] = useState(false);
  const [retry, refresh] = useState(0);
  const sentinel = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: "30", before: cursor, kind });
    fail(false);
    jsonFetch<Page>("/api/usage?" + scope + "&" + query, {
      signal: controller.signal,
      cache: "no-store",
    }).then(
      (data) => {
        if (!data.counts) {
          fail(true);
          return;
        }
        setPage((old) => (cursor && old ? { ...data, rows: [...old.rows, ...data.rows] } : data));
      },
      () => {
        if (!controller.signal.aborted) fail(true);
      },
    );
    return () => controller.abort();
  }, [scope, kind, cursor, retry]);

  useEffect(() => {
    if (!sentinel.current || !page?.next || error) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) more(page.next!);
      },
      { root: root.current?.parentElement, rootMargin: "100px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [page, selected, error]);

  function open(row?: UsageRow) {
    const body = root.current?.parentElement;
    if (body && row) scroll.current = body.scrollTop;
    select(row);
    requestAnimationFrame(() => {
      if (body) body.scrollTop = row ? 0 : scroll.current;
    });
  }

  return (
    <div ref={root} className="call-log">
      {selected ? (
        <>
          <button className="call-back" onClick={() => open()}>
            ‹ 全部调用
          </button>
          <CallDetail row={selected} />
          {selected.msgId && !offline && (
            <button
              className="ball-link"
              onClick={() => {
                onClose();
                if (!location.pathname.startsWith("/chat")) router.push("/chat");
                const id = CSS.escape(selected.msgId!);
                setTimeout(
                  () =>
                    document
                      .querySelector(`[data-mid="${id}"]`)
                      ?.scrollIntoView({ behavior: "smooth", block: "center" }),
                  350,
                );
              }}
            >
              跳到这条
            </button>
          )}
          {selected.msgId && (
            <Link
              className="ball-link"
              href={"/tokens?msg=" + encodeURIComponent(selected.msgId)}
              onClick={onClose}
            >
              看这一轮的用量
            </Link>
          )}
        </>
      ) : (
        <>
          <div className="call-heading">
            <span>{offline ? "线下 · " + room?.room : "这一窗"} · 全部调用</span>
            {page && (
              <small>
                共 {page.total} 次 · {fmtK(page.tokens)} tokens
              </small>
            )}
          </div>
          {page && (
            <KindFilters
              {...page}
              offline={offline}
              kind={kind}
              change={(k) => {
                filter(k);
                more("");
              }}
            />
          )}
          {page?.rows.map((r) => (
            <button key={r.id} className="call-row" data-failed={r.ok === false} onClick={() => open(r)}>
              <span>
                <span>
                  <b>{offline ? r.kind?.replace(/^线下/, "") : r.kind}</b>
                  {r.title || r.preview || "聊天"}
                </span>
                <small>
                  {via(r)} ·{" "}
                  {r.ok === false
                    ? "失败 · " + r.error
                    : "输入 " +
                      fmtK(r.in) +
                      " · 输出 " +
                      fmtK(r.out) +
                      (r.real ? " · 缓存 " + fmtRate(cacheRate(r)) : " · 估算")}
                </small>
              </span>
              <span>
                {fmtMs(r.ms)}
                <small>看明细 ›</small>
              </span>
            </button>
          ))}
          {error ? (
            <button className="ball-link" onClick={() => refresh((n) => n + 1)}>
              没读到记录 · 点重试
            </button>
          ) : !page ? (
            <p className="tk-empty">正在读…</p>
          ) : page.next ? (
            <button ref={sentinel} className="ball-link" onClick={() => more(page.next!)}>
              往下看更早的
            </button>
          ) : (
            <p className="tk-empty">{page.rows.length ? "已到最早一条" : "还没有调用记录"}</p>
          )}
          <p>最近 20 次可看完整提示词和原文 · 朗读不计入</p>
          {codex && <QuotaStrip lim={lim} err={err} />}
          <Link href="/tokens" className="ball-link" onClick={onClose}>
            打开 tokens 日志
          </Link>
        </>
      )}
    </div>
  );
}
