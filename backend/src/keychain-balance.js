import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";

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
  const host = hostname(url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      !host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      (!host.includes(".") && !isIP(host))) throw new Error("不允许查询此地址");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }]
    : await withDeadline(resolve(host, { all: true, verbatim: true }), signal);
  if (!addresses.length || addresses.some((address) => !publicAddress(address))) throw new Error("不允许查询此地址");
  return addresses[0];
}

function port(url) {
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

export function billingRedirect(url, location, origin) {
  const next = new URL(location, url);
  const upgrade = origin.protocol === "http:" && port(origin) === "80" && next.protocol === "https:" && port(next) === "443";
  if (hostname(next) !== hostname(origin) || !(upgrade || (next.protocol === origin.protocol && port(next) === port(origin))) ||
      (url.protocol === "https:" && next.protocol !== "https:")) throw new Error("不允许跳转至其他接口");
  return next;
}

const redirectStatus = new Set([301, 302, 303, 307, 308]);

function requestJson(url, apiKey, signal, target) {
  return new Promise((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = request(url, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal, agent: false, autoSelectFamily: false, family: target.family,
      // 保留域名用于 Host、SNI 和 TLS 校验，实际连接只使用已检查的地址。
      lookup: (_host, _options, done) => done(null, target.address, target.family),
    }, async (res) => {
      try {
        if (redirectStatus.has(res.statusCode) && res.headers.location) {
          res.destroy();
          resolve({ location: res.headers.location });
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.destroy();
          throw new Error("余额接口返回错误");
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of res) {
          size += chunk.length;
          if (size > 64 * 1024) throw new Error("余额响应过大");
          chunks.push(chunk);
        }
        resolve({ data: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
    req.end();
  });
}

async function readBilling(url, apiKey, signal) {
  const origin = new URL(url);
  let target = origin;
  for (let redirects = 0; ; redirects++) {
    const address = await resolvePublicTarget(target, signal);
    const { data, location } = await requestJson(target, apiKey, signal, address);
    if (!location) return data;
    if (redirects === 3) throw new Error("余额接口跳转过多");
    target = billingRedirect(target, location, origin);
  }
}

function numberField(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function parseBalance(subscription, usage) {
  const limit = numberField(subscription?.hard_limit_usd) ?? numberField(subscription?.system_hard_limit_usd);
  const centsUsed = numberField(usage?.total_usage);
  if (limit === undefined || centsUsed === undefined) return { supported: false };
  if (limit >= 1e8) return { supported: true, unlimited: true };
  return { supported: true, amount: limit - centsUsed / 100 };
}

export async function queryBalance(base, apiKey, { read = readBilling, now = new Date(), signal = AbortSignal.timeout(7800) } = {}) {
  const bases = /\/v1$/i.test(base) ? [base, base.slice(0, -3)] : [base];
  const day = now.toISOString().slice(0, 10);
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10);
  for (const url of bases) {
    if (signal.aborted) break;
    try {
      const billing = url + "/dashboard/billing";
      const [subscription, usage] = await Promise.allSettled([
        read(billing + "/subscription", apiKey, signal),
        read(`${billing}/usage?start_date=${day.slice(0, 8)}01&end_date=${end}`, apiKey, signal),
      ]);
      if (subscription.status === "fulfilled" && usage.status === "fulfilled") {
        const result = parseBalance(subscription.value, usage.value);
        if (result.supported) return result;
      }
    } catch {
      // 接口错误（包括超时）统一由界面回落到站内查询。
    }
  }
  return { supported: false };
}

export function balanceCache(query = queryBalance, now = Date.now) {
  const cache = new Map();
  return {
    read(entry, getSecret) {
      const previous = cache.get(entry.id);
      if (previous?.revision === entry.revision && previous.expires > now()) return previous.promise;
      const current = { revision: entry.revision, expires: Infinity };
      current.promise = Promise.resolve().then(async () => {
        const result = await query(entry.apiUrl, await getSecret(entry));
        return { ...result, checkedAt: now(), revision: entry.revision };
      }).then((result) => {
        current.expires = result.checkedAt + 60_000;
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
