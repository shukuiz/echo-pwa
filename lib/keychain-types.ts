export type KeychainVersion = { id: string; updatedAt: number; revision: string };
export type KeychainDraft = { name: string; website: string; apiUrl: string; topupUrl: string };
export type KeychainAccount = { accessToken: string; userId: string };
export type KeychainEntry = KeychainVersion & KeychainDraft & {
  deleted?: false;
  keyTail: string;
  hasAccountCredentials?: boolean;
  presetId?: string;
  presetName?: string;
};
export type KeychainRecord = KeychainEntry | (KeychainVersion & { deleted: true });

type BalanceValue = { supported: false; reason?: string } | ({
  supported: true; source?: "account" | "token" | "billing"; accountReason?: string;
} & ({ unlimited: true } | { amount: number }));
export type KeychainBalance = BalanceValue & { checkedAt: number; revision: string };

export function balanceLabel(balance: KeychainBalance | undefined) {
  if (!balance) return "待查询";
  if (!balance.supported) return balance.reason || "站点暂时无法查询余额";
  return "unlimited" in balance ? "不限额度" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(balance.amount);
}

export function keyTail(key: string) {
  return key.length > 4 ? key.slice(-4) : "";
}

export function compareKeychainVersions(a: KeychainVersion, b: KeychainVersion) {
  return a.updatedAt - b.updatedAt || (a.revision > b.revision ? 1 : a.revision < b.revision ? -1 : 0);
}

export function keychainUrl(input: string, { api = false, optional = false } = {}) {
  if (optional && !input.trim()) return "";
  let url: URL | undefined;
  try { url = new URL(input.trim()); } catch {}
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      input.length > 2048 || (api && (url.search || url.hash))) {
    throw new Error(api ? "请输入有效的 API 地址" : "请输入有效的网站链接");
  }
  return api ? url.href.replace(/\/+$/, "") : url.href;
}

export function defaultSiteUrls(input: string) {
  try {
    const url = new URL(keychainUrl(input));
    const base = (url.origin + url.pathname).replace(/\/+$/, "");
    return { apiUrl: base.endsWith("/v1") ? base : base + "/v1", topupUrl: url.origin + "/topup" };
  } catch {
    return { apiUrl: "", topupUrl: "" };
  }
}

export function shouldConfirmPresetKey(entry: KeychainEntry | undefined, priorKey: string, newKey: string) {
  return Boolean(entry?.presetId && newKey.trim() && newKey.trim() !== priorKey);
}
