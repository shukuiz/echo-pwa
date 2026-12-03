import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import serverRoute from "../src/routes/server.js";
import { codexRateLimit, createCodexReader } from "../src/server/codex.js";
import { createMetricsSampler, networkDelta, parseMemory, readMetrics, sampleRates } from "../src/server/metrics.js";
import { allowedService, createServiceReader, redactLog } from "../src/server/services.js";

const fixture = fileURLToPath(new URL("./fixtures/server", import.meta.url));
const procFixture = join(fixture, "proc");
const password = "server-fixture-password-1234";
const origin = "https://echo.example";

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "echo-server-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("reads Linux /proc fixtures and handles missing counters and zero swap", async () => {
  const sample = await readMetrics(procFixture);
  assert.equal(sample.uptime, 684923.01);
  assert.equal(sample.load, 0.43);
  assert.deepEqual(sample.cpu, { total: 1010, idle: 870, cores: 2 });
  assert.deepEqual(sample.memory, { usedBytes: 768 * 1024 ** 2, totalBytes: 2048 * 1024 ** 2, percent: 37.5 });
  assert.deepEqual(sample.swap, { usedBytes: 64 * 1024 ** 2, totalBytes: 256 * 1024 ** 2, percent: 25 });
  assert.equal(sample.network.has("lo"), false);
  assert.deepEqual(sample.network.get("ens3"), { down: 24576, up: 12288 });
  assert.deepEqual(parseMemory("SwapTotal: 0 kB\nSwapFree: 0 kB\n").swap, { totalBytes: 0, usedBytes: 0, percent: 0 });
  assert.equal(parseMemory("MemTotal: 0 kB").memory, null);
  const unavailable = await readMetrics(join(fixture, "missing"), join(fixture, "missing"));
  assert.equal(unavailable.uptime, null);
  assert.equal(unavailable.disk, null);
});

test("calculates elapsed-time rates without spikes from newly added or reset interfaces", async () => {
  const previous = await readMetrics(procFixture);
  const current = {
    ...previous, uptime: previous.uptime + 2,
    cpu: { cores: 2, total: 1110, idle: 940 },
    network: new Map([["ens3", { down: 28672, up: 14336 }], ["tun0", { down: 512, up: 4608 }],
      ["new0", { down: 123456789, up: 123456789 }]]),
  };
  assert.deepEqual(networkDelta(current.network, previous.network), { down: 4096, up: 2560 });
  assert.deepEqual(sampleRates(current, previous), { cpuPercent: 30, down: 2048, up: 1280 });
  assert.deepEqual(sampleRates(previous, current), { cpuPercent: null, down: null, up: null });
});

test("history stays in a two-minute ring and the sampler starts again after five idle minutes", async () => {
  let at = 0;
  let tick;
  let reads = 0;
  const clock = {
    setInterval(callback, interval) { assert.equal(interval, 2_000); tick = callback; return 1; },
    clearInterval(timer) { assert.equal(timer, 1); tick = undefined; },
  };
  const initial = await readMetrics(procFixture);
  const sampler = createMetricsSampler({ platform: "linux", now: () => at, clock, async read() {
    reads++;
    const seconds = at / 1000;
    return { ...initial, uptime: initial.uptime + seconds,
      network: new Map([["ens3", { down: seconds * 1024, up: seconds * 512 }]]) };
  } });
  await sampler.initialize();
  assert.equal(tick, undefined);
  at = 10_000;
  const first = await sampler.overview();
  assert.equal(first.cpu.percent, null);
  assert.equal(first.network.totalDown, 10 * 1024);
  for (let i = 0; i < 70; i++) {
    at += 2_000;
    tick();
    await Promise.resolve();
    await Promise.resolve();
  }
  const latest = await sampler.overview();
  assert.equal(latest.network.down, 1024);
  assert.equal(latest.history.length, 61);
  assert.equal(latest.history.at(-1).at - latest.history[0].at, 120_000);
  const previousReads = reads;
  at += 300_000;
  tick();
  assert.equal(tick, undefined);
  assert.equal(reads, previousReads);
  const resumed = await sampler.overview();
  assert.equal(resumed.network.down, null);
  assert.equal(resumed.network.totalDown, 450 * 1024);
  assert.equal(resumed.history.length, 1);
  sampler.close();
  assert.equal(tick, undefined);

  const unsupported = createMetricsSampler({ platform: "darwin", read() { assert.fail("read on non-Linux"); } });
  await unsupported.initialize();
  assert.deepEqual(await unsupported.overview(), { supported: false });
});

