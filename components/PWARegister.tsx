"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { isGenerating } from "@/lib/generation";
import { watchPageVisibility } from "@/lib/page-visibility";

const WORKER_VERSION_QUERY = "?v=4";
const WORKER_URL = `/sw.js${WORKER_VERSION_QUERY}`;

export async function waitForPrivateWorker() {
  if (!("serviceWorker" in navigator)) return;
  const workers = navigator.serviceWorker;
  const isSafe = () => !workers.controller || new URL(workers.controller.scriptURL).search === WORKER_VERSION_QUERY;
  if (isSafe()) return;

  await workers.register(WORKER_URL);
  if (isSafe()) return;
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      workers.removeEventListener("controllerchange", changed);
      reject(new Error("Echo 正在更新，请重新打开页面再登录"));
    }, 10_000);
    function changed() {
      if (!isSafe()) return;
      window.clearTimeout(timer);
      workers.removeEventListener("controllerchange", changed);
      resolve();
    }
    workers.addEventListener("controllerchange", changed);
    changed();
  });
}

const DESKTOP_EVENT = "echo-back-on-desktop";
const RELOAD_GUARD = "echo-update-reloaded-at";
const QUIET_MS = 2_500;
const VISIBLE_WINDOW_MS = 20_000;
const LAST_PAGE = "echo-last-page-v1";
const LAST_PAGE_AT = "echo-last-page-at";
const IN_APP = "echo-in-app";
/** 离开不到这么久，重开才接回刚才那页；更久就回桌面（也让新版本能在桌面刷新） */
const RESUME_WINDOW_MS = 10 * 60_000;
const savePage = () => { try { localStorage.setItem(LAST_PAGE, currentPage()); localStorage.setItem(LAST_PAGE_AT, String(Date.now())); } catch {} };
const LIFECYCLE_LOG = "echo-lifecycle-v1";
const currentPage = () => `${location.pathname}${location.search}${location.hash}`;

function recordLifecycle(reason: string, detail?: string) {
  try {
    const entries = JSON.parse(localStorage.getItem(LIFECYCLE_LOG) || "[]") as unknown[];
    entries.push({ at: Date.now(), reason, path: location.pathname, ...(detail ? { detail } : {}) });
    localStorage.setItem(LIFECYCLE_LOG, JSON.stringify(entries.slice(-30)));
  } catch {}
}

/** 现在刷新她察觉不到：在桌面、没在输入、没在放歌、没在等回复、刚刚没动过屏幕。 */
function quietOnDesktop(lastTouch: number) {
  if (location.pathname !== "/" || document.hidden) return false;
  if (Date.now() - lastTouch < QUIET_MS) return false;
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return false;
  if ([...document.querySelectorAll("audio, video")].some(media => !(media as HTMLMediaElement).paused)) return false;
  if (document.querySelector("dialog[open], [role=dialog], [aria-modal=true]")) return false;
  if (document.querySelector(".home.editing")) return false; // 桌面编辑模式
  return !isGenerating();
}

