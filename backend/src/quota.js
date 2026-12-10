import { spawn } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const COOLDOWN = 5 * 60_000;
const OBSERVED_LIMIT_DAYS = 90;
const PACIFIC = "America/Los_Angeles";
const pacificDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: PACIFIC, year: "numeric", month: "2-digit", day: "2-digit",
});
const pacificHour = new Intl.DateTimeFormat("en-GB", {
  timeZone: PACIFIC, hour: "2-digit", hourCycle: "h23",
});

function pacificMidnight(utcDate) {
  // 08:00 UTC is either midnight or 01:00 on that date in Los Angeles.
  const estimate = utcDate + 8 * HOUR;
  return estimate - Number(pacificHour.format(estimate)) * HOUR;
}

function pacificTodayUtc(now) {
  const parts = Object.fromEntries(pacificDate.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

export function quotaDays(now, count = 7) {
  const today = pacificTodayUtc(now);
  return Array.from({ length: count }, (_, i) => {
    const date = today + (i - count + 1) * DAY;
    return {
      date: new Date(date).toISOString().slice(0, 10),
      startsAt: pacificMidnight(date),
      resetAt: pacificMidnight(date + DAY),
    };
  });
}

function retryDelay(error) {
  if (typeof error !== "string") return null;
  // Google RetryInfo, Retry-After, and messages such as "Please retry in 30.5s".
  const match = error.match(
    /\bretry(?:[-_ ]?after(?:[-_ ]?seconds)?|[-_ ]?delay|[-_ ]?(?:in|seconds|secs?))["']?\s*[:=]?\s*["']?(\d+(?:\.\d+)?)(?:\s*(ms|m(?:in(?:ute)?s?)?|h(?:ours?)?|s(?:ec(?:ond)?s?)?))?\b/i,
  );
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const scale = unit === "ms" ? 1 : unit?.startsWith("m") ? 60_000 : unit?.startsWith("h") ? HOUR : 1000;
  const delay = Number(match[1]) * scale;
  return Number.isSafeInteger(Math.ceil(delay)) ? Math.ceil(delay) : null;
}

export function accountModelStatus(usage, now, unavailable = false) {
  if (usage?.last?.state === "limited" && now - usage.last.time < COOLDOWN) {
    const { time, error } = usage.last;
    return {
      status: "cooldown",
      cooldownUntil: time + COOLDOWN,
      retryAt: time + (retryDelay(error) ?? COOLDOWN),
    };
  }
  if (usage?.unrecoveredLimit) return { status: "exhausted" };
  return { status: unavailable ? "unavailable" : "available" };
}

async function readRuntimeAccounts(path) {
  try {
    const state = JSON.parse(await readFile(path, "utf8"));
    const accounts = state?.accounts ?? state?.accountStates ?? state?.account_states ?? state;
    const entries = Array.isArray(accounts)
      ? accounts.map((account) => [account?.account ?? account?.email ?? account?.name ?? account?.id, account])
      : Object.entries(accounts ?? {});
    return new Map(entries.filter(([name, info]) => typeof name === "string" && info && typeof info === "object")
      .map(([name, info]) => {
        const tier = info.tier ?? info.level ?? info.accountTier ?? info.account_tier;
        const models = info.availableModels ?? info.available_models;
        const count = info.availableModelCount ?? info.availableModelsCount ?? info.available_model_count ??
          info.available_models_count ?? (Array.isArray(models) ? new Set(models).size : models);
        return [name, {
          ...(((typeof tier === "string" && tier.trim()) || Number.isFinite(tier)) && { tier }),
          ...(Number.isInteger(count) && count >= 0 && { availableModelCount: count }),
          unavailable: info.available === false || info.enabled === false,
        }];
      }));
  } catch {
    return new Map();
  }
}

function modelUsage() {
  return { requests: 0, tokens: 0, successes: 0, firstLimitedAt: null, accounts: new Map() };
}

function summarizeToday(db, day, now, model) {
  const totals = { requests: 0, tokens: 0 };
  const accounts = new Map();
  const models = new Map();
  const query = db.prepare(`
    SELECT time, account, model, state, total_tokens, error FROM requests
    WHERE time >= ? AND time <= ? ${model === undefined ? "" : "AND model = ?"}
    ORDER BY time, rowid
  `);
  for (const row of query.iterate(day.startsAt, now, ...(model === undefined ? [] : [model]))) {
    const tokens = Number(row.total_tokens) || 0;
    totals.requests++;
    totals.tokens += tokens;
    if (row.account) {
      if (!accounts.has(row.account)) accounts.set(row.account, { requests: 0, tokens: 0, models: new Set() });
      const account = accounts.get(row.account);
      account.requests++;
      account.tokens += tokens;
      if (row.model) account.models.add(row.model);
    }
    if (!row.model) continue;
    if (!models.has(row.model)) models.set(row.model, modelUsage());
    const usage = models.get(row.model);
    usage.requests++;
    usage.tokens += tokens;
    if (row.state === "completed") usage.successes++;
    if (row.state === "limited") usage.firstLimitedAt ??= row.time;
    if (!row.account) continue;
    if (!usage.accounts.has(row.account)) usage.accounts.set(row.account, { requests: 0, successes: 0, unrecoveredLimit: false });
    const pair = usage.accounts.get(row.account);
    pair.requests++;
    pair.last = row;
    if (row.state === "limited") pair.unrecoveredLimit = true;
    if (row.state === "completed") {
      pair.successes++;
      pair.unrecoveredLimit = false;
    }
  }
  return { totals, accounts, models };
}

function median(values) {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

function observedLimits(db, day, now, model) {
  const history = new Map();
  const sinceAt = pacificMidnight(pacificTodayUtc(now) - OBSERVED_LIMIT_DAYS * DAY);
  const query = db.prepare(`
    SELECT time, model, account, state FROM requests
    WHERE time >= ? AND time <= ? AND account IS NOT NULL AND account != '' AND state IN ('completed', 'limited')
    AND ${model === undefined
      ? "model IN (SELECT DISTINCT model FROM requests WHERE time >= ? AND time <= ? AND model != '')"
      : "model = ?"}
    ORDER BY time, rowid
  `);
  const args = model === undefined ? [sinceAt, now, day.startsAt, now] : [sinceAt, now, model];
  let rowDay;
  for (const row of query.iterate(...args)) {
    if (!rowDay || row.time >= rowDay.resetAt) [rowDay] = quotaDays(row.time, 1);
    if (!history.has(row.model)) history.set(row.model, new Map());
    const accounts = history.get(row.model);
    if (!accounts.has(row.account)) accounts.set(row.account, { recent: [] });
    const pair = accounts.get(row.account);
    if (pair.day !== rowDay.startsAt) {
      pair.day = rowDay.startsAt;
      pair.successes = 0;
      pair.limited = false;
    }
    if (row.state === "completed") pair.successes++;
    else if (!pair.limited) {
      pair.limited = true;
      pair.recent.push(pair.successes);
      if (pair.recent.length > 3) pair.recent.shift();
    }
  }
  return history;
}

function projectPair(account, usage, history, now, runtime) {
  return {
    account, requests: usage?.requests ?? 0, successes: usage?.successes ?? 0,
    observedLimit: median(history?.recent),
    ...accountModelStatus(usage, now, runtime?.unavailable),
  };
}

function modelHistory(db, days, now, model) {
  const result = days.map(({ date }) => ({ date, requests: 0, hitLimit: false }));
  let i = 0;
  const query = db.prepare(`
    SELECT time, state FROM requests WHERE model = ? AND time >= ? AND time <= ? ORDER BY time
  `);
  for (const row of query.iterate(model, days[0].startsAt, now)) {
    while (row.time >= days[i].resetAt) i++;
    result[i].requests++;
    if (row.state === "limited") result[i].hitLimit = true;
  }
  return result;
}

export async function readAiStudioQuota({
  model, now = Date.now(),
  dbPath = process.env.AISTUDIO_REQUESTS_DB || "/root/aistudio2api/runtime/requests.db",
  statePath = process.env.AISTUDIO_RUNTIME_STATE || "/root/aistudio2api/runtime/runtime-state.json",
} = {}) {
  const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
  if (!DatabaseSync) return { available: false, reason: "读取请求记录需要 Node.js 22 的 SQLite 支持" };

  const runtime = await readRuntimeAccounts(statePath);
  let db;
  let inTx = false;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
    db.exec("BEGIN");
    inTx = true;
    const days = quotaDays(now);
    const today = days.at(-1);
    const { date, startsAt, resetAt } = today;
    const timing = { date, startsAt, resetAt, remainingMs: resetAt - now };
    const accounts = db.prepare(`
      SELECT account, MAX(time) AS lastRequestAt FROM requests
      WHERE time <= ? AND account IS NOT NULL AND account != ''
      GROUP BY account ORDER BY account
    `).all(now);
    const stats = summarizeToday(db, today, now, model);
    const history = observedLimits(db, today, now, model);

    if (model !== undefined) {
      if (!db.prepare("SELECT 1 FROM requests WHERE model = ? AND time <= ? LIMIT 1").get(model, now)) return null;
      const usage = stats.models.get(model) ?? modelUsage();
      return {
        available: true, ...timing, model, requests: usage.requests, tokens: usage.tokens,
        successRate: usage.requests ? usage.successes / usage.requests : null,
        firstLimitedAt: usage.firstLimitedAt,
        accounts: accounts.map(({ account }) => projectPair(account, usage.accounts.get(account),
          history.get(model)?.get(account), now, runtime.get(account))),
        days: modelHistory(db, days, now, model),
      };
    }

    const usable = new Set();
    const models = [...stats.models].map(([model, usage]) => ({
      model, requests: usage.requests,
      accounts: accounts.map(({ account }) => {
        const pair = projectPair(account, usage.accounts.get(account), history.get(model)?.get(account), now, runtime.get(account));
        if (pair.status === "available") usable.add(account);
        return pair;
      }),
    })).sort((a, b) => b.requests - a.requests || a.model.localeCompare(b.model));
    const { count } = db.prepare("SELECT COUNT(DISTINCT model) AS count FROM requests WHERE time <= ? AND model != ''").get(now);
    return {
      available: true, ...timing, ...stats.totals,
      accountCount: accounts.length,
      availableAccountCount: models.length ? usable.size : accounts.filter(({ account }) => !runtime.get(account)?.unavailable).length,
      accounts: accounts.map(({ account, lastRequestAt }) => {
        const usage = stats.accounts.get(account);
        const { tier, availableModelCount } = runtime.get(account) ?? {};
        return {
          account, lastRequestAt, requests: usage?.requests ?? 0, tokens: usage?.tokens ?? 0,
          modelsUsed: usage?.models.size ?? 0, tier, availableModelCount,
        };
      }),
      models, unusedModelCount: count - models.length,
    };
  } catch {
    return { available: false, reason: "无法打开或读取 AIStudio2API 请求数据库" };
  } finally {
    if (inTx) {
      try { db?.exec("ROLLBACK"); } catch {}
    }
    try { db?.close(); } catch {}
  }
}

const DEFAULT_HOMES = [
  { label: "echo 聊天用", home: "/root/.codex" },
  { label: "主号", home: "/home/agent/.codex" },
  { label: "副号", home: "/home/agent/.codex-b" },
];
const DEFAULT_PROXY = "socks5h://127.0.0.1:7890";
const DEFAULT_NO_PROXY = "127.0.0.1,localhost,::1";
const ALLOWED_CODEX_ENV = new Set([
  "PATH", "HOME", "USER", "LANG", "LC_ALL", "TZ", "TERM", "NODE_EXTRA_CA_CERTS",
]);
const hours = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

function buildCodexEnv(env, codexHome, proxy) {
  const childEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (ALLOWED_CODEX_ENV.has(key) || key.startsWith("SSL_CERT_")) childEnv[key] = value;
  }
  return {
    ...childEnv,
    CODEX_HOME: codexHome,
    ALL_PROXY: proxy, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: DEFAULT_NO_PROXY,
    all_proxy: proxy, https_proxy: proxy, http_proxy: proxy, no_proxy: DEFAULT_NO_PROXY,
  };
}

function terminateSubprocess(proc, { detached, kill }) {
  if (!proc) return;
  if (detached && Number.isInteger(proc.pid) && proc.pid > 0) {
    try {
      kill(-proc.pid, "SIGKILL");
      return;
    } catch {
      // Fallback to direct child kill when process group is gone or pid is mocked.
    }
  }
  try { proc.kill("SIGKILL"); } catch {}
}

function parseHomes(homes) {
  return homes.split(",").flatMap((entry) => {
    const split = entry.indexOf("=");
    if (split < 0) return [];
    const label = entry.slice(0, split).trim();
    const home = entry.slice(split + 1).trim();
    return label && home ? [{ label, home }] : [];
  });
}

function codexWindow(window) {
  if (!Number.isFinite(window?.usedPercent)) return null;
  const duration = window.windowDurationMins;
  const windowDurationMins = Number.isFinite(duration) && duration > 0 ? duration : null;
  return {
    name: duration === 300 ? "5 小时" : duration === 10080 ? "本周"
      : windowDurationMins === null ? "额度" : `${hours.format(duration / 60)} 小时`,
    usedPercent: Math.max(0, Math.min(100, window.usedPercent)),
    windowDurationMins,
    resetsAt: Number.isFinite(window.resetsAt) && window.resetsAt > 0 ? window.resetsAt : null,
  };
}

function protocolValue(value) {
  return typeof value === "string" && /^[A-Za-z][A-Za-z_0-9]{0,63}$/.test(value) ? value : null;
}

function parseCodexLimits(result) {
  const limits = result?.rateLimits;
  if (!limits || typeof limits !== "object" || Array.isArray(limits)) throw new CodexQuotaError("Codex 未返回额度");
  return {
    rateLimits: { primary: codexWindow(limits.primary), secondary: codexWindow(limits.secondary) },
    planType: protocolValue(limits.planType),
    rateLimitReachedType: protocolValue(limits.rateLimitReachedType),
  };
}

class CodexQuotaError extends Error {}

function rpcError(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  if ([401, 403].includes(error?.code) || /\b(?:401|403|unauthorized|forbidden|not logged in)\b/i.test(message)) {
    return new CodexQuotaError("无法验证 Codex 登录，请检查账号登录状态和代理");
  }
  if (/\b(?:network|proxy|connection|dns|timeout)\b/i.test(message)) {
    return new CodexQuotaError("无法连接 Codex 服务，请检查代理");
  }
  return new CodexQuotaError("Codex 服务未能读取额度");
}

export async function runCodexQuota(home, {
  launch = spawn, kill = process.kill, env = process.env, proxy = env.CODEX_QUOTA_PROXY || DEFAULT_PROXY, timeoutMs = 15_000,
} = {}) {
  let authData;
  try {
    authData = await readFile(join(home, "auth.json"));
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      throw new CodexQuotaError("无法验证 Codex 登录，请检查账号登录状态和代理");
    }
    throw new CodexQuotaError("无法读取 Codex 登录凭据");
  }

  const tempHome = await mkdtemp(join(tmpdir(), "echo-codex-quota-"));
  const detached = process.platform !== "win32";
  let proc;
  let lines;
  let timer;
  try {
    await chmod(tempHome, 0o700);
    const tempAuth = join(tempHome, "auth.json");
    await writeFile(tempAuth, authData, { mode: 0o600 });
    await chmod(tempAuth, 0o600);

    const command = env.ECHO_CODEX_BIN || "codex";
    proc = launch(command, ["app-server"], {
      env: buildCodexEnv(env, tempHome, proxy),
      cwd: tempHome,
      detached,
      stdio: ["pipe", "pipe", "ignore"],
    });
    lines = createInterface({ input: proc.stdout });
    let pending;
    let id = 0;
    let quota;
    const timeoutSeconds = Math.round(timeoutMs / 1000);
    const stopped = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new CodexQuotaError(`读取超时（${timeoutSeconds} 秒）`)), timeoutMs);
      proc.once("error", (error) => reject(new CodexQuotaError(error.code === "ENOENT" ? "找不到 Codex 命令" : "无法启动 Codex")));
      proc.once("close", () => reject(new CodexQuotaError("Codex 提前退出")));
      proc.stdin.on("error", () => reject(new CodexQuotaError("无法向 Codex 发送请求")));
    });

    lines.on("line", (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (!pending || message?.id !== pending.id) return;
      const { resolve, reject } = pending;
      pending = undefined;
      if (message.error) reject(rpcError(message.error));
      else resolve(message.result);
    });

    function send(message) {
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    }
    function request(method, params = {}) {
      return new Promise((resolve, reject) => {
        pending = { id: ++id, resolve, reject };
        send({ id, method, params });
      });
    }
    async function query() {
      await request("initialize", { clientInfo: { name: "echo-quota", title: "额度", version: "1" }, capabilities: null });
      send({ method: "initialized" });
      quota = parseCodexLimits(await request("account/rateLimits/read"));
      if (!quota.planType) {
        const account = await request("account/read", { refreshToken: false });
        quota.planType = protocolValue(account?.account?.planType);
      }
      return quota;
    }

    try {
      return await Promise.race([query(), stopped]);
    } catch (error) {
      if (quota) return quota;
      throw error;
    }
  } finally {
    clearTimeout(timer);
    lines?.close();
    terminateSubprocess(proc, { detached, kill });
    await rm(tempHome, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
  }
}

