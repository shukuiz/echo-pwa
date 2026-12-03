import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import { balanceCache, billingRedirect, parseBalance, queryBalance, resolvePublicTarget } from "../src/keychain-balance.js";

test("subscription + usage 把美分换成美元，兼容备用额度字段和不限额", () => {
  assert.deepEqual(parseBalance({ hard_limit_usd: 50 }, { total_usage: 2520 }), { supported: true, amount: 24.8 });
  assert.deepEqual(parseBalance({ system_hard_limit_usd: 0 }, { total_usage: 0 }), { supported: true, amount: 0 });
  assert.deepEqual(parseBalance({ hard_limit_usd: 1e8 }, { total_usage: 0 }), { supported: true, unlimited: true });
  for (const input of [undefined, null, "0", Infinity, -1]) {
    assert.deepEqual(parseBalance({ hard_limit_usd: 25 }, { total_usage: input }), { supported: false });
  }
});

test("优先使用 /v1，失败尝试同域根路径，两处都失败回落站内查询", async () => {
  const calls = [];
  const read = async (url) => {
    calls.push(url);
    if (url.includes("/v1/")) throw new Error("没有 v1 的余额路由");
    return url.endsWith("/subscription") ? { hard_limit_usd: 25 } : { total_usage: 100 };
  };
  assert.deepEqual(await queryBalance("https://relay.example/v1", "key", { read, now: new Date("2026-11-30T20:00:00Z") }),
    { supported: true, amount: 24 });
  assert.deepEqual(calls, [
    "https://relay.example/v1/dashboard/billing/subscription",
    "https://relay.example/v1/dashboard/billing/usage?start_date=2026-11-01&end_date=2026-12-01",
    "https://relay.example/dashboard/billing/subscription",
    "https://relay.example/dashboard/billing/usage?start_date=2026-11-01&end_date=2026-12-01",
  ]);
  assert.deepEqual(await queryBalance("https://relay.example/v1", "key", { read: async () => ({}) }), { supported: false });
});

test("余额缓存合并并发查询，60 秒后重新请求，换记录版本即时失效", async () => {
  let now = 100;
  let calls = 0;
  const cache = balanceCache(async () => { calls++; return { supported: false }; }, () => now);
  const entry = { id: "relay", revision: "r1", apiUrl: "https://relay.example/v1" };
  const secret = () => "test-secret";
  const a = cache.read(entry, secret);
  assert.equal(cache.read(entry, secret), a);
  assert.equal((await a).checkedAt, now);
  now += 59_999;
  await cache.read(entry, secret);
  assert.equal(calls, 1);
  now++;
  await cache.read(entry, secret);
  await cache.read({ ...entry, revision: "r2" }, secret);
  assert.equal(calls, 3);
});

test("余额代理只连接检查过的公网地址，拒绝内网解析和不允许的重定向", async () => {
  const signal = AbortSignal.timeout(1000);
  const forbidden = ["localhost", "127.0.0.1", "10.0.0.2", "192.168.1.1", "169.254.0.2", "172.16.0.1",
    "100.64.0.2", "[::1]", "[::ffff:127.0.0.1]", "[fc00::1]", "[fe80::1]"];
  for (const host of forbidden) await assert.rejects(resolvePublicTarget(new URL(`http://${host}`), signal), /不允许/);
  const origin = new URL("https://relay.example/v1/dashboard/billing/subscription");
  const address = { address: "93.184.216.34", family: 4 };
  assert.deepEqual(await resolvePublicTarget(origin, signal, async () => [address]), address);
  await assert.rejects(resolvePublicTarget(origin, signal, async () => [address, { address: "127.0.0.1", family: 4 }]), /不允许/);
  const sameSite = billingRedirect(origin, "/billing", origin);
  assert.equal(sameSite.href, "https://relay.example/billing");
  await assert.rejects(resolvePublicTarget(sameSite, signal, async () => [{ address: "10.1.1.1", family: 4 }]), /不允许/);
  assert.throws(() => billingRedirect(origin, "https://another.example/billing", origin), /不允许/);
  assert.throws(() => billingRedirect(origin, "http://relay.example/billing", origin), /不允许/);
  assert.throws(() => billingRedirect(origin, "https://relay.example:8080/billing", origin), /不允许/);
});

