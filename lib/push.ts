import { api, ApiError } from "./api";

type Support = { supported: true } | { supported: false; reason: string };

export type PushState =
  | { supported: false; reason: string }
  | { supported: true; enabled: boolean; permission: NotificationPermission; subscribed: boolean; registered: boolean; error?: string };

const PUSH_ENABLED = "echo-push-enabled-v1";
const REGISTRATION_ERROR = "echo-push-registration-error";
export const PUSH_CHANGED = "echo-push-state-changed";
let pushOperation = Promise.resolve();

function queuePush(operation: () => Promise<void>) {
  const next = pushOperation.then(operation);
  pushOperation = next.catch(() => {});
  return next.finally(() => window.dispatchEvent(new Event(PUSH_CHANGED)));
}

export function pushErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "推送请求失败";
  return error instanceof ApiError && error.status ? `${message}（${error.status}）` : message;
}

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
  const choice = localStorage.getItem(PUSH_ENABLED);
  const enabled = choice === "1" || (choice === null && !!subscription);
  const base = { supported: true as const, enabled, permission, subscribed: !!subscription, registered: false };
  const error = localStorage.getItem(REGISTRATION_ERROR) || undefined;
  if (!subscription || permission !== "granted") return { ...base, error: error || (enabled && permission === "granted" ? "这台设备需要重新开启推送" : undefined) };
  try {
    const { registered, publicKey } = await api.pushSubscriptionStatus(subscription.toJSON());
    return { ...base, registered: registered === true && (!publicKey || matchesVapid(subscription, decodeVapid(publicKey))), error };
  } catch (reason) {
    return { ...base, error: error || pushErrorMessage(reason) };
  }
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

  return queuePush(async () => {
    localStorage.setItem(PUSH_ENABLED, "1");
    try {
      const { publicKey } = await api.getPushVapid();
      const registration = await readyRegistration();
      let subscription = await registration.pushManager.getSubscription();
      const applicationServerKey = decodeVapid(publicKey);
      if (subscription && !matchesVapid(subscription, applicationServerKey)) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        if (await registration.pushManager.getSubscription()) throw new Error("旧推送还没关闭，请再试一次");
        subscription = null;
        await api.unsubscribePush(endpoint).catch(() => {});
      }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      await api.subscribePush(subscription.toJSON());
      localStorage.removeItem(REGISTRATION_ERROR);
    } catch (error) {
      localStorage.setItem(REGISTRATION_ERROR, pushErrorMessage(error));
      throw error;
    }
  });
}

/** Re-register an opted-in device after login or when it returns online. */
export async function registerPushIfWanted() {
  if (!isPushSupported().supported || Notification.permission !== "granted") return;
  return queuePush(async () => {
    if (localStorage.getItem(PUSH_ENABLED) === "0") return;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    try {
      const { registered, publicKey } = await api.pushSubscriptionStatus(subscription.toJSON());
      if (publicKey && !matchesVapid(subscription, decodeVapid(publicKey))) throw new Error("推送密钥已更换，请重新开启系统推送");
      if (!registered) await api.subscribePush(subscription.toJSON());
      localStorage.setItem(PUSH_ENABLED, "1");
      localStorage.removeItem(REGISTRATION_ERROR);
    } catch (error) {
      localStorage.setItem(REGISTRATION_ERROR, pushErrorMessage(error));
      throw error;
    }
  });
}

export async function disablePush() {
  const support = isPushSupported();
  if (!support.supported) throw new Error(support.reason);
  return queuePush(async () => {
    localStorage.setItem(PUSH_ENABLED, "0");
    localStorage.removeItem(REGISTRATION_ERROR);
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    try {
      if (!await subscription.unsubscribe() && await registration?.pushManager.getSubscription()) {
        throw new Error("浏览器还没关闭推送，请再试一次");
      }
      await api.unsubscribePush(subscription.endpoint);
    } catch (error) {
      localStorage.setItem(REGISTRATION_ERROR, pushErrorMessage(error));
      throw error;
    }
  });
}