export function createCodexQuotaReader({
  env = process.env, now = Date.now, runner = runCodexQuota,
} = {}) {
  let inFlight;
  let last;
  const homes = env.CODEX_QUOTA_HOMES === undefined ? DEFAULT_HOMES : parseHomes(env.CODEX_QUOTA_HOMES);

  async function read() {
    const accounts = await Promise.all(homes.map(async ({ label, home }) => {
      let info;
      try { info = await stat(home); } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
        return { label, available: false, reason: "无法访问 Codex 账号目录" };
      }
      if (!info.isDirectory()) return null;
      try {
        return { label, available: true, ...await runner(home, { env }) };
      } catch (error) {
        return { label, available: false, reason: error instanceof CodexQuotaError ? error.message : "无法读取 Codex 额度" };
      }
    }));
    return { accounts: accounts.filter(Boolean), checkedAt: now() };
  }

  return ({ fresh = false } = {}) => {
    if (inFlight) return inFlight;
    if (!fresh && last && now() - last.checkedAt < 30_000) return Promise.resolve(last);
    inFlight = read().then((result) => {
      last = result.accounts.length > 0 && result.accounts.every((account) => account.available)
        ? result
        : undefined;
      return result;
    }).finally(() => { inFlight = undefined; });
    return inFlight;
  };
}
