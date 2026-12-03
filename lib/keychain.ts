import { api, ApiError } from "./api";
import { compareKeychainVersions, keychainUrl, keyTail, type KeychainAccount, type KeychainBalance, type KeychainDraft, type KeychainEntry, type KeychainRecord, type KeychainVersion } from "./keychain-types";

type EncryptedSecret = { iv: Uint8Array; bytes: ArrayBuffer };
type Pending = { makePreset?: boolean; syncPreset?: boolean };
type LocalRecord = KeychainRecord & { secret?: EncryptedSecret; accountUpdate?: EncryptedSecret | null; pending?: Pending; balance?: KeychainBalance };
export type LocalKeychainEntry = KeychainEntry & { balance?: KeychainBalance; pending?: Pending };
type SyncStatus = { kind: "idle" | "syncing" | "synced" | "failed"; message?: string };
const entries = "entries";
const meta = "meta";

let dbPromise: Promise<IDBDatabase> | undefined;

function database() {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("echo-keychain", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(entries, { keyPath: "id" });
      request.result.createObjectStore(meta);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => { dbPromise = undefined; throw error; });
  return dbPromise;
}

async function transact<T>(storeName: string, mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (value: T) => void) => void) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("本机钥匙串写入失败"));
    run(tx.objectStore(storeName), (value) => { result = value; });
  });
}

function getMeta<T>(key: string) {
  return transact<T | undefined>(meta, "readonly", (store, done) => {
    const request = store.get(key);
    request.onsuccess = () => done(request.result);
  });
}

function getEntry(id: string) {
  return transact<LocalRecord | undefined>(entries, "readonly", (store, done) => {
    const request = store.get(id);
    request.onsuccess = () => done(request.result);
  });
}

function records() {
  return transact<LocalRecord[]>(entries, "readonly", (store, done) => {
    const request = store.getAll();
    request.onsuccess = () => done(request.result);
  });
}

const listeners = new Set<() => void>();
let updatesChannel: BroadcastChannel | undefined;

function notify() {
  listeners.forEach((listener) => listener());
}

export function subscribeKeychain(listener: () => void) {
  if (!updatesChannel && typeof BroadcastChannel !== "undefined") {
    updatesChannel = new BroadcastChannel("echo-keychain");
    updatesChannel.onmessage = notify;
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function changeEntry(id: string, change: (current: LocalRecord | undefined) => LocalRecord | undefined) {
  const didChange = await transact<boolean>(entries, "readwrite", (store, done) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const next = change(request.result);
      if (next) store.put(next);
      done(Boolean(next));
    };
  });
  if (didChange) {
    notify();
    updatesChannel?.postMessage("updated");
  }
  return didChange;
}

let deviceKeyPromise: Promise<CryptoKey> | undefined;

function deviceKey() {
  deviceKeyPromise ??= (async () => {
    const existing = await getMeta<CryptoKey>("device-key");
    if (existing) return existing;
    const generated = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    return transact<CryptoKey>(meta, "readwrite", (store, done) => {
      const request = store.get("device-key");
      request.onsuccess = () => {
        if (!request.result) store.add(generated, "device-key");
        done(request.result ?? generated);
      };
    });
  })().catch((error) => { deviceKeyPromise = undefined; throw error; });
  return deviceKeyPromise;
}

function secretContext(entry: KeychainVersion, field?: "account") {
  return new TextEncoder().encode(`${entry.id}:${entry.revision}${field ? ":" + field : ""}`);
}

export async function sealKeychainSecret(key: CryptoKey, entry: KeychainVersion, value: string, field?: "account"): Promise<EncryptedSecret> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: secretContext(entry, field) }, key, new TextEncoder().encode(value));
  return { iv, bytes };
}

export async function openKeychainSecret(key: CryptoKey, entry: KeychainVersion, secret: EncryptedSecret, field?: "account") {
  const value = await crypto.subtle.decrypt({ name: "AES-GCM", iv: secret.iv, additionalData: secretContext(entry, field) }, key, secret.bytes);
  return new TextDecoder().decode(value);
}

function visibleEntries(local: LocalRecord[]) {
  return local.filter((record) => !record.deleted)
    .map(({ secret: _secret, accountUpdate: _account, ...record }) => record as LocalKeychainEntry)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
}

export async function readKeychain() { return visibleEntries(await records()); }

export async function readKeychainState() {
  const [local, at] = await Promise.all([records(), getMeta<number>("last-sync")]);
  return { rows: visibleEntries(local), pending: local.some((record) => record.pending), at };
}

function keychainRequest<T>(run: (signal: AbortSignal) => Promise<T>, duration = 8000) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), duration);
  return run(controller.signal).finally(() => window.clearTimeout(timeout));
}