export default function PWARegister() {
  const path = usePathname();
  const restoredPage = useRef(false);
  useEffect(() => {
    if (restoredPage.current) {
      savePage();
      return;
    }
    restoredPage.current = true;
    let previous = "/", leftAt = 0;
    try { previous = localStorage.getItem(LAST_PAGE) || "/"; leftAt = +(localStorage.getItem(LAST_PAGE_AT) || 0); } catch {}
    // 只有冷启动（从主屏幕重新打开）才接回刚才那页；App 里自己点回桌面（整页跳转）不算，否则会被弹回原页
    let warm = false;
    try { warm = sessionStorage.getItem(IN_APP) === "1"; sessionStorage.setItem(IN_APP, "1"); } catch {}
    let fromApp = false;
    try { fromApp = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch {}
    if (!warm && !fromApp && path === "/" && Date.now() - leftAt < RESUME_WINDOW_MS && previous.startsWith("/") && !previous.startsWith("//") && !previous.includes("\\")
      && previous !== "/" && !location.search && !location.hash) {
      recordLifecycle("restore-last-page", previous);
      location.replace(previous);
      return;
    }
    savePage();
  }, [path]);
  useEffect(() => {
    recordLifecycle("cold-start");
    let wasHidden = false;
    const unwatch = watchPageVisibility(visible => {
      if (!visible) {
        wasHidden = true;
        savePage();
      } else if (wasHidden) {
        recordLifecycle("page-restore");
      }
    });
    // 尽量让 iOS 别回收本机数据（美化、贴纸、钥匙串等），失败无所谓
    void navigator.storage?.persist?.().catch(() => {});
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return unwatch;
    const workers = navigator.serviceWorker;
    const hadController = !!workers.controller;
    workers.register(WORKER_URL).catch(() => {});

    // 发现新版本：桌面空闲时无感刷新一次；不满足条件就等下次回到前台，或者下次打开自然生效
    let pending = false;
    let pendingReason = "new-version";
    let lastTouch = Date.now();
    let visibleSince = Date.now();
    let timer: number | undefined;
    const touched = () => { lastTouch = Date.now(); };
    const tryReload = () => {
      if (!pending || timer !== undefined) return;
      timer = window.setInterval(() => {
        if (document.hidden || Date.now() - visibleSince > VISIBLE_WINDOW_MS) { stop(); return; }
        if (!quietOnDesktop(lastTouch)) return;
        let last = 0;
        try { last = Number(sessionStorage.getItem(RELOAD_GUARD)) || 0; } catch {}
        if (Date.now() - last < 60_000) { stop(); return; } // 一分钟内只刷一次，防止来回刷
        try { sessionStorage.setItem(RELOAD_GUARD, String(Date.now())); } catch {}
        stop();
        recordLifecycle("active-refresh", pendingReason);
        location.reload();
      }, 500);
    };
    const stop = () => { if (timer !== undefined) window.clearInterval(timer); timer = undefined; };
    const ready = (reason = "new-version") => { pending = true; pendingReason = reason; visibleSince = Date.now(); tryReload(); };
    const onMessage = (event: MessageEvent) => { if (event.data?.type === "echo-update") ready("service-worker-update"); };
    const onController = () => { if (hadController) ready("service-worker-controller-change"); };
    const onVisible = () => {
      if (document.hidden) { stop(); return; }
      visibleSince = Date.now();
      tryReload();
    };
    // 旧页面引用的代码文件已经下线：自动重开一次（一分钟内最多一次）
    const onChunkError = (event: ErrorEvent | PromiseRejectionEvent) => {
      const reason = "reason" in event ? event.reason : event.error;
      if (!/ChunkLoadError|Loading chunk [\w-]+ failed|Loading CSS chunk/i.test(String(reason?.name) + " " + String(reason?.message ?? reason))) return;
      let last = 0;
      try { last = Number(sessionStorage.getItem(RELOAD_GUARD)) || 0; } catch {}
      if (Date.now() - last < 60_000) return;
      ready("chunk-load-failure");
    };
    workers.addEventListener("message", onMessage);
    workers.addEventListener("controllerchange", onController);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(DESKTOP_EVENT, onVisible);
    window.addEventListener("pointerdown", touched, { capture: true, passive: true });
    window.addEventListener("keydown", touched, { capture: true });
    window.addEventListener("error", onChunkError);
    window.addEventListener("unhandledrejection", onChunkError);
    return () => {
      stop();
      workers.removeEventListener("message", onMessage);
      workers.removeEventListener("controllerchange", onController);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(DESKTOP_EVENT, onVisible);
      window.removeEventListener("pointerdown", touched, { capture: true });
      window.removeEventListener("keydown", touched, { capture: true });
      window.removeEventListener("error", onChunkError);
      window.removeEventListener("unhandledrejection", onChunkError);
      unwatch();
    };
  }, []);
  // 回到桌面时如果有待生效的新版，也试一次
  useEffect(() => { if (path === "/") window.dispatchEvent(new Event(DESKTOP_EVENT)); }, [path]);
  return null;
}
