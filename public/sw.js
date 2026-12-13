// echo Service Worker
// - App 本身的壳（页面 HTML、RSC、/_next/static 代码、图标壁纸字体）：缓存优先，后台再更新。
// - 所有数据接口（/api、/eapi）：一律直连网络，绝不进缓存。
// - 后台发现页面换了新版（引用的代码文件变了）就告诉页面，页面在桌面空闲时无感刷新一次。
const CACHE = "echo-v113"; // 跟 lib/version.ts 的 APP_VERSION 一起改
const COVERS = CACHE + "-music-covers";
const PAGES = ["/", "/offline", "/chat", "/chat/windows", "/music", "/mail", "/mail/write", "/keychain", "/tokens", "/server", "/lehui", "/quota", "/cowatch", "/cowatch/settings",
  "/beauty", "/workbench", "/memory", "/reminders", "/settings", "/files", "/album", "/favorites", "/worldbook", "/preset", "/proactive"];
const ASSETS = ["/manifest.webmanifest", "/icon-192.png", "/wallpapers/default.jpg", "/wallpapers/desktop.jpg", "/wallpapers/desktop-photo.jpg", "/fonts/oswald-digits.woff2"];

const isApiPath = (path) => path === "/api" || path === "/eapi" || path.startsWith("/api/") || path.startsWith("/eapi/");
const pageKey = (url) => new Request(new URL(url.pathname, url.origin).href);
const codeRefs = (html) => [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])].sort();

async function putPage(cache, key, response) {
  // 页面和它引用的代码一起存：缓存里的旧页面不会指向已被删掉的代码文件
  const html = await response.clone().text();
  await cache.put(key, response);
  await Promise.all(codeRefs(html).map(async (ref) => {
    if (await cache.match(ref)) return;
    const res = await fetch(ref).catch(() => null);
    if (res?.ok) await cache.put(ref, res).catch(() => {});
  }));
  return html;
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 逐个存，单个失败（路由不存在、断网）跳过，不让整个安装失败
    await Promise.all(PAGES.map(async (path) => {
      try {
        const res = await fetch(path, { cache: "no-cache" });
        if (storable(res)) await putPage(cache, pageKey(new URL(path, location.origin)), res);
      } catch {}
    }));
    await Promise.all(ASSETS.map((path) => cache.add(path).catch(() => {})));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== COVERS).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

async function notifyUpdate() {
  const windows = await self.clients.matchAll({ type: "window" });
  windows.forEach((client) => client.postMessage({ type: "echo-update" }));
}

const pageChecks = new Map();
const storable = (res) => res.ok && !res.redirected && (res.type === "basic" || res.type === "default") && !!res.headers.get("content-type")?.includes("text/html");

// 后台取页面新版：存起来；引用的代码文件变了就通知页面（同一页面同时只取一次）
function revalidate(cache, key, hit) {
  const running = pageChecks.get(key.url);
  if (running) return running;
  const work = (async () => {
    const res = await fetch(key.url, { cache: "no-cache", credentials: "same-origin" });
    if (!storable(res)) return;
    const before = codeRefs(await hit.clone().text()).join();
    const html = await putPage(cache, key, res);
    if (codeRefs(html).join() !== before) await notifyUpdate();
  })().catch(() => {}).finally(() => pageChecks.delete(key.url));
  pageChecks.set(key.url, work);
  return work;
}

// 缓存优先：有缓存立刻给，同时后台取新版；没有缓存才等网络，断网退回首页壳
async function page(event, url) {
  const cache = await caches.open(CACHE);
  const key = pageKey(url);
  const hit = await cache.match(key);
  if (hit) {
    event.waitUntil(revalidate(cache, key, hit));
    return hit;
  }
  try {
    const res = await fetch(event.request);
    if (storable(res)) event.waitUntil(putPage(cache, key, res.clone()).catch(() => {}));
    return res;
  } catch {
    return (await cache.match(pageKey(new URL("/", url.origin)))) || Response.error();
  }
}

// 页面切换时 Next 取的 RSC 数据（页面结构，不是聊天等数据）：同页面 HTML 一样缓存优先 + 后台更新
const isRsc = (req, url) => url.searchParams.has("_rsc") || req.headers?.get?.("RSC") === "1";

// 其余壳资源（/_next/static 带哈希的代码、图标、壁纸、字体）：缓存优先；
// 它们只随发版变，换版本时整份缓存重建，所以命中就不再取
async function shell(event, url) {
  const hit = await caches.match(event.request);
  const refresh = () => fetch(event.request).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {}));
    }
    return res;
  });
  if (hit) {
    if (isRsc(event.request, url)) event.waitUntil(refresh().catch(() => {}));
    return hit;
  }
  return refresh();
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
  // 数据接口一律直连网络，绝不缓存
  if (isApiPath(url.pathname)) return;
  if (url.pathname === "/sw.js") return;
  if (req.mode === "navigate") {
    e.respondWith(page(e, url));
    return;
  }
  e.respondWith(shell(e, url));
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

      const response = await fetch("/eapi/push/subscribe", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      if (!response.ok) throw new Error(`推送续期失败 (${response.status})`);
      const result = await response.json();
      if (result?.ok !== true) throw new Error("服务器没有确认推送续期");
    } catch (error) {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) client.postMessage({ type: "echo-push-renewal-failed", message: String(error) });
    }
  })());
});

async function eapi(req, url) {
  const target = new URL(url.pathname.replace(/^\/api\//, "/eapi/") + url.search, url.origin);
  const init = { method: req.method, headers: req.headers, credentials: req.credentials, cache: req.cache, redirect: req.redirect, signal: req.signal, keepalive: req.keepalive };
  if (req.method !== "GET" && req.method !== "HEAD") init.body = await req.arrayBuffer();
  return fetch(target, init);
}