export function keychainErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiError) {
    if (error.status === 0) return "连不上 Echo 后端";
    return [error.message, error.status, error.code].filter(Boolean).join(" · ");
  }
  if (error instanceof SyntaxError) return "Echo 后端返回了无效的 JSON";
  if (error instanceof Error) return error.name === "AbortError" ? "请求 Echo 后端超时" : error.message || fallback;
  return fallback;
}

export async function getKeychainSecret(entry: KeychainEntry) {
  const local = await getEntry(entry.id);
  if (local && compareKeychainVersions(local, entry) > 0) throw new Error("中转站已更新，请重试");
  if (local?.secret && local.revision === entry.revision) {
    return openKeychainSecret(await deviceKey(), local, local.secret);
  }
  return (await keychainRequest((signal) => api.getKeychainSecret(entry, signal))).apiKey;
}

function nextVersion(existing?: KeychainVersion): KeychainVersion {
  return {
    id: existing?.id ?? crypto.randomUUID(),
    revision: crypto.randomUUID(),
    updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
  };
}

export async function saveKeychainEntry(draft: KeychainDraft, apiKey: string, existing?: LocalKeychainEntry, pending: Pending = {}, account?: KeychainAccount | null) {
  const version = nextVersion(existing);
  const name = draft.name.trim();
  apiKey = apiKey.trim();
  if (!name || name.length > 40) throw new Error("请输入站点名称，最多 40 个字符");
  if (!/^[!-~]{1,4096}$/.test(apiKey)) throw new Error("请输入有效的 API 密钥");
  if (account && (!/^[!-~]{1,4096}$/.test(account.accessToken) || !/^[1-9]\d{0,19}$/.test(account.userId))) {
    throw new Error("请填写有效的系统访问令牌和用户 ID");
  }
  const apiUrl = keychainUrl(draft.apiUrl, { api: true });
  const sameOrigin = existing && new URL(existing.apiUrl).origin === new URL(apiUrl).origin;
  if (existing && !sameOrigin && account === undefined) account = null;
  const entry: KeychainEntry = {
    ...version, name, keyTail: keyTail(apiKey),
    website: keychainUrl(draft.website),
    apiUrl,
    topupUrl: keychainUrl(draft.topupUrl, { optional: true }),
    hasAccountCredentials: account === undefined ? Boolean(existing?.hasAccountCredentials) : Boolean(account),
    ...(existing?.presetId ? { presetId: existing.presetId, presetName: existing.presetName } : {}),
  };
  const master = await deviceKey();
  const secret = await sealKeychainSecret(master, entry, apiKey);
  const previous = account === undefined && existing ? await getEntry(entry.id) : undefined;
  let accountUpdate: EncryptedSecret | null | undefined;
  if (account) accountUpdate = await sealKeychainSecret(master, entry, JSON.stringify(account), "account");
  else if (account === null || previous?.accountUpdate === null) accountUpdate = null;
  else if (previous?.accountUpdate && previous.revision === existing?.revision) {
    const value = await openKeychainSecret(master, previous, previous.accountUpdate, "account");
    accountUpdate = await sealKeychainSecret(master, entry, value, "account");
  }
  const changed = await changeEntry(entry.id, (current) => current?.revision === existing?.revision
    ? { ...entry, secret, accountUpdate, pending: { ...current?.pending, ...pending } } : undefined);
  if (!changed) throw new Error("中转站已更新，请返回后重试");
  return entry;
}

export async function deleteKeychainEntry(entry: KeychainEntry) {
  const deleted = { ...nextVersion(entry), deleted: true as const };
  if (!await changeEntry(entry.id, (current) => current?.revision === entry.revision ? { ...deleted, pending: {} } : undefined)) {
    throw new Error("中转站已更新，请返回后重试");
  }
}

async function reconcile(remote: KeychainRecord, acknowledge = false) {
  const previous = await getEntry(remote.id);
  let secret: EncryptedSecret | undefined;
  if (!remote.deleted && (!previous || compareKeychainVersions(remote, previous) > 0 || !previous.secret)) {
    if (previous && compareKeychainVersions(remote, previous) < 0) return;
    const { apiKey, revision } = await keychainRequest((signal) => api.getKeychainSecret(remote, signal));
    if (revision !== remote.revision) throw new Error("中转站已更新，请重新同步");
    secret = await sealKeychainSecret(await deviceKey(), remote, apiKey);
  }
  await changeEntry(remote.id, (current) => {
    const order = current ? compareKeychainVersions(remote, current) : 1;
    if (order < 0) return;
    if (order === 0 && current) {
      if (remote.deleted) return acknowledge && current.pending ? remote : undefined;
      const { presetId, presetName, hasAccountCredentials } = remote;
      const metadataChanged = current.deleted || current.presetId !== presetId || current.presetName !== presetName ||
        Boolean(current.hasAccountCredentials) !== Boolean(hasAccountCredentials);
      if (!metadataChanged && !secret && !(acknowledge && current.pending)) return;
      return {
        ...current, ...remote, presetId, presetName,
        hasAccountCredentials: !current.deleted && current.pending && !acknowledge ? current.hasAccountCredentials : hasAccountCredentials,
        secret: secret ?? current.secret,
        pending: acknowledge ? undefined : current.pending,
        accountUpdate: acknowledge ? undefined : current.accountUpdate,
      };
    }
    return { ...remote, secret };
  });
}

