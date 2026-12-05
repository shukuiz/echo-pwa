import { api } from "./api";

type Support = { supported: true } | { supported: false; reason: string };

export type PushState =
  | { supported: false; reason: string }
  | { supported: true; enabled: boolean; permission: NotificationPermission };

export function isPushSupported(): Support {
  if (typeof window === "undefined") {
    return { supported: false, reason: "只能在浏览器里开启推送" };
  }

  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

  if (ios && !standalone) {
    return { supported: false, reason: "要先添加到主屏幕再从主屏幕打开" };
  }

  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { supported: false, reason: "当前环境无法接收推送" };
  }

  return { supported: true };
}

export async function getPushState(): Promise<PushState> {
  const support = isPushSupported();
  if (!support.supported) return support;

  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  const permission = Notification.permission;
  if (!subscription || permission !== "granted") return { supported: true, enabled: false, permission };
  const { registered, publicKey } = await api.pushSubscriptionStatus(subscription.toJSON());
  const keyMatches = !publicKey || matchesVapid(subscription, decodeVapid(publicKey));
  return { supported: true, enabled: registered !== false && keyMatches, permission };
}

function decodeVapid(key: string): Uint8Array {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function matchesVapid(subscription: PushSubscription, key: Uint8Array) {
  const localKey = subscription.options.applicationServerKey;
  return !!localKey && new Uint8Array(localKey).join(",") === key.join(",");
}

async function readyRegistration() {
  let timer: number | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("推送还没准备好，重开应用后再试试")), 10_000);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function enablePush() {
  const support = isPushSupported();
  if (!support.supported) throw new Error(support.reason);

  // 保留点击手势，权限请求前不等待网络或 Service Worker。
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("还没允许通知，请检查通知权限");

  const { publicKey } = await api.getPushVapid();
  const registration = await readyRegistration();
  let existing = await registration.pushManager.getSubscription();
  const applicationServerKey = decodeVapid(publicKey);
  if (existing) {
    const { registered } = await api.pushSubscriptionStatus(existing.toJSON());
    if (!matchesVapid(existing, applicationServerKey) || registered === false) {
      const endpoint = existing.endpoint;
      await existing.unsubscribe();
      existing = await registration.pushManager.getSubscription();
      if (existing) throw new Error("旧推送还没关闭，请再试一次");
      await api.unsubscribePush(endpoint);
    }
  }
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });

  try {
    await api.subscribePush(subscription.toJSON());
  } catch (error) {
    if (!existing) await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disablePush() {
  const support = isPushSupported();
  if (!support.supported) throw new Error(support.reason);

  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;

  await api.unsubscribePush(subscription.endpoint);
  try {
    if (!await subscription.unsubscribe() && await registration?.pushManager.getSubscription()) {
      throw new Error("浏览器还没关闭推送，请再试一次");
    }
  } catch (error) {
    await api.subscribePush(subscription.toJSON()).catch(() => {});
    throw error;
  }
}
