import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Duplex } from "node:stream";
import { test } from "node:test";
import tls from "node:tls";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import { balanceCache, balanceProxy, billingRedirect, parseBalance, parseSub2Api, queryBalance, readBilling, resolvePublicTarget } from "../src/keychain-balance.js";

test("subscription + usage 把美分换成美元，兼容备用额度字段和不限额", () => {
  assert.deepEqual(parseBalance({ hard_limit_usd: 50 }, { total_usage: 2520 }), { supported: true, source: "billing", amount: 24.8 });
  assert.deepEqual(parseBalance({ system_hard_limit_usd: 0 }, { total_usage: 0 }), { supported: true, source: "billing", amount: 0 });
  assert.deepEqual(parseBalance({ hard_limit_usd: 1e8 }), { supported: true, source: "billing", unlimited: true });
  for (const input of [undefined, null, "0", Infinity, -1]) {
    assert.equal(parseBalance({ hard_limit_usd: 25 }, { total_usage: input }), undefined);
  }
});

test("New API 优先读账户，额度除以 500000，只使用账户剩余额度", async () => {
  const calls = [];
  const result = await queryBalance("https://relay.example/v1", "sk-test", {
    account: { accessToken: "system-token", userId: "123" },
    read: async (url, key, _signal, userId) => {
      calls.push([url, key, userId]);
      return { success: true, data: { quota: 1_250_000, used_quota: 3_000_000 } };
    },
  });
  assert.deepEqual(result, { supported: true, source: "account", amount: 2.5 });
  assert.deepEqual(calls, [
    ["https://relay.example/api/user/self", "system-token", "123"],
    ["https://relay.example/api/v1/auth/me", "system-token", "123"],
  ]);
});

test("Sub2API 账户用 /api/v1/auth/me 的 balance（美元）", async () => {
  const result = await queryBalance("https://sub2.example/v1", "sk-test", {
    account: { accessToken: "uak-token", userId: "1" },
    read: async (url) => {
      if (url.endsWith("/api/v1/auth/me")) return { code: 0, message: "success", data: { balance: 2.96663723 } };
      throw new Error("404");
    },
  });
  assert.deepEqual(result, { supported: true, source: "account", amount: 2.96663723 });
  assert.equal(parseSub2Api({ code: 401, data: { balance: 5 } }), undefined);
  assert.equal(parseSub2Api({ code: 0, data: {} }), undefined);
});

test("New API 账户失败回退令牌余额，区分有限额、零余额和不限额", async () => {
  for (const [data, balance] of [
    [{ total_available: 250_000, total_used: 100_000, unlimited_quota: false }, { amount: 0.5 }],
    [{ total_available: 0 }, { amount: 0 }],
    [{ total_available: 1e8, unlimited_quota: true }, { unlimited: true }],
  ]) {
    const calls = [];
    const result = await queryBalance("https://relay.example/prefix/v1", "sk-test", {
      account: { accessToken: "system-token", userId: "123" },
      read: async (url, key, _signal, userId) => {
        calls.push([url, key, userId]);
        if (url.endsWith("/self")) return { success: false, data: { quota: 10 } };
        return { code: true, data };
      },
    });
    assert.deepEqual(result, { supported: true, source: "token", accountReason: "站点不支持余额查询", ...balance });
    assert.deepEqual(calls, [
      ["https://relay.example/prefix/api/user/self", "system-token", "123"],
      ["https://relay.example/prefix/api/v1/auth/me", "system-token", "123"],
      ["https://relay.example/prefix/api/usage/token/", "sk-test", undefined],
    ]);
  }
});

