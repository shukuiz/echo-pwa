import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readdirSync, statSync } from "node:fs";
import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import { accountModelStatus, createCodexQuotaReader, quotaDays, readAiStudioQuota, runCodexQuota } from "../src/quota.js";
import quotaRoute from "../src/routes/quota.js";

const time = Date.parse;
const minute = 60_000;
const hour = 60 * minute;
const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
const sqliteTest = DatabaseSync ? test : test.skip;

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "echo-quota-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function tempCodexHome(t, { auth = '{"tokens":{"access_token":"fixture"}}' } = {}) {
  const dir = await temp(t);
  await writeFile(join(dir, "config.toml"), 'model = "gpt-5"\n');
  await writeFile(join(dir, "state_5.sqlite"), "untouched");
  if (auth !== null) await writeFile(join(dir, "auth.json"), auth, { mode: 0o644 });
  return dir;
}

function fixtureDb(path, rows) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE requests (
      time INTEGER, model TEXT, account TEXT, status INTEGER, state TEXT, total_tokens INTEGER, error TEXT
    )`);
    const insert = db.prepare("INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const { at, model = "gemini/pro", account = "alpha", state = "completed", tokens = 0, error = null } of rows) {
      insert.run(typeof at === "string" ? time(at) : at, model, account, state === "completed" ? 200 : 429, state, tokens, error);
    }
  } finally {
    db.close();
  }
}

test("AI Studio days begin exactly at Pacific midnight in winter and summer", () => {
  for (const [day, utcHour] of [["2026-01-21", "08"], ["2026-07-21", "07"]]) {
    const midnight = time(`${day}T${utcHour}:00:00Z`);
    const [previous] = quotaDays(midnight - 1, 1);
    const [current] = quotaDays(midnight, 1);
    assert.equal(previous.resetAt, midnight);
    assert.equal(current.startsAt, midnight);
    assert.equal(current.date, day);
    assert.equal(current.resetAt - midnight, 24 * hour);
  }
});

test("the spring and autumn clock changes create 23-hour and 25-hour quota days", () => {
  const [spring] = quotaDays(time("2026-03-08T18:00:00Z"), 1);
  assert.deepEqual(spring, {
    date: "2026-03-08", startsAt: time("2026-03-08T08:00:00Z"), resetAt: time("2026-03-09T07:00:00Z"),
  });
  const [autumn] = quotaDays(time("2026-11-01T18:00:00Z"), 1);
  assert.deepEqual(autumn, {
    date: "2026-11-01", startsAt: time("2026-11-01T07:00:00Z"), resetAt: time("2026-11-02T08:00:00Z"),
  });
});

test("AI Studio prioritizes recent limits, parses retries and distinguishes failed retries from success", () => {
  const now = time("2026-12-10T12:00:00Z");
  const last = { state: "limited", time: now - minute };
  assert.deepEqual(accountModelStatus({ last, unrecoveredLimit: true }, now), {
    status: "cooldown", cooldownUntil: now + 4 * minute, retryAt: now + 4 * minute,
  });
  for (const err of ['{"retryDelay":"120.5s"}', "retry after 120.5 seconds", "Please retry in 120.5s",
    "Retry-After: 120.5", '{"retry_after_seconds":120.5}']) {
    const status = accountModelStatus({ last: { ...last, error: err }, unrecoveredLimit: true }, now);
    assert.equal(status.retryAt, now + 60_500);
  }
  assert.equal(accountModelStatus({ last: { ...last, error: "retry in 2m" }, unrecoveredLimit: true }, now).retryAt, now + minute);
  assert.equal(accountModelStatus({ last: { ...last, error: "retry in 2 minutes" }, unrecoveredLimit: true }, now).retryAt, now + minute);
  assert.equal(accountModelStatus({ last: { ...last, error: "retry in 500ms" }, unrecoveredLimit: true }, now).retryAt, last.time + 500);
  assert.equal(accountModelStatus({ last: { ...last, error: "retry in 1 hour" }, unrecoveredLimit: true }, now).retryAt, last.time + hour);
  assert.equal(accountModelStatus({ last: { ...last, error: "retry in 30 max" }, unrecoveredLimit: true }, now).retryAt, last.time + 30_000);
  assert.equal(accountModelStatus({ last: { ...last, error: "retry in 30max" }, unrecoveredLimit: true }, now).retryAt, now + 4 * minute);
  assert.deepEqual(accountModelStatus({ last, unrecoveredLimit: true }, now + 4 * minute), { status: "exhausted" });
  assert.deepEqual(accountModelStatus({ last: { ...last, state: "failed" }, unrecoveredLimit: true }, now), { status: "exhausted" });
  assert.deepEqual(accountModelStatus({ last: { ...last, state: "completed" }, unrecoveredLimit: false }, now), { status: "available" });
  assert.deepEqual(accountModelStatus(undefined, now), { status: "available" });
  assert.deepEqual(accountModelStatus(undefined, now, true), { status: "unavailable" });
});

sqliteTest("AI Studio reads current totals, runtime metadata and the median of each pair's last 3 first limits", async (t) => {
  const dir = await temp(t);
  const dbPath = join(dir, "requests.db");
  const statePath = join(dir, "runtime-state.json");
  const dates = [];
  for (const [date, successes] of [["01", 99], ["04", 4], ["06", 8], ["10", 6]]) {
    const at = time(`2026-12-${date}T08:00:00Z`);
    dates.push(...Array.from({ length: successes }, (_, i) => ({ at: at + i, tokens: 2 })));
    dates.push({ at: at + 100, state: "failed" }, { at: at + 200, state: "limited" },
      { at: at + 300, state: "completed", tokens: 3 }, { at: at + 400, state: "limited" });
  }
  fixtureDb(dbPath, [
    ...dates,
    { at: "2026-12-09T15:00:00Z", account: "old", model: "unused" },
    { at: "2026-12-10T07:59:59Z", account: "past", state: "limited" },
    { at: "2026-12-10T08:30:00Z", state: "cancelled" },
    { at: "2026-12-10T09:00:00Z", model: "flash", tokens: 5 },
    { at: "2026-12-10T09:30:00Z", model: "flash", account: "zero", state: "limited" },
    { at: "2026-12-10T09:30:01Z", model: "flash", account: "zero", state: "failed" },
    { at: "2026-12-10T11:58:00Z", account: "beta", state: "limited", error: "Please retry in 180s" },
  ]);
  await writeFile(statePath, JSON.stringify({ accounts: [
    { email: "alpha", tier: "Paid", availableModels: ["gemini/pro", "flash"], access_token: "fixture-secret" },
    { account: "old", level: 0, availableModelCount: 0, enabled: false },
    { account: "unseen", availableModelCount: 12 },
  ] }));
  const before = await readFile(dbPath);
  const options = { dbPath, statePath, now: time("2026-12-10T12:00:00Z") };
  const overview = await readAiStudioQuota(options);
  assert.equal(overview.available, true);
  assert.equal(overview.date, "2026-12-10");
  assert.equal(overview.resetAt, time("2026-12-11T08:00:00Z"));
  assert.equal(overview.remainingMs, 20 * hour);
  assert.equal(overview.requests, 15);
  assert.equal(overview.tokens, 20);
  assert.equal(overview.accountCount, 5);
  assert.equal(overview.availableAccountCount, 4);
  assert.equal(overview.unusedModelCount, 1);
  assert.deepEqual(overview.models.map(({ model }) => model), ["gemini/pro", "flash"]);
  assert.deepEqual(overview.accounts[0], {
    account: "alpha", requests: 12, tokens: 20, modelsUsed: 2, availableModelCount: 2, tier: "Paid", lastRequestAt: time("2026-12-10T09:00:00Z"),
  });
  const old = overview.accounts.find(({ account }) => account === "old");
  assert.equal(old.requests, 0);
  assert.equal(old.lastRequestAt, time("2026-12-09T15:00:00Z"));
  assert.equal(old.tier, 0);
  assert.equal(overview.accounts.find(({ account }) => account === "unseen"), undefined);
  assert.doesNotMatch(JSON.stringify(overview), /fixture-secret|unused"/);

  const [alpha, beta, oldPair, past] = overview.models[0].accounts;
  assert.deepEqual(alpha, { account: "alpha", requests: 11, successes: 7, status: "exhausted", observedLimit: 6 });
  assert.deepEqual(beta, {
    account: "beta", requests: 1, successes: 0, status: "cooldown", observedLimit: 0,
    cooldownUntil: options.now + 3 * minute, retryAt: options.now + minute,
  });
  assert.equal(oldPair.status, "unavailable");
  assert.equal(past.status, "available");
  assert.equal(past.observedLimit, 0);
  assert.equal(overview.models[1].accounts[0].observedLimit, null);
  assert.equal(overview.models[1].accounts.at(-1).status, "exhausted");

  const model = await readAiStudioQuota({ ...options, model: "gemini/pro" });
  assert.equal(model.available, true);
  assert.equal(model.requests, 12);
  assert.equal(model.tokens, 15);
  assert.equal(model.successRate, 7 / 12);
  assert.equal(model.firstLimitedAt, time("2026-12-10T08:00:00Z") + 200);
  assert.deepEqual(model.accounts, overview.models[0].accounts);
  assert.deepEqual(model.days.map(({ requests, hitLimit }) => [requests, hitLimit]),
    [[8, true], [0, false], [12, true], [0, false], [0, false], [1, true], [12, true]]);
  assert.equal(await readAiStudioQuota({ ...options, model: "unseen" }), null);
  assert.deepEqual(await readFile(dbPath), before, "the reader does not alter the database");
});

sqliteTest("AI Studio returns an unavailable result for missing and malformed databases", async (t) => {
  const dir = await temp(t);
  const dbPath = join(dir, "requests.db");
  const statePath = join(dir, "runtime-state.json");
  for (const model of [undefined, "gemini/pro"]) {
    const result = await readAiStudioQuota({ dbPath, statePath, model });
    assert.equal(result.available, false);
    assert.match(result.reason, /AIStudio2API/);
  }
  await assert.rejects(readFile(dbPath), { code: "ENOENT" });
  await writeFile(dbPath, "invalid sqlite");
  assert.equal((await readAiStudioQuota({ dbPath, statePath })).available, false);
});

sqliteTest("unreadable runtime state leaves account metadata absent and recovers on the next read", async (t) => {
  const dir = await temp(t);
  const dbPath = join(dir, "requests.db");
  const statePath = join(dir, "runtime-state.json");
  const options = { dbPath, statePath, now: time("2026-12-10T12:00:00Z") };
  fixtureDb(dbPath, [{ at: "2026-12-09T11:00:00Z" }]);
  await writeFile(statePath, "invalid JSON");
  const before = await readAiStudioQuota(options);
  assert.equal(before.requests, 0);
  assert.equal(before.availableAccountCount, 1);
  assert.equal(before.accounts[0].tier, undefined);
  assert.equal(before.accounts[0].availableModelCount, undefined);
  await writeFile(statePath, JSON.stringify({ accounts: { alpha: { tier: "Free", available_model_count: 3 } } }));
  const after = await readAiStudioQuota(options);
  assert.equal(after.accounts[0].tier, "Free");
  assert.equal(after.accounts[0].availableModelCount, 3);
});

sqliteTest("AI Studio ignores observed limit history older than 90 days and reads WAL databases cleanly", async (t) => {
  const dir = await temp(t);
  const dbPath = join(dir, "requests.db");
  const statePath = join(dir, "runtime-state.json");
  const now = time("2026-12-10T12:00:00Z");
  const oldDay = time("2026-09-09T10:00:00Z"); // > 90 days ago
  const withinDay = time("2026-09-12T10:00:00Z"); // within 90 days
  const today = time("2026-12-10T09:00:00Z");
  fixtureDb(dbPath, [
    // >90 days ago: 50 successes then limited (must be ignored)
    ...Array.from({ length: 50 }, (_, i) => ({ at: oldDay + i, account: "alpha" })),
    { at: oldDay + 100, account: "alpha", state: "limited" },
    // >90 days ago only for beta (observedLimit must be null)
    { at: oldDay + 10, account: "beta", state: "completed" },
    { at: oldDay + 20, account: "beta", state: "limited" },
    // within 90 days: 5 successes then limited for alpha
    ...Array.from({ length: 5 }, (_, i) => ({ at: withinDay + i, account: "alpha" })),
    { at: withinDay + 100, account: "alpha", state: "limited" },
    // today activity so gemini/pro shows up in overview
    { at: today, account: "alpha", state: "completed" },
  ]);
  const walDb = new DatabaseSync(dbPath);
  t.after(() => walDb.close());
  walDb.exec("PRAGMA journal_mode=WAL");
  walDb.prepare("INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    today + 10, "gemini/pro", "beta", 200, "completed", 10, null,
  );

  const overview = await readAiStudioQuota({ dbPath, statePath, now });
  assert.equal(overview.available, true);
  const alpha = overview.models[0].accounts.find(({ account }) => account === "alpha");
  const beta = overview.models[0].accounts.find(({ account }) => account === "beta");
  assert.equal(alpha.observedLimit, 5);
  assert.equal(beta.observedLimit, null);
});

function mockChild(handle, { pid } = {}) {
  const child = new EventEmitter();
  if (pid !== undefined) child.pid = pid;
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  const kills = [];
  child.kill = (signal) => {
    kills.push(signal);
    child.stdout.end();
    child.stdin.destroy();
    queueMicrotask(() => child.emit("close", null, signal));
    return true;
  };
  child.stdin.on("data", (line) => {
    const request = JSON.parse(line);
    queueMicrotask(() => {
      const response = handle(request);
      if (!response) return;
      child.stdout.write("unrelated output\n");
      child.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "account/rateLimits/updated" }) + "\n");
      const json = JSON.stringify({ jsonrpc: "2.0", id: request.id, ...response });
      child.stdout.write(json.slice(0, 20));
      child.stdout.write(json.slice(20) + "\n");
    });
  });
  return { child, kills };
}

test("Codex isolates auth.json in a 0700/0600 temp CODEX_HOME, uses env whitelist, kills process group and cleans up", async (t) => {
  const home = await tempCodexHome(t);
  const methods = [];
  const groupKills = [];
  let observedTempHome;
  let observedTempMode;
  let observedAuthMode;
  let observedFiles;
  const { child, kills } = mockChild((request) => {
    methods.push(request.method);
    if (request.method === "initialize") {
      assert.equal(request.params.clientInfo.name, "echo-quota");
      return { result: {} };
    }
    if (request.method === "initialized") {
      assert.equal(request.id, undefined);
      return null;
    }
    if (request.method === "account/rateLimits/read") return { result: { rateLimits: {
      primary: { usedPercent: 22.5, windowDurationMins: 300, resetsAt: 1000 },
      secondary: { usedPercent: 102, windowDurationMins: 10080, resetsAt: 2000 },
      rateLimitReachedType: "weeklyLimit", refreshToken: "not-for-client",
    } } };
    assert.equal(request.params.refreshToken, false);
    return { result: { account: { planType: "plus", email: "test@example.invalid", token: "not-for-client" } } };
  }, { pid: 42424 });

  const result = await runCodexQuota(home, {
    env: {
      PATH: "/usr/bin", HOME: "/root", USER: "root", LANG: "C.UTF-8", LC_ALL: "C.UTF-8",
      TZ: "UTC", TERM: "xterm", SSL_CERT_FILE: "/etc/ssl/cert.pem", NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
      ECHO_CODEX_BIN: "/opt/bin/codex",
      CODEX_QUOTA_PROXY: "socks5h://127.0.0.1:1234", NO_PROXY: "old",
      OPENAI_API_KEY: "other-account-key", CODEX_API_KEY: "codex-secret",
      ECHO_AUTH_PASSWORD: "echo-fixture-secret", ECHO_KEYCHAIN_KEY: "keychain-secret",
      ECHO_SEREIN_TOKEN: "serein-secret", ECHO_SEREIN_TOKEN_FILE: "/secret/file",
      ECHO_CODEX_SEREIN_TOKEN_FILE: "/secret/codex-file", SEREIN_MCP_TOKEN: "mcp-secret",
      UNRELATED_SECRET: "should-not-leak",
    },
    kill(pid, signal) {
      groupKills.push([pid, signal]);
    },
    launch(command, args, { env, cwd, detached }) {
      assert.equal(command, "/opt/bin/codex");
      assert.deepEqual(args, ["app-server"]);
      assert.notEqual(env.CODEX_HOME, home);
      assert.equal(cwd, env.CODEX_HOME);
      assert.equal(detached, process.platform !== "win32");
      observedTempHome = env.CODEX_HOME;
      for (const key of ["ALL_PROXY", "HTTPS_PROXY", "HTTP_PROXY", "all_proxy", "https_proxy", "http_proxy"]) {
        assert.equal(env[key], "socks5h://127.0.0.1:1234");
      }
      assert.equal(env.NO_PROXY, "127.0.0.1,localhost,::1");
      assert.equal(env.no_proxy, "127.0.0.1,localhost,::1");
      for (const allowed of ["PATH", "HOME", "USER", "LANG", "LC_ALL", "TZ", "TERM", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]) {
        assert.ok(env[allowed], `${allowed} should be kept in whitelist`);
      }
      for (const blocked of [
        "OPENAI_API_KEY", "CODEX_API_KEY", "ECHO_AUTH_PASSWORD", "ECHO_KEYCHAIN_KEY",
        "ECHO_SEREIN_TOKEN", "ECHO_SEREIN_TOKEN_FILE", "ECHO_CODEX_SEREIN_TOKEN_FILE",
        "SEREIN_MCP_TOKEN", "UNRELATED_SECRET", "ECHO_CODEX_BIN", "CODEX_QUOTA_PROXY",
      ]) {
        assert.equal(env[blocked], undefined, `${blocked} must not leak to subprocess`);
      }
      // Inspect isolated directory synchronously before cleanup runs
      observedTempMode = statSync(observedTempHome).mode & 0o777;
      observedAuthMode = statSync(join(observedTempHome, "auth.json")).mode & 0o777;
      observedFiles = readdirSync(observedTempHome);
      return child;
    },
  });
  assert.deepEqual(methods, ["initialize", "initialized", "account/rateLimits/read", "account/read"]);
  assert.deepEqual(result, {
    rateLimits: {
      primary: { name: "5 小时", usedPercent: 22.5, windowDurationMins: 300, resetsAt: 1000 },
      secondary: { name: "本周", usedPercent: 100, windowDurationMins: 10080, resetsAt: 2000 },
    },
    planType: "plus", rateLimitReachedType: "weeklyLimit",
  });
  if (process.platform !== "win32") {
    assert.deepEqual(groupKills, [[-42424, "SIGKILL"]]);
    assert.deepEqual(kills, []);
    assert.equal(observedTempMode, 0o700);
    assert.equal(observedAuthMode, 0o600);
  }
  assert.deepEqual(observedFiles, ["auth.json"]);
  await assert.rejects(stat(observedTempHome), { code: "ENOENT" });
  assert.equal(await readFile(join(home, "state_5.sqlite"), "utf8"), "untouched");
});

test("Codex accepts a single window and skips the account lookup when the plan is present", async (t) => {
  const home = await tempCodexHome(t);
  const methods = [];
  const { child, kills } = mockChild(({ method }) => {
    methods.push(method);
    if (method === "initialized") return null;
    return method === "initialize" ? { result: {} } : { result: { rateLimits: {
      planType: "pro", secondary: { usedPercent: 80, windowDurationMins: 90, resetsAt: null },
    } } };
  });
  const result = await runCodexQuota(home, { env: {}, launch: () => child });
  assert.deepEqual(methods, ["initialize", "initialized", "account/rateLimits/read"]);
  assert.equal(result.rateLimits.primary, null);
  assert.deepEqual(result.rateLimits.secondary, { name: "1.5 小时", usedPercent: 80, windowDurationMins: 90, resetsAt: null });
  assert.equal(result.planType, "pro");
  assert.deepEqual(kills, ["SIGKILL"]);
});

test("Codex rejects missing auth.json without launching, formats timeout dynamically, falls back on kill failure and cleans temp dir", async (t) => {
  const missingAuthHome = await tempCodexHome(t, { auth: null });
  let launched = false;
  await assert.rejects(
    runCodexQuota(missingAuthHome, { launch: () => { launched = true; return mockChild(() => null).child; } }),
    { message: "无法验证 Codex 登录，请检查账号登录状态和代理" },
  );
  assert.equal(launched, false);

  const home = await tempCodexHome(t);
  const hung = mockChild(() => null, { pid: 99999 });
  let tempDirOnTimeout;
  await assert.rejects(
    runCodexQuota(home, {
      launch: (_cmd, _args, { env }) => { tempDirOnTimeout = env.CODEX_HOME; return hung.child; },
      kill: () => { throw new Error("ESRCH"); },
      timeoutMs: 600,
    }),
    { message: "读取超时（1 秒）" },
  );
  assert.deepEqual(hung.kills, ["SIGKILL"]);
  await assert.rejects(stat(tempDirOnTimeout), { code: "ENOENT" });

  const rejected = mockChild(({ method }) => method === "initialize"
    ? { error: { code: 401, message: "User not logged in. credential=not-for-client" } } : null);
  await assert.rejects(runCodexQuota(home, { launch: () => rejected.child }), { message: "无法验证 Codex 登录，请检查账号登录状态和代理" });
  assert.deepEqual(rejected.kills, ["SIGKILL"]);
});

test("Codex kills detached subprocess group including grandchildren on timeout", async (t) => {
  if (process.platform === "win32") return;
  const home = await tempCodexHome(t);
  const binDir = await temp(t);
  const pidFile = join(binDir, "grandchild.pid");
  const fakeBin = join(binDir, "fake-codex");
  await writeFile(fakeBin, [
    `#!${process.execPath}`,
    `const { spawn } = require("node:child_process");`,
    `const { writeFileSync } = require("node:fs");`,
    `const child = spawn(${JSON.stringify(process.execPath)}, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });`,
    `writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
    `setInterval(() => {}, 1000);`,
  ].join("\n"));
  await chmod(fakeBin, 0o755);

  await assert.rejects(
    runCodexQuota(home, { env: { ECHO_CODEX_BIN: fakeBin, PATH: process.env.PATH }, timeoutMs: 250 }),
    /读取超时/,
  );
  const grandchildPid = Number(await readFile(pidFile, "utf8"));
  assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
  // Give the OS a moment to reap the SIGKILLed grandchild
  let alive = true;
  for (let i = 0; i < 20; i++) {
    try { process.kill(grandchildPid, 0); } catch { alive = false; break; }
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(alive, false, "grandchild process should be terminated by process-group SIGKILL");
});

test("Codex queries configured accounts concurrently, skips missing directories and isolates one account's failure", async (t) => {
  const dir = await temp(t);
  const good = join(dir, "good");
  const bad = join(dir, "bad");
  await Promise.all([mkdir(good), mkdir(bad)]);
  const entered = new Set();
  let bothReady;
  const both = new Promise((resolve) => { bothReady = resolve; });
  const read = createCodexQuotaReader({
    env: { CODEX_QUOTA_HOMES: `主号=${good},副号=${bad},缺失=${join(dir, "missing")}` },
    now: () => 12_345,
    async runner(home) {
      entered.add(home);
      if (entered.size === 2) bothReady();
      await both;
      if (home === bad) throw new Error("fixture-secret");
      return { rateLimits: { primary: null, secondary: null }, planType: "pro", rateLimitReachedType: null };
    },
  });
  const data = await read();
  assert.deepEqual(data, {
    checkedAt: 12_345, accounts: [
      { label: "主号", available: true, rateLimits: { primary: null, secondary: null }, planType: "pro", rateLimitReachedType: null },
      { label: "副号", available: false, reason: "无法读取 Codex 额度" },
    ],
  });
});

test("Codex shares one in-flight promise and only reuses recent results for non-fresh reads", async (t) => {
  const dir = await temp(t);
  let calls = 0;
  let now = 1000;
  const read = createCodexQuotaReader({
    env: { CODEX_QUOTA_HOMES: `主号=${dir}` },
    now: () => now,
    async runner() { calls++; return {}; },
  });
  const opening = read({ fresh: true });
  assert.equal(read({ fresh: true }), opening);
  assert.equal(read(), opening);
  const first = await opening;
  assert.equal(await read(), first);
  assert.equal(calls, 1);
  now += 500;
  const next = await read({ fresh: true });
  assert.notEqual(next, first);
  now += 29_999;
  assert.equal(await read(), next);
  now += 1;
  assert.notEqual(await read(), next);
  assert.equal(calls, 3);
});

test("Codex does not cache failed or empty results so manual refresh can retry immediately", async (t) => {
  const dir = await temp(t);
  const a = join(dir, "a");
  const b = join(dir, "b");
  await Promise.all([mkdir(a), mkdir(b)]);
  let failB = true;
  let calls = 0;
  let now = 1000;
  const read = createCodexQuotaReader({
    env: { CODEX_QUOTA_HOMES: `主号=${a},副号=${b}` },
    now: () => now,
    async runner(home) {
      calls++;
      if (home === b && failB) throw new Error("proxy blip");
      return { rateLimits: { primary: null, secondary: null }, planType: "pro", rateLimitReachedType: null };
    },
  });
  const first = await read({ fresh: true });
  assert.equal(first.accounts[1].available, false);
  assert.equal(calls, 2);

  // Within 30s, non-fresh read must retry because previous result had a failed account
  now += 1000;
  failB = false;
  const second = await read({ fresh: false });
  assert.equal(second.accounts[1].available, true);
  assert.equal(calls, 4);

  // Now all succeeded, so non-fresh read within 30s reuses cache
  now += 1000;
  assert.equal(await read({ fresh: false }), second);
  assert.equal(calls, 4);

  // A subsequent fresh failure clears cache so next non-fresh retries
  now += 1000;
  failB = true;
  const third = await read({ fresh: true });
  assert.equal(third.accounts[1].available, false);
  assert.equal(calls, 6);
  now += 1000;
  failB = false;
  const fourth = await read({ fresh: false });
  assert.equal(fourth.accounts[1].available, true);
  assert.equal(calls, 8);
});

test("quota routes require Echo login and return no-store data, including encoded model names", async (t) => {
  const dir = await temp(t);
  const origin = "https://echo.example";
  const password = "only-a-local-test-password";
  const unconfigured = Fastify();
  t.after(() => unconfigured.close());
  await unconfigured.register(quotaRoute);
  assert.equal((await unconfigured.inject("/api/quota/codex")).statusCode, 401);

  const app = Fastify();
  t.after(() => app.close());
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(quotaRoute, {
    secured,
    aiStudio: async ({ model } = {}) => model === "unknown" ? null : { model: model ?? "all" },
    codex: async ({ fresh }) => ({ fresh }),
  });
  for (const path of ["/api/quota/aistudio", "/api/quota/aistudio/model?name=gemini%2Fpro", "/api/quota/aistudio/model/gemini%2Fpro", "/api/quota/codex"]) {
    assert.equal((await app.inject(path)).statusCode, 401);
  }
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  assert.equal(login.statusCode, 200);
  const headers = { cookie: login.headers["set-cookie"].split(";")[0] };
  const overview = await app.inject({ url: "/api/quota/aistudio", headers });
  assert.equal(overview.headers["cache-control"], "no-store");
  assert.deepEqual(overview.json(), { model: "all" });
  const detailByQuery = await app.inject({ url: "/api/quota/aistudio/model?name=gemini%2Fpro", headers });
  assert.equal(detailByQuery.headers["cache-control"], "no-store");
  assert.deepEqual(detailByQuery.json(), { model: "gemini/pro" });
  const missingQuery = await app.inject({ url: "/api/quota/aistudio/model", headers });
  assert.equal(missingQuery.statusCode, 400);
  const unknownQuery = await app.inject({ url: "/api/quota/aistudio/model?name=unknown", headers });
  assert.equal(unknownQuery.statusCode, 404);
  const detail = await app.inject({ url: "/api/quota/aistudio/model/gemini%2Fpro", headers });
  assert.deepEqual(detail.json(), { model: "gemini/pro" });
  const missing = await app.inject({ url: "/api/quota/aistudio/model/unknown", headers });
  assert.equal(missing.statusCode, 404);
  const codex = await app.inject({ url: "/api/quota/codex?fresh=1", headers });
  assert.equal(codex.headers["cache-control"], "no-store");
  assert.deepEqual(codex.json(), { fresh: true });
});
