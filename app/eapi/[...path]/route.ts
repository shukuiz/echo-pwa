// /eapi/* 转发到 echo 后端的 /api/*（echo-pwa-eight 域名上 /api/* 被 Vercel 卡成外部转发，改走这个前缀）。
// Vercel 的外部 rewrite 解析不到隧道域名（DNS_HOSTNAME_NOT_FOUND），
// 改由函数自己 fetch，走的是函数环境的 DNS。
// 线上地址取 ECHO_API_ORIGIN；没设就用本机后端（VPS 单端口部署不受影响）。
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

// Vercel 上 build.env 可能拿不到，这里留默认隧道地址兜底
const VERCEL_DEFAULT_ORIGIN = "https://echo-api.heimao030.top";
const ORIGIN = (
  process.env.ECHO_API_ORIGIN ||
  (process.env.ECHO_ON_VERCEL || process.env.VERCEL ? VERCEL_DEFAULT_ORIGIN : "") ||
  `http://127.0.0.1:${process.env.ECHO_BACKEND_PORT || 8787}`
).replace(/\/+$/, "");

const HOP = new Set([
  "host", "connection", "keep-alive", "transfer-encoding", "te", "trailer",
  "upgrade", "proxy-connection", "content-length", "accept-encoding",
]);

async function proxy(req: NextRequest, ctx: { params: { path?: string[] } }) {
  const path = (ctx.params.path || []).map(encodeURIComponent).join("/");
  const target = `${ORIGIN}/api/${path}${req.nextUrl.search}`;

  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!HOP.has(k.toLowerCase()) && !k.toLowerCase().startsWith("x-vercel")) headers.set(k, v);
  });

  const hasBody = !["GET", "HEAD"].includes(req.method);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      // @ts-expect-error Node fetch 需要 duplex 才能转发流式请求体
      duplex: hasBody ? "half" : undefined,
      redirect: "manual",
      cache: "no-store",
    });
  } catch (e) {
    return Response.json({ error: "backend_unreachable", detail: String(e) }, { status: 502 });
  }

  const out = new Headers();
  upstream.headers.forEach((v, k) => {
    const l = k.toLowerCase();
    if ((!HOP.has(l) && l !== "content-encoding") ||
        (l === "content-length" && path === "music/voice-mix-stream" && !upstream.headers.has("content-encoding"))) out.append(k, v);
  });
  if ((out.get("content-type") || "").includes("text/event-stream")) {
    out.set("cache-control", "no-cache, no-transform");
    out.set("x-accel-buffering", "no");
  }
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
export const HEAD = proxy;