test("systemd batches the eight allowlisted units and calculates service CPU from deltas", async () => {
  let at = Date.parse("2026-12-02T08:31:00Z");
  let calls = 0;
  const reader = createServiceReader({ platform: "linux", now: () => at, async run(program, args) {
    assert.equal(program, "systemctl");
    assert.equal(args.length, 12);
    assert.deepEqual(args.slice(-8), ["echo-backend", "serein-gateway", "serein-memory", "mihomo", "cloudflared-echo",
      "cloudflared-serein", "echo-stage", "echo-stage-tunnel"].map((id) => id + ".service"));
    return { stdout: `Id=echo-backend.service
LoadState=loaded
ActiveState=active
ActiveEnterTimestamp=Wed 2026-12-02 08:30:00 UTC
MemoryCurrent=94371840
CPUUsageNSec=${1_000_000_000 + calls++ * 250_000_000}

Id=echo-stage.service
LoadState=loaded
ActiveState=failed
InactiveEnterTimestamp=Wed 2026-12-02 08:29:00 UTC
MemoryCurrent=[not set]

Id=unlisted.service
ActiveState=active
` };
  } });

  const first = await reader.services();
  assert.deepEqual(first.services[0], {
    id: "echo-backend", name: "echo 后端", state: "running", since: 60, memoryBytes: 90 * 1024 ** 2, cpuPercent: null,
  });
  assert.equal(first.services.length, 8);
  assert.equal(first.services.find((unit) => unit.id === "echo-stage").state, "failed");
  assert.equal(first.services.find((unit) => unit.id === "echo-stage").since, 120);
  assert.equal(first.services.some((unit) => unit.id === "unlisted"), false);
  assert.equal((await reader.services()).at, first.at);
  assert.equal(calls, 1);
  at += 2_000;
  assert.equal((await reader.services()).services[0].cpuPercent, 12.5);
  for (const id of ["sshd", "--help", "echo-backend.service", "../echo-backend", "constructor"]) {
    assert.equal(allowedService(id), false);
    assert.throws(() => reader.readLogs(id, false), RangeError);
  }
});

test("only passes fixed journal arguments and redacts secrets, headers, mail and IPs", async () => {
  const credentials = ["some-opaque-key", "value with spaces", "notjwt-bearer", "basicAuth==", "source@example.test",
    "192.0.2.44", "2001:db8::2", "2001:db8::55", "tunnel-secret-text", "::ffff:198.51.100.20", "fe80::7%ens3", "ghp_fakesample12345", "secret-pem-body", "password123"];
  const raw = [
    "2026-12-02T18:58:00+00:00 worker: from source@example.test 192.0.2.44:443 [2001:db8::2]:443",
    "listen ::ffff:198.51.100.20 and fe80::7%ens3.",
    "ip:2001:db8::55 --token tunnel-secret-text",
    'settings {"api_key": "value with spaces", "accessToken": "some-opaque-key"}',
    "headers: Authorization: Bearer notjwt-bearer",
    "header authorization=Basic basicAuth==",
    "git ghp_fakesample12345, https://user:password123@example.test",
    "-----BEGIN PRIVATE KEY-----\nsecret-pem-body\n-----END PRIVATE KEY-----",
  ].join("\n");
  const safe = redactLog(raw);
  for (const value of credentials) assert.equal(safe.includes(value), false, value);
  assert.match(safe, /^2026-12-02T18:58:00\+00:00 worker: from \[已打码\]/);
  const reader = createServiceReader({ platform: "linux", async run(program, args) {
    assert.equal(program, "journalctl");
    assert.deepEqual(args, ["-u", "echo-backend.service", "-n", "50", "--no-pager", "-o", "short-iso", "--reverse", "-p", "err"]);
    return { stdout: raw };
  } });
  assert.equal((await reader.readLogs("echo-backend", true)).lines.join("\n"), safe);
  const missing = createServiceReader({ platform: "linux", async run() { throw Object.assign(new Error("missing"), { code: "ENOENT" }); } });
  assert.equal((await missing.services()).supported, false);
  assert.equal((await missing.readLogs("echo-backend", false)).supported, false);
});

