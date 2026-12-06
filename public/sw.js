// echo 简易 Service Worker：页面走网络优先，静态资源走缓存优先
const CACHE = "echo-v80"; // 跟 lib/version.ts 的 APP_VERSION 一起改
const COVERS = CACHE + "-music-covers";
const SHELL = ["/", "/chat", "/beauty", "/workbench", "/memory", "/reminders", "/settings", "/lehui", "/files", "/album", "/favorites", "/worldbook", "/preset", "/proactive", "/manifest.webmanifest", "/wallpapers/desktop.jpg", "/wallpapers/desktop-photo.jpg", "/fonts/oswald-digits.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== COVERS).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

const isApiPath = (path) => path.startsWith("/api/") || path.startsWith("/eapi/") || path === "/api" || path === "/eapi";

async function fetchAndCache(event) {
  const response = await fetch(event.request);
  if (response.ok && !isApiPath(new URL(event.request.url).pathname)) {
    const copy = response.clone();
    event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {}));
  }
  return response;
}

let coverWrites = Promise.resolve();
async function musicCover(event) {
  const cache = await caches.open(COVERS).catch(() => null);
  const hit = cache && await cache.match(event.request).catch(() => null);
  if (hit) return hit;
  const response = await fetch(event.request);
  if (cache && response.ok && response.headers.get("content-type")?.startsWith("image/")) {
    const copy = response.clone();
    coverWrites = coverWrites.then(async () => {
      await cache.put(event.request, copy);
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - 120)).map(key => cache.delete(key)));
    }).catch(() => {});
    event.waitUntil(coverWrites);
  }
  return response;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === "GET" && req.destination === "image" && req.mode === "cors" && url.protocol === "https:"
    && /^(?:[a-z0-9-]+\.)+music\.126\.net$/i.test(url.hostname) && /^\d+y\d+$/.test(url.searchParams.get("param") || "")) {
    e.respondWith(musicCover(e));
    return;
  }
  // 同源 /api/* 一律改走 /eapi/*（Vercel 域名上 /api/* 被卡住），图片、音频、旧链接也能通
  if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
    e.respondWith(eapi(req, url));
    return;
  }
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // 接口响应一律不进缓存：/eapi/* 直接放行给网络（以前落到下面的缓存优先，聊天记录会一直读旧的）
  if (isApiPath(url.pathname)) return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetchAndCache(e).catch(() => caches.match(req).then((r) => r || caches.match("/")))
    );
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetchAndCache(e))
  );
});

function localPath(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || url.pathname.startsWith("//")) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let payload;
    try {
      payload = event.data?.json();
    } catch {
      // 空载荷或坏 JSON 也要显示通知。
    }

    const notice = payload?.notification ?? payload;
    const title = typeof notice?.title === "string" && notice.title.trim() ? notice.title : "有新消息";
    const body = typeof notice?.body === "string" ? notice.body : "点开看看吧。";
    const tag = typeof notice?.tag === "string" ? notice.tag : undefined;
    const url = localPath(payload?.echo?.url) ?? localPath(notice?.navigate) ?? localPath(payload?.url) ?? "/chat";

    await self.registration.showNotification(title, {
      body,
      tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url },
    });

    const badge = payload?.app_badge ?? notice?.app_badge;
    if (Number.isSafeInteger(badge) && badge >= 0 && typeof self.navigator.setAppBadge === "function") {
      try {
        await self.navigator.setAppBadge(badge);
      } catch {
        // 角标失败不影响已经显示的通知。
      }
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = localPath(event.notification.data?.url) ?? "/chat";
  const target = new URL(url, self.location.origin).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const client = windows.find((item) => new URL(item.url).origin === self.location.origin);
    if (!client) {
      await self.clients.openWindow(target);
      return;
    }

    const navigated = await client.navigate(target).catch(() => null);
    if (navigated) {
      await navigated.focus();
      return;
    }

    const focused = await client.focus();
    focused.postMessage({ type: "echo-open", url });
  })());
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    try {
      const options = event.oldSubscription?.options;
      const subscription = event.newSubscription ??
        (options && await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: options.applicationServerKey,
        }));
      if (!subscription) return;

      await fetch("/api/push/subscribe", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
    } catch {
      // 浏览器或网络暂不可用时，留给用户从推送设置重新登记。
    }
  })());
});

async function eapi(req, url) {
  const target = new URL(url.pathname.replace(/^\/api\//, "/eapi/") + url.search, url.origin);
  const init = { method: req.method, headers: req.headers, credentials: req.credentials, cache: req.cache, redirect: req.redirect, signal: req.signal, keepalive: req.keepalive };
  if (req.method !== "GET" && req.method !== "HEAD") init.body = await req.arrayBuffer();
  return fetch(target, init);
}