test("钥匙串鉴权、加密落盘、脱敏、版本合并、导入去重及关联更新", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "echo-keychain-test-"));
  process.env.ECHO_DATA_DIR = directory;
  const [{ default: routes }, { keychainStore, encryptSecret, decryptSecret }, config] = await Promise.all([
    import("../src/routes/keychain.js"), import("../src/keychain-store.js"), import("../src/config.js"),
  ]);
  const origin = "https://echo.test";
  const password = "echo-keychain-fixture-password";
  const app = Fastify();
  const logs = [];
  const store = keychainStore({ dataDir: directory, env: {}, log: (line) => logs.push(line) });
  const auth = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: directory });
  await app.register(routes, { secured: auth, store, balances: balanceCache(async () => ({ supported: true, amount: 24.8 })) });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });

  for (const [method, url] of [
    ["GET", "/api/keychain"], ["PUT", "/api/keychain"], ["DELETE", "/api/keychain"],
    ["GET", "/api/keychain/relay"], ["PUT", "/api/keychain/relay"], ["DELETE", "/api/keychain/relay"],
    ["GET", "/api/keychain/relay/secret"], ["POST", "/api/keychain/relay/balance"],
    ["POST", "/api/keychain/relay/preset"], ["POST", "/api/keychain/import"],
  ]) {
    assert.equal((await app.inject({ method, url, headers: { origin } })).statusCode, 401, `${method} ${url}`);
  }

  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { password }, headers: { origin } });
  const cookie = login.cookies.find((item) => item.name === "__Host-echo-session");
  assert.ok(cookie);
  const request = async (method, url, payload) => app.inject({ method, url, payload, headers: { origin, cookie: cookie.name + "=" + cookie.value } });
  const success = async (method, url, payload) => {
    const response = await request(method, url, payload);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    return response.json();
  };
  const draft = { name: "中转站", website: "https://relay.example/", apiUrl: "https://relay.example/v1/", topupUrl: "" };
  const secret = "test-fake-credential-ABCD";

  const master = randomBytes(32);
  const encrypted = encryptSecret(secret, master, "relay:one");
  assert.equal(decryptSecret(encrypted, master, "relay:one"), secret);
  assert.throws(() => decryptSecret(encrypted, master, "another:one"));

  const saved = await success("PUT", "/api/keychain/relay", { ...draft, apiKey: secret, updatedAt: 100, revision: "one", makePreset: true });
  assert.ok(saved.presetId);
  assert.equal(saved.apiUrl, "https://relay.example/v1");
  assert.equal(saved.keyTail, "ABCD");
  const list = await success("GET", "/api/keychain");
  assert.deepEqual(list.entries, [saved]);
  assert.ok(!JSON.stringify(list).includes(secret) && !("secret" in list.entries[0]) && !("apiKey" in list.entries[0]));
  assert.equal((await success("GET", "/api/keychain/relay/secret")).apiKey, secret);
  for (const file of ["keychain.json", "keychain.key"]) assert.equal((await stat(path.join(directory, file))).mode & 0o777, 0o600);
  const disk = await readFile(path.join(directory, "keychain.json"), "utf8");
  assert.ok(!disk.includes(secret));
  assert.equal(logs.length, 1);
  const restarted = keychainStore({ dataDir: directory, env: {}, log: () => assert.fail("主密钥不应重新生成") });
  assert.equal(await restarted.secret((await restarted.read())[0]), secret);
  assert.equal((await success("POST", "/api/keychain/relay/balance")).amount, 24.8);
  assert.equal((await request("GET", "/api/keychain/relay/secret?revision=older")).statusCode, 409);

  const publicConfig = config.publicConfig(await config.getRawConfig());
  assert.notEqual(publicConfig.activePresetId, saved.presetId);
  assert.equal(publicConfig.presets[0].keychainId, "relay");
  const repeated = await success("POST", "/api/keychain/relay/preset");
  assert.equal(repeated.presetId, saved.presetId);
  const duplicate = await success("POST", "/api/keychain/import", { ...draft, presetId: saved.presetId });
  assert.equal(duplicate.imported, false);
  assert.equal(duplicate.entry.id, "relay");
  const other = await config.createPreset({ name: "另一站", url: draft.apiUrl, apiKey: "new-key-for-same-address", activate: false });
  const otherId = other.presets.at(-1).id;
  const imported = await success("POST", "/api/keychain/import", { ...draft, presetId: otherId });
  assert.equal(imported.imported, true);
  assert.equal(imported.entry.presetId, otherId);
  assert.notEqual(imported.entry.id, "relay");

  const second = { ...draft, apiKey: "new-test-key-EFGH", updatedAt: 200, revision: "two" };
  await success("PUT", "/api/keychain/relay", { ...second, syncPreset: false });
  assert.equal((await config.getRawConfig()).presets[0].apiKey, secret);
  const stale = await success("PUT", "/api/keychain/relay", { ...draft, apiKey: secret, updatedAt: 99, revision: "stale", syncPreset: true });
  assert.equal(stale.revision, "two");
  assert.equal((await config.getRawConfig()).presets[0].apiKey, secret);
  const third = { ...second, apiKey: "third-test-key-IJKL", updatedAt: 300, revision: "three", syncPreset: true };
  await success("PUT", "/api/keychain/relay", third);
  assert.equal((await config.getRawConfig()).presets[0].apiKey, third.apiKey);

  const deletion = await success("DELETE", "/api/keychain/relay", { updatedAt: 400, revision: "deleted" });
  assert.equal(deletion.deleted, true);
  assert.deepEqual(await success("PUT", "/api/keychain/relay", third), deletion);
  assert.ok(!(await config.getRawConfig()).presets[0].keychainId);
  assert.equal((await request("GET", "/api/keychain/relay/secret")).statusCode, 404);
  const bulk = await success("PUT", "/api/keychain", { entries: [{ ...draft, id: "short-key", apiKey: "tiny" }] });
  assert.equal(bulk.entries[0].keyTail, "");
  await success("DELETE", "/api/keychain");
  assert.ok((await success("GET", "/api/keychain")).entries.every((item) => item.deleted));

  const withoutAuth = Fastify();
  await withoutAuth.register(routes, { secured: false, store });
  assert.equal((await withoutAuth.inject("/api/keychain")).statusCode, 401);
  await withoutAuth.close();
});