test("uses the last valid primary quota in the newest JSONL and reads the live launcher task and log", async (t) => {
  const dir = await temp(t);
  const sessions = join(dir, "sessions", "2026", "12", "02");
  const runs = join(dir, "runs");
  const proc = join(dir, "proc");
  const pid = join(proc, "1234");
  await Promise.all([mkdir(sessions, { recursive: true }), mkdir(runs), mkdir(join(pid, "fd"), { recursive: true })]);
  const latest = join(sessions, "rollout-b.jsonl");
  const old = join(sessions, "rollout-a.jsonl");
  const task = join(dir, "current.md");
  const stamp = "20261202-082900";
  const log = join(runs, stamp + ".log");
  await Promise.all([
    cp(join(fixture, "rate-limits.jsonl"), latest),
    writeFile(old, '{"rate_limits":{"primary":{"used_percent":99}}}\n'),
    writeFile(task, "说明\n# 原始任务标题\n## 第二层\n"),
    writeFile(log, "ignored\n" + "末".repeat(90) + "\n\ncodex\n---\n"),
    writeFile(join(runs, stamp + ".pid"), "1234\n"),
    writeFile(join(runs, "20261202-082901.pid"), "4321\n"),
    writeFile(join(pid, "status"), `State:\tS (sleeping)\nUid:\t${process.getuid()}\t${process.getuid()}\n`),
    writeFile(join(pid, "cmdline"), "node\0/usr/bin/codex\0exec\0--sandbox\0workspace-write\0"),
    symlink(task, join(pid, "fd", "0")),
    symlink(log, join(pid, "fd", "1")),
  ]);
  await utimes(old, new Date(0), new Date(0));
  const at = new Date(2026, 11, 2, 8, 30, 0).getTime();
  const reader = createCodexReader({ platform: "linux", sessionsDir: join(dir, "sessions"), runsDir: runs, procRoot: proc, now: () => at });
  const status = await reader.status();
  assert.equal(status.usedPercent, 37.5);
  assert.deepEqual(status.tasks, [{ id: stamp, name: "原始任务标题", elapsed: 60, progress: "末".repeat(59) + "…" }]);
  assert.equal(codexRateLimit('{"rate_limits":{"primary":{"used_percent":0}}}'), 0);
  assert.equal(codexRateLimit('{"rate_limits":{"secondary":{"used_percent":90}}}'), null);
  assert.equal(codexRateLimit('{"rate_limits":{"primary":{"used_percent":"78"}}}'), null);
  assert.match(await readFile(log, "utf8"), /codex/);
});

test("all four routes require the existing login and reject unknown unit IDs before reading", async (t) => {
  const dir = await temp(t);
  const fastify = Fastify();
  t.after(() => fastify.close());
  const secured = installAuth(fastify, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  let probes = 0;
  const units = createServiceReader({ platform: "linux", async run(program, args) {
    probes++;
    if (program === "systemctl") return { stdout: "Id=echo-backend.service\nActiveState=active" };
    assert.equal(program, "journalctl");
    assert.equal(args[1], "echo-backend.service");
    return { stdout: "secret=from-fixture" };
  } });
  await fastify.register(serverRoute, { secured, units, metrics: createMetricsSampler({ platform: "darwin" }),
    codex: createCodexReader({ platform: "darwin" }) });
  for (const url of ["/api/server/overview", "/api/server/services", "/api/server/services/echo-backend/logs", "/api/server/codex"]) {
    const response = await fastify.inject(url);
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers["cache-control"], "no-store");
  }
  assert.equal(probes, 0);

  const login = await fastify.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  assert.equal(login.statusCode, 200);
  const headers = { cookie: login.headers["set-cookie"].split(";")[0] };
  for (const id of ["sshd", "--help", "%2Fetc%2Fpasswd", "echo-backend.service"]) {
    assert.equal((await fastify.inject({ url: `/api/server/services/${id}/logs?errors=1`, headers })).statusCode, 404);
  }
  assert.equal(probes, 0);
  assert.equal((await fastify.inject({ url: "/api/server/overview", headers })).json().supported, false);
  assert.equal((await fastify.inject({ url: "/api/server/services", headers })).json().services.length, 8);
  assert.equal((await fastify.inject({ url: "/api/server/codex", headers })).json().supported, false);
  const allowed = await fastify.inject({ url: "/api/server/services/echo-backend/logs?errors=1", headers });
  assert.deepEqual(allowed.json().lines, ["secret=[已打码]"]);
  assert.equal(probes, 2);
});

test("legacy direct mode keeps the server endpoints closed", async (t) => {
  const fastify = Fastify();
  t.after(() => fastify.close());
  await fastify.register(serverRoute);
  assert.equal((await fastify.inject("/api/server/overview")).statusCode, 401);
});