test("令牌接口不可用时使用旧 billing，优先 /v1，失败尝试同域根路径", async () => {
  const calls = [];
  const read = async (url) => {
    calls.push(url);
    if (url.includes("/v1/") || url.endsWith("/token/")) return {};
    return url.endsWith("/subscription") ? { hard_limit_usd: 25 } : { total_usage: 100 };
  };
  assert.deepEqual(await queryBalance("https://relay.example/v1", "key", { read, now: new Date("2026-11-30T20:00:00Z") }),
    { supported: true, source: "billing", amount: 24 });
  assert.deepEqual(calls, [
    "https://relay.example/api/usage/token/",
    "https://relay.example/v1/dashboard/billing/subscription",
    "https://relay.example/v1/dashboard/billing/usage?start_date=2026-11-01&end_date=2026-12-01",
    "https://relay.example/dashboard/billing/subscription",
    "https://relay.example/dashboard/billing/usage?start_date=2026-11-01&end_date=2026-12-01",
  ]);
  assert.deepEqual(await queryBalance("https://relay.example/v1", "key", { read: async () => ({}) }),
    { supported: false, reason: "站点不支持余额查询" });
});

test("站点整体截止时间会中止上游并返回超时原因", async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = await queryBalance("https://relay.example/v1", "sk-test", {
    signal: controller.signal,
    read: async (_url, _key, phase) => {
      calls++;
      queueMicrotask(() => {
        controller.abort();
        assert.equal(phase.aborted, true);
      });
      await new Promise(() => {});
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { supported: false, reason: "查询超时" });
});

test("余额缓存合并并发查询，成功缓存 60 秒、失败缓存 20 秒，换记录版本即时失效", async () => {
  let now = 100;
  let calls = 0;
  const cache = balanceCache(async () => ++calls === 1 ? { supported: true, amount: 1 } :
    { supported: false, reason: "查询超时" }, () => now);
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
  now += 19_999;
  assert.equal((await cache.read(entry, secret)).reason, "查询超时");
  assert.equal(calls, 2);
  now++;
  await cache.read(entry, secret);
  await cache.read({ ...entry, revision: "r2" }, secret);
  assert.equal(calls, 4);
});

test("余额代理优先 HTTPS_PROXY，再用 ALL_PROXY，无配置才直连", () => {
  assert.equal(balanceProxy({}), undefined);
  const env = { HTTPS_PROXY: "socks5h://127.0.0.1:7890", ALL_PROXY: "socks5h://[::1]:7891" };
  assert.deepEqual(balanceProxy(env), { host: "127.0.0.1", port: 7890, type: 5, userId: "", password: "" });
  assert.equal(balanceProxy({ ...env, HTTPS_PROXY: " " }).host, "::1");
  assert.throws(() => balanceProxy({ HTTPS_PROXY: "https://proxy.example" }), /代理配置无效/);
});

test("SOCKS 校验公网后按域名连接，保留域名与认证头，分类上游失败并限制响应", async (t) => {
  const proxy = balanceProxy({ HTTPS_PROXY: "socks5h://127.0.0.1:7890" });
  const address = { address: "93.184.216.34", family: 4 };
  const resolve = async (host) => {
    assert.equal(host, "relay.example");
    return [address];
  };
  let status = 200;
  let body = '{"code":true,"data":{"total_available":500000}}';
  let location;
  let connections = 0;
  const requests = [];
  const tcp = t.mock.method(net, "connect", (options) => {
    assert.deepEqual(options, { host: proxy.host, port: proxy.port });
    connections++;
    const handshake = [Buffer.from([5, 1, 0]), Buffer.concat([Buffer.from([5, 1, 0, 3, 13]), Buffer.from("relay.example"), Buffer.from([1, 187])])];
    const replies = [Buffer.from([5, 0]), Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) {
        if (handshake.length) {
          assert.deepEqual(chunk, handshake.shift());
          setImmediate(() => this.push(replies.shift()));
        } else {
          requests.push(chunk.toString());
          const redirect = location ? `Location: ${location}\r\n` : "";
          const response = `HTTP/1.1 ${status} Test\r\n${redirect}Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`;
          setImmediate(() => this.push(response));
        }
        done();
      },
    });
    queueMicrotask(() => socket.emit("connect"));
    return socket;
  });
  const secure = t.mock.method(tls, "connect", ({ socket, host, servername }) => {
    assert.equal(host, "relay.example");
    assert.equal(servername, "relay.example");
    return socket;
  });
  syncBuiltinESMExports();
  try {
    const read = (url, key, signal, userId) => readBilling(url, key, signal, userId, { resolve, proxy });
    const base = "https://relay.example/v1";
    const url = "https://relay.example/api/user/self";
    assert.deepEqual(await read(url, "system-token", AbortSignal.timeout(1000), "123"), JSON.parse(body));
    assert.match(requests[0], /Host: relay\.example\r\n/i);
    assert.match(requests[0], /Authorization: Bearer system-token\r\n/i);
    assert.match(requests[0], /New-Api-User: 123\r\n/i);
    for (const [httpStatus, reason] of [[401, "API 密钥无效（401）"], [403, "站点访问被拦（403）"], [404, "站点不支持余额查询"]]) {
      status = httpStatus;
      assert.deepEqual(await queryBalance(base, "sk-test", { read }), { supported: false, reason });
    }
    status = 200;
    body = "x".repeat(64 * 1024 + 1);
    await assert.rejects(read(url, "test", AbortSignal.timeout(1000)), /余额响应过大/);
    status = 302;
    body = "";
    location = "/next";
    const before = connections;
    await assert.rejects(read(url, "test", AbortSignal.timeout(1000)), /跳转过多/);
    assert.equal(connections, before + 4);
    await assert.rejects(readBilling(url, "test", AbortSignal.timeout(1000), undefined, {
      proxy, resolve: async () => [address, { address: "127.0.0.1", family: 4 }],
    }), /不允许查询/);
    assert.equal(connections, before + 4);
  } finally {
    tcp.mock.restore();
    secure.mock.restore();
    syncBuiltinESMExports();
  }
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
  const balanceCalls = [];
  const balances = balanceCache(async (url, key, { account }) => {
    balanceCalls.push({ url, key, account });
    return queryBalance(url, key, { account, read: async (target, credential, _signal, userId) => {
      if (account) {
        assert.equal(target, "https://relay.example/api/user/self");
        assert.equal(credential, account.accessToken);
        assert.equal(userId, account.userId);
        return { success: true, data: { id: 12547, quota: 208583, used_quota: 3000000 } };
      }
      assert.equal(target, "https://relay.example/api/usage/token/");
      assert.equal(credential, key);
      assert.equal(userId, undefined);
      return { code: true, data: { unlimited_quota: true, total_available: 100000000 } };
    } });
  }, () => 12345);
  await app.register(routes, { secured: auth, store, balances });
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
  const account = { accessToken: "test-fake-account-token", userId: "12547" };

  const master = randomBytes(32);
  const encrypted = encryptSecret(secret, master, "relay:one");
  assert.equal(decryptSecret(encrypted, master, "relay:one"), secret);
  assert.throws(() => decryptSecret(encrypted, master, "another:one"));

  const input = { ...draft, apiKey: secret, updatedAt: 100, revision: "one", makePreset: true };
  assert.equal((await request("PUT", "/api/keychain/relay", { ...input, account: { accessToken: account.accessToken } })).statusCode, 400);
  const saved = await success("PUT", "/api/keychain/relay", { ...input, account });
  assert.ok(saved.presetId);
  assert.equal(saved.apiUrl, "https://relay.example/v1");
  assert.equal(saved.keyTail, "ABCD");
  assert.equal(saved.hasAccountCredentials, true);
  const list = await success("GET", "/api/keychain");
  assert.deepEqual(list.entries, [saved]);
  assert.ok(!JSON.stringify(list).includes(secret) && !("secret" in list.entries[0]) && !("apiKey" in list.entries[0]));
  for (const record of [saved, list, await success("GET", "/api/keychain/relay")]) {
    const wire = JSON.stringify(record);
    assert.ok(!wire.includes(account.accessToken) && !wire.includes(account.userId) && !wire.includes("accountSecret"));
  }
  assert.deepEqual(await success("GET", "/api/keychain/relay/secret"), { apiKey: secret, revision: "one" });
  for (const file of ["keychain.json", "keychain.key"]) assert.equal((await stat(path.join(directory, file))).mode & 0o777, 0o600);
  const disk = await readFile(path.join(directory, "keychain.json"), "utf8");
  assert.ok(!disk.includes(secret) && !disk.includes(account.accessToken) && !disk.includes('"userId"'));
  assert.ok(JSON.parse(disk).entries[0].accountSecret.tag);
  assert.equal(logs.length, 1);
  const restarted = keychainStore({ dataDir: directory, env: {}, log: () => assert.fail("主密钥不应重新生成") });
  assert.equal(await restarted.secret((await restarted.read())[0]), secret);
  const balanceUrl = `/api/keychain/${list.entries[0].id}/balance`;
  const chunked = (headers, payload) => app.inject({
    method: "POST", url: balanceUrl, payload,
    headers: { origin, cookie: cookie.name + "=" + cookie.value, "transfer-encoding": "chunked", ...headers },
  });
  const empty = await chunked({});
  assert.equal(empty.statusCode, 415);
  assert.equal(empty.json().code, "FST_ERR_CTP_INVALID_MEDIA_TYPE");
  assert.equal(balanceCalls.length, 0);
  const withJson = await chunked({ "content-type": "application/json" }, "{}");
  assert.equal(withJson.statusCode, 200, withJson.body);
  assert.equal(withJson.headers["cache-control"], "no-store");
  assert.deepEqual(withJson.json(), { supported: true, source: "account", amount: 0.417166, checkedAt: 12345, revision: "one" });
  assert.deepEqual(balanceCalls.at(-1), { url: saved.apiUrl, key: secret, account });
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
  assert.equal((await success("PUT", "/api/keychain/relay", { ...second, syncPreset: false })).hasAccountCredentials, true);
  assert.deepEqual(await success("POST", balanceUrl, {}), {
    supported: true, source: "account", amount: 0.417166, checkedAt: 12345, revision: "two",
  });
  assert.deepEqual(balanceCalls.at(-1).account, account);
  assert.equal((await config.getRawConfig()).presets[0].apiKey, secret);
  const stale = await success("PUT", "/api/keychain/relay", { ...draft, apiKey: secret, updatedAt: 99, revision: "stale", syncPreset: true });
  assert.equal(stale.revision, "two");
  assert.equal((await config.getRawConfig()).presets[0].apiKey, secret);
  const third = { ...second, apiKey: "third-test-key-IJKL", updatedAt: 300, revision: "three", syncPreset: true, account: null };
  assert.equal((await success("PUT", "/api/keychain/relay", third)).hasAccountCredentials, undefined);
  assert.deepEqual(await success("POST", balanceUrl, {}), {
    supported: true, source: "token", unlimited: true, checkedAt: 12345, revision: "three",
  });
  assert.equal(balanceCalls.at(-1).account, undefined);
  assert.equal((await config.getRawConfig()).presets[0].apiKey, third.apiKey);

  const deletion = await success("DELETE", "/api/keychain/relay", { updatedAt: 400, revision: "deleted" });
  assert.equal(deletion.deleted, true);
  assert.deepEqual(await success("PUT", "/api/keychain/relay", third), deletion);
  assert.ok(!(await config.getRawConfig()).presets[0].keychainId);
  assert.equal((await request("GET", "/api/keychain/relay/secret")).statusCode, 404);
  const bulk = await success("PUT", "/api/keychain", { entries: [{ ...draft, id: "short-key", apiKey: "tiny", account, updatedAt: 100 }] });
  assert.equal(bulk.entries[0].keyTail, "");
  const moved = await success("PUT", "/api/keychain/short-key", { ...draft, apiKey: "tiny", apiUrl: "https://another.example/v1", updatedAt: 200 });
  assert.equal(moved.hasAccountCredentials, undefined);
  await success("DELETE", "/api/keychain");
  assert.ok((await success("GET", "/api/keychain")).entries.every((item) => item.deleted));

  const withoutAuth = Fastify();
  await withoutAuth.register(routes, { secured: false, store });
  assert.equal((await withoutAuth.inject("/api/keychain")).statusCode, 401);
  await withoutAuth.close();
});
