import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, connect, isIP } from "node:net";
import { connect as connectTLS } from "node:tls";
import { SocksClient } from "socks";

const reasons = {
  unsupported: "站点不支持余额查询",
  network: "无法连接中转站",
  upstream: "站点余额接口暂时不可用",
  busy: "站点查询太频繁（429）",
  timeout: "查询超时",
  blocked: "站点访问被拦（403）",
  invalidKey: "API 密钥无效（401）",
  invalidAccount: "系统访问令牌或用户 ID 无效（401）",
  unsafe: "不允许查询此地址",
  redirect: "不允许跳转至其他接口",
  redirectLimit: "余额接口跳转过多",
  tooLarge: "余额响应过大",
  proxy: "余额查询代理配置无效",
};
const reasonOrder = Object.keys(reasons);
const queryTimeout = 12_000;

class BalanceError extends Error {
  constructor(reason) {
    super(reasons[reason]);
    this.reason = reason;
  }
}

const nonPublic = new BlockList();
for (const [base, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
]) nonPublic.addSubnet(base, prefix, "ipv4");
nonPublic.addAddress("168.63.129.16", "ipv4");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [base, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) {
  nonPublic.addSubnet(base, prefix, "ipv6");
}

function publicAddress({ address, family }) {
  if (family === 4) return !nonPublic.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !nonPublic.check(address, "ipv6");
}

function hostname(url) {
  return url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
}

function withDeadline(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function resolvePublicTarget(url, signal, resolve = lookup) {
  signal.throwIfAborted();
  const host = hostname(url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      !host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      (!host.includes(".") && !isIP(host))) throw new BalanceError("unsafe");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }]
    : await withDeadline(resolve(host, { all: true, verbatim: true }), signal);
  if (!addresses.length || addresses.some((address) => !publicAddress(address))) throw new BalanceError("unsafe");
  return addresses[0];
}

