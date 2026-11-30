import path from "node:path";
import webpush from "web-push";
import { DATA_DIR, paths, readJSON, writeJSON } from "./storage.js";
import { getConfig } from "./config.js";

const vapidFile = path.join(paths.settings(DATA_DIR), "vapid.json");
const subsFile = path.join(paths.settings(DATA_DIR), "push-subs.json");

let queue = Promise.resolve();
let vapid;
let subscriptions;
let lastVisibleAt = null;

function serialize(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

function httpsOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.origin;
  } catch {}
  return undefined;
}

async function loadVapid() {
  if (vapid) return vapid;
  const stored = await readJSON(vapidFile, null);
  if (stored?.publicKey && stored?.privateKey) {
    vapid = {
      publicKey: stored.publicKey,
      privateKey: stored.privateKey,
      unread: Number.isSafeInteger(stored.unread) && stored.unread >= 0 ? stored.unread : 0,
    };
  } else {
    const next = { ...webpush.generateVAPIDKeys(), unread: 0 };
    await writeJSON(vapidFile, next);
    vapid = next;
  }
  return vapid;
}

async function loadSubs() {
  if (!subscriptions) {
    const stored = await readJSON(subsFile, []);
    subscriptions = Array.isArray(stored) ? stored : [];
  }
  return subscriptions;
}

async function saveSubs(next) {
  await writeJSON(subsFile, next);
  subscriptions = next;
}

export async function pushPublicKey() {
  return serialize(async () => (await loadVapid()).publicKey);
}

export function subscribePush({ endpoint, keys }, ua) {
  return serialize(async () => {
    const subs = await loadSubs();
    const entry = { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, ua, at: Date.now() };
    await saveSubs([entry, ...subs.filter((sub) => sub.endpoint !== endpoint)].slice(0, 10));
  });
}

export function unsubscribePush(endpoint) {
  return serialize(async () => {
    const subs = await loadSubs();
    const next = subs.filter((sub) => sub.endpoint !== endpoint);
    if (next.length !== subs.length) await saveSubs(next);
  });
}

export function pushSubscriptionCount() {
  return serialize(async () => (await loadSubs()).length);
}

export function isAppVisible() {
  return lastVisibleAt !== null && Date.now() - lastVisibleAt < 45_000;
}

export async function setPushPresence(visible) {
  lastVisibleAt = visible ? Date.now() : null;
  if (!visible) return;
  await serialize(async () => {
    // 连续心跳只在角标非零时写盘。
    const stored = vapid ?? await readJSON(vapidFile, null);
    if (!stored?.unread) return;
    const next = { ...stored, unread: 0 };
    await writeJSON(vapidFile, next);
    vapid = next;
  });
}

export async function sendPush({ title, body, url, tag, badge }) {
  const { keys, subs } = await serialize(async () => {
    const current = await loadVapid();
    // 角标随密钥落盘，重启后继续计数。
    const keys = { ...current, unread: Math.min(current.unread + 1, Number.MAX_SAFE_INTEGER) };
    await writeJSON(vapidFile, keys);
    vapid = keys;
    return { keys, subs: await loadSubs() };
  });

  const origin = httpsOrigin(process.env.ECHO_APP_URL) || httpsOrigin(process.env.ECHO_AUTH_ORIGIN);
  const target = new URL(url, origin || "https://relative.invalid");
  const relative = target.pathname + target.search + target.hash;
  const payload = JSON.stringify({
    web_push: 8030,
    notification: {
      title,
      body,
      ...(origin ? { navigate: origin + relative } : {}),
      tag,
      silent: false,
      app_badge: badge ?? keys.unread,
    },
    echo: { url: relative },
  });

  const options = {
    TTL: 6 * 60 * 60,
    urgency: "high",
    timeout: 15_000,
    vapidDetails: {
      subject: process.env.ECHO_VAPID_SUBJECT?.trim() ||
        httpsOrigin(process.env.ECHO_AUTH_ORIGIN) || "mailto:echo@example.com",
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
    },
  };

  const expired = new Set();
  const results = await Promise.all(subs.map(async (sub) => {
    try {
      await webpush.sendNotification(sub, payload, options);
      return true;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) expired.add(sub);
      return false;
    }
  }));

  if (expired.size) {
    await serialize(async () => {
      const current = await loadSubs();
      // 按发送时的对象清理，保留请求期间重新登记的订阅。
      const next = current.filter((sub) => !expired.has(sub));
      if (next.length !== current.length) await saveSubs(next);
    }).catch(() => console.warn("清理过期推送订阅失败"));
  }

  const sent = results.filter(Boolean).length;
  return { sent, failed: subs.length - sent };
}

/** 通知标题：自定义的优先，其次角色名，都没有就「TA」 */
export async function pushTitle(custom) {
  if (custom?.trim()) return custom.trim();
  try { const cfg = await getConfig(); if (cfg.charName?.trim()) return cfg.charName.trim(); } catch {}
  return "TA";
}

export function cleanPushText(text) {
  return String(text ?? "")
    .replace(/<think\b[^>]*>[\s\S]*?(?:<\/think\s*>|$)/gi, "")
    .replace(/\[\[echo:[\s\S]*?(?:\]\]|$)/gi, "")
    .trim();
}

export async function notifyReply({ text, genId }) {
  try {
    if (isAppVisible()) return;
    const { getProactiveSettings } = await import("./proactive.js");
    const { notifyTitle } = await getProactiveSettings();
    if (isAppVisible()) return;
    const { failed } = await sendPush({
      title: await pushTitle(notifyTitle),
      body: Array.from(cleanPushText(text)).slice(0, 60).join(""),
      url: "/chat?from_push=1&gen=" + encodeURIComponent(genId),
      tag: "reply",
    });
    if (failed) console.warn(`回复推送失败（${failed} 个订阅）`);
  } catch {
    console.warn("回复推送失败");
  }
}