let status: SyncStatus = { kind: "idle" };
let syncQueue: Promise<unknown> = Promise.resolve();

export function keychainSyncStatus() { return status; }

export function syncKeychain({ pendingOnly = false } = {}) {
  const task = syncQueue.then(async () => {
    const local = await records();
    if (pendingOnly && !local.some((entry) => entry.pending)) return;
    status = { kind: "syncing" };
    notify();
    try {
      let message: string | undefined;
      for (const entry of local) {
        if (!entry.pending) continue;
        if (entry.deleted) {
          await reconcile(await keychainRequest((signal) => api.deleteKeychainEntry(entry, signal)), true);
          continue;
        }
        const apiKey = await getKeychainSecret(entry);
        const { secret: _secret, accountUpdate, pending, balance: _balance, ...metadata } = entry;
        const account = accountUpdate ? JSON.parse(await openKeychainSecret(await deviceKey(), entry, accountUpdate, "account")) as KeychainAccount : accountUpdate;
        const update = { ...metadata, apiKey, account, ...pending };
        const { presetError, ...remote } = await keychainRequest((signal) => api.putKeychainEntry(entry.id, update, signal));
        message ??= presetError;
        await reconcile(remote, true);
      }
      const { entries: remote } = await keychainRequest(api.getKeychain);
      const results = await Promise.allSettled(remote.map((entry) => reconcile(entry)));
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      await transact(meta, "readwrite", (store, done) => { store.put(Date.now(), "last-sync"); done(undefined); });
      status = { kind: "synced", message };
      updatesChannel?.postMessage("updated");
    } catch (error) {
      status = { kind: "failed" };
      throw error;
    } finally {
      notify();
    }
  });
  syncQueue = task.catch(() => {});
  return task;
}

export async function refreshKeychainBalances() {
  const local = (await readKeychain()).filter((entry) => !entry.pending);
  return Promise.allSettled(local.map((entry) => refreshKeychainBalance(entry.id)));
}

export async function refreshKeychainBalance(id: string) {
  const entry = await getEntry(id);
  if (!entry || entry.deleted) throw new Error("中转站不存在");
  if (entry.pending) throw new Error("中转站尚未同步到 Echo 后端");
  try {
    const balance = await keychainRequest((signal) => api.getKeychainBalance(id, signal), 15_000);
    if (!balance || typeof balance.revision !== "string" || !Number.isFinite(balance.checkedAt) ||
        typeof balance.supported !== "boolean" ||
        (balance.supported && ("unlimited" in balance ? balance.unlimited !== true : !Number.isFinite(balance.amount)))) {
      throw new Error("Echo 后端返回的余额数据格式无效");
    }
    if (balance.revision !== entry.revision) throw new Error("后端的中转站记录已更新，请同步后重试");
    await changeEntry(id, (current) => {
      if (!current || current.deleted || current.pending || current.revision !== balance.revision || current.balance?.checkedAt === balance.checkedAt) return;
      return { ...current, balance };
    });
    return balance;
  } catch (error) {
    const reason = keychainErrorMessage(error, "Echo 后端暂时无法查询余额");
    const balance = { supported: false as const, reason, checkedAt: Date.now(), revision: entry.revision };
    await changeEntry(id, (current) => {
      if (!current || current.deleted || current.pending || current.revision !== entry.revision ||
          current.balance?.checkedAt !== entry.balance?.checkedAt) return;
      return { ...current, balance };
    });
    throw new Error(reason);
  }
}

export async function createKeychainPreset(entry: KeychainEntry) {
  await syncKeychain();
  await reconcile(await keychainRequest((signal) => api.makeKeychainPreset(entry.id, signal)));
}

export async function importKeychainPreset(draft: KeychainDraft, presetId: string) {
  await syncKeychain();
  const result = await keychainRequest((signal) => api.importKeychainPreset({ ...draft, presetId }, signal));
  await reconcile(result.entry);
  return result;
}