function port(url) {
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

export function billingRedirect(url, location, origin) {
  const next = new URL(location, url);
  const upgrade = origin.protocol === "http:" && port(origin) === "80" && next.protocol === "https:" && port(next) === "443";
  if (hostname(next) !== hostname(origin) || !(upgrade || (next.protocol === origin.protocol && port(next) === port(origin))) ||
      (url.protocol === "https:" && next.protocol !== "https:")) throw new BalanceError("redirect");
  return next;
}

const redirectStatus = new Set([301, 302, 303, 307, 308]);

export function balanceProxy(env = process.env) {
  const value = env.HTTPS_PROXY?.trim() || env.ALL_PROXY?.trim();
  if (!value) return;
  try {
    const url = new URL(value);
    const host = hostname(url);
    if (url.protocol !== "socks5h:" || !host || (url.pathname && url.pathname !== "/") || url.search || url.hash) {
      throw new BalanceError("proxy");
    }
    return {
      host, port: Number(url.port || 1080), type: 5,
      userId: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    };
  } catch {
    throw new BalanceError("proxy");
  }
}

export async function proxySocket(proxy, url, target, signal) {
  signal.throwIfAborted();
  const socket = connect({ host: proxy.host, port: proxy.port });
  const abort = () => socket.destroy();
  signal.addEventListener("abort", abort, { once: true });
  try {
    await once(socket, "connect", { signal });
    await SocksClient.createConnection({
      proxy, command: "connect", existing_socket: socket, timeout: queryTimeout,
      // 本地已校验域名解析为公网地址；交给代理的是域名（socks5h），
      // 线上 mihomo 按域名分流，直接给 IP 会被重置连接。
      destination: { host: hostname(url) || target?.address, port: Number(port(url)) },
    });
    signal.throwIfAborted();
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

function statusReason(status, userId) {
  if (status === 401) return userId ? "invalidAccount" : "invalidKey";
  if (status === 403) return "blocked";
  if (status === 429) return "busy";
  return status >= 500 ? "upstream" : "unsupported";
}

async function requestJson(url, apiKey, signal, target, proxy, userId) {
  const socket = proxy ? await proxySocket(proxy, url, target, signal) : undefined;
  const secure = url.protocol === "https:";
  const host = hostname(url);
  const connection = socket ? {
    defaultPort: secure ? 443 : 80,
    createConnection: () => secure ? connectTLS({ socket, host, ...(isIP(host) ? {} : { servername: host }) }) : socket,
  } : {
    agent: false, autoSelectFamily: false, family: target.family,
    lookup: (_host, _options, done) => done(null, target.address, target.family),
  };
  try {
    signal.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const request = secure ? httpsRequest : httpRequest;
      const req = request(url, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json", ...(userId && { "New-Api-User": userId }) },
        signal, ...connection,
      }, async (res) => {
        try {
          if (redirectStatus.has(res.statusCode) && res.headers.location) {
            res.destroy();
            resolve({ location: res.headers.location });
            return;
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            res.destroy();
            throw new BalanceError(statusReason(res.statusCode, userId));
          }
          const chunks = [];
          let size = 0;
          for await (const chunk of res) {
            size += chunk.length;
            if (size > 64 * 1024) throw new BalanceError("tooLarge");
            chunks.push(chunk);
          }
          resolve({ data: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch (error) {
          reject(error instanceof SyntaxError ? new BalanceError("unsupported") : error);
        }
      });
      req.on("error", reject);
      req.end();
    });
  } finally {
    socket?.destroy();
  }
}

export async function readBilling(url, apiKey, signal, userId, { resolve = lookup, proxy = balanceProxy() } = {}) {
  const origin = new URL(url);
  let target = origin;
  for (let redirects = 0; ; redirects++) {
    const address = await resolvePublicTarget(target, signal, resolve);
    const { data, location } = await requestJson(target, apiKey, signal, address, proxy, userId);
    if (!location) return data;
    if (redirects === 3) throw new BalanceError("redirectLimit");
    target = billingRedirect(target, location, origin);
  }
}

function numberField(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function parseBalance(subscription, usage) {
  const limit = numberField(subscription?.hard_limit_usd) ?? numberField(subscription?.system_hard_limit_usd);
  const centsUsed = numberField(usage?.total_usage);
  if (limit >= 1e8) return { supported: true, source: "billing", unlimited: true };
  if (limit === undefined || centsUsed === undefined) return;
  return { supported: true, source: "billing", amount: limit - centsUsed / 100 };
}

function parseQuota(response, source) {
  if (response?.code === false || response?.success === false) return;
  const data = response?.data;
  if (source === "token" && data?.unlimited_quota === true) return { supported: true, source, unlimited: true };
  const quota = source === "account" ? data?.quota : data?.total_available;
  if (typeof quota === "number" && Number.isFinite(quota)) return { supported: true, source, amount: quota / 500_000 };
}

/** Sub2API：GET /api/v1/auth/me → { code: 0, data: { balance: 美元 } } */
export function parseSub2Api(response) {
  if (response?.code !== 0) return;
  const balance = response?.data?.balance;
  if (typeof balance === "number" && Number.isFinite(balance)) return { supported: true, source: "account", amount: balance };
}

export async function queryBalance(base, apiKey, { account, read = readBilling, now = new Date(), signal = AbortSignal.timeout(queryTimeout) } = {}) {
  const site = base.replace(/\/v1$/i, "");
  const bases = site === base ? [base] : [base, site];
  let failure = "unsupported";
  let accountReason;
  function remember(reason) {
    if (reasonOrder.indexOf(reason) > reasonOrder.indexOf(failure)) failure = reason;
  }

  async function get(url, key, phase, userId) {
    try {
      phase.throwIfAborted();
      return await withDeadline(read(url, key, phase, userId), phase);
    } catch (error) {
      const reason = phase.aborted ? "timeout" : error instanceof BalanceError ? error.reason : "network";
      if (userId) accountReason = reasons[reason];
      remember(reason);
    }
  }

  async function attempt(duration, run) {
    const phase = new AbortController();
    const abort = () => phase.abort();
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, duration);
    try {
      return await run(phase.signal);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }

  if (account) {
    // New API（/api/user/self + New-Api-User）和 Sub2API（/api/v1/auth/me，只认令牌）同时试，谁先认出来用谁
    const result = await attempt(3000, async (phase) => {
      const [newApi, sub2api] = await Promise.all([
        get(site + "/api/user/self", account.accessToken, phase, account.userId),
        get(site + "/api/v1/auth/me", account.accessToken, phase, account.userId),
      ]);
      return parseQuota(newApi, "account") ?? parseSub2Api(sub2api);
    });
    if (result) return result;
    accountReason ??= reasons.unsupported;
  }

  const token = await attempt(3000, async (phase) =>
    parseQuota(await get(site + "/api/usage/token/", apiKey, phase), "token"));
  if (token) return accountReason ? { ...token, accountReason } : token;

  const day = now.toISOString().slice(0, 10);
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10);
  for (const url of bases) {
    if (signal.aborted) break;
    const billing = url + "/dashboard/billing";
    const result = await attempt(url === site ? queryTimeout : 3000, async (phase) => {
      const [subscription, usage] = await Promise.all([
        get(billing + "/subscription", apiKey, phase),
        get(`${billing}/usage?start_date=${day.slice(0, 8)}01&end_date=${end}`, apiKey, phase),
      ]);
      return parseBalance(subscription, usage);
    });
    if (result) return accountReason ? { ...result, accountReason } : result;
  }
  if (signal.aborted) remember("timeout");
  return { supported: false, reason: reasons[failure] };
}

export function balanceCache(query = queryBalance, now = Date.now) {
  const cache = new Map();
  return {
    read(entry, getSecret, getAccount) {
      const previous = cache.get(entry.id);
      if (previous?.revision === entry.revision && previous.expires > now()) return previous.promise;
      const current = { revision: entry.revision, expires: Infinity };
      current.promise = Promise.resolve().then(async () => {
        const [apiKey, account] = await Promise.all([getSecret(entry), getAccount?.(entry)]);
        const result = await query(entry.apiUrl, apiKey, { account });
        return { ...result, checkedAt: now(), revision: entry.revision };
      }).then((result) => {
        current.expires = result.checkedAt + (result.supported ? 60_000 : 20_000);
        return result;
      }, (error) => {
        if (cache.get(entry.id) === current) cache.delete(entry.id);
        throw error;
      });
      cache.set(entry.id, current);
      return current.promise;
    },
    clear(id) { cache.delete(id); },
  };
}
