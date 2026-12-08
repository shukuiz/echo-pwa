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
const presence = new Map();
const PRESENCE_TTL = 25_000;
const PRESENCE_HISTORY = 5 * 60_000;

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
    const next = [entry, ...subs.filter((sub) => sub.endpoint !== endpoint)].slice(0, 10);
    await saveSubs(next);
    console.info("[push] subscribed", { count: next.length });
  });
}

export function unsubscribePush(endpoint) {
  return serialize(async () => {
    const subs = await loadSubs();
    const next = subs.filter((sub) => sub.endpoint !== endpoint);
    if (next.length !== subs.length) await saveSubs(next);
    console.info("[push] unsubscribed", { removed: subs.length - next.length, count: next.length });
  });
}

export function hasPushSubscription({ endpoint, keys }) {
  return serialize(async () => (await loadSubs()).some((sub) =>
    sub.endpoint === endpoint && sub.keys.p256dh === keys.p256dh && sub.keys.auth === keys.auth));
}

export function pushSubscriptionCount() {
  return serialize(async () => (await loadSubs()).length);
}

export function isAppVisible() {
  const now = Date.now();
  return (lastVisibleAt !== null && now - lastVisibleAt < 45_000) ||
    [...presence.values()].some((page) => page.visible && now - page.at < PRESENCE_TTL);
}

export async function setPushPresence(visible, page) {
  const now = Date.now();
  if (page) {
    for (const [id, entry] of presence) {
      if (now - entry.at >= PRESENCE_HISTORY) presence.delete(id);
    }
    if (page.revision <= (presence.get(page.clientId)?.revision ?? 0)) return;
    presence.delete(page.clientId);
    presence.set(page.clientId, { ...page, visible, at: now });
    if (presence.size > 100) presence.delete(presence.keys().next().value);
  } else {
    lastVisibleAt = visible ? now : null;
  }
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

export async function sendPush({ title, body, url, tag, badge, onlyWhenHidden }) {
  const batch = await serialize(async () => {
    if (onlyWhenHidden && isAppVisible()) return null;
    const current = await loadVapid();
    // 角标随密钥落盘，重启后继续计数。
    const keys = { ...current, unread: Math.min(current.unread + 1, Number.MAX_SAFE_INTEGER) };
    await writeJSON(vapidFile, keys);
    vapid = keys;
    return { keys, subs: await loadSubs() };
  });

  if (!batch) { console.info("[push] skipped", { reason: "app-visible" }); return { sent: 0, failed: 0 }; }
  const { keys, subs } = batch;

  const origin = httpsOrigin(process.env.ECHO_APP_URL) || httpsOrigin(process.env.ECHO_AUTH_ORIGIN);
  const target = new URL(url, origin || "https://relative.invalid");
  const relative = target.pathname + target.search + target.hash;
  const payload = JSON.stringify({
    web_push: 8030,
    app_badge: badge ?? keys.unread,
    notification: {
      title,
      body,
      ...(origin ? { navigate: origin + relative } : {}),
      tag,
      silent: false,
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
  const failureStatuses = {};
  const results = await Promise.all(subs.map(async (sub) => {
    try {
      await webpush.sendNotification(sub, payload, options);
      return true;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) expired.add(sub);
      const status = Number.isInteger(err.statusCode) ? String(err.statusCode) : "network";
      failureStatuses[status] = (failureStatuses[status] || 0) + 1;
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
  const failed = subs.length - sent;
  console.info("[push] sent", { devices: subs.length, sent, failed, ...(failed ? { failureStatuses } : {}) });
  return { sent, failed };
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
