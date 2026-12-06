import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";

const origin = "https://echo.example";
const password = "cowatch-fixture-password-123";
const token = "cowatch-test-token";
const heartbeat = "/api/cowatch/heartbeat";
const status = "/api/cowatch/status";
const image = "/api/cowatch/last.jpg";

async function setup(t, { configured = true, login = true } = {}) {
  const { default: cowatchRoute } = await import("../src/routes/cowatch.js");
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-test-"));
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const env = {
    ECHO_DATA_DIR: dir,
    ...(configured && { ECHO_COWATCH_TOKEN: token }),
    ...(login && { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password }),
  };
  const secured = installAuth(app, env);
  const frameDir = join(dir, "echo-cowatch");
  await app.register(cowatchRoute, { secured, env, frameDir });
  return { app, frameDir };
}

function post(app, payload, value = token) {
  const headers = value === null ? {} : { "x-cowatch-token": value };
  return app.inject({ method: "POST", url: heartbeat, headers, payload });
}

async function loginHeaders(app) {
  const login = await app.inject({
    method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password },
  });
  assert.equal(login.statusCode, 200);
  return { cookie: login.headers["set-cookie"].split(";")[0] };
}

test("heartbeat requires the token and accepts it without a session or Origin", async (t) => {
  const { app } = await setup(t);
  assert.equal((await post(app, { seq: 1 }, null)).statusCode, 401);
  assert.equal((await post(app, { seq: 1 }, "wrong-token")).statusCode, 401);
  const response = await post(app, { seq: 1 });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { ok: true, seq: 1 });
});

test("heartbeat returns 503 when the server token is absent", async (t) => {
  const { app } = await setup(t, { configured: false });
  assert.equal((await post(app, { seq: 1 })).statusCode, 503);
  assert.equal((await post(app, { seq: 1 }, null)).statusCode, 503);
});

test("status and the latest image require a session, including in legacy direct mode", async (t) => {
  for (const login of [true, false]) {
    const { app } = await setup(t, { login });
    for (const url of [status, image]) {
      assert.equal((await app.inject({ url, headers: { "x-cowatch-token": token } })).statusCode, 401);
    }
  }
});

test("status keeps 50 metadata records and serves only the latest image", async (t) => {
  const { app, frameDir } = await setup(t);
  const headers = await loginHeaders(app);
  const firstFrame = await readFile(new URL("../../public/wallpapers/default.jpg", import.meta.url));
  const latestFrame = await readFile(new URL("../../public/wallpapers/desktop-photo.jpg", import.meta.url));
  assert.equal((await app.inject({ url: image, headers })).statusCode, 404);
  await post(app, { seq: 1, event: "start" });
  for (let seq = 2; seq <= 53; seq++) {
    const frame = seq === 2 ? firstFrame : seq === 53 ? latestFrame : undefined;
    assert.equal((await post(app, { seq, changed: 0.5, memMB: 20, frame: frame?.toString("base64") })).statusCode, 200);
  }
  await post(app, { seq: 54, event: "stop" });

  const response = await app.inject({ url: status, headers });
  assert.equal(response.statusCode, 200);
  const stats = response.json();
  assert.equal(stats.total, 54);
  assert.equal(stats.recent.length, 50);
  assert.equal(stats.recent[0].seq, 5);
  assert.equal(stats.recent.at(-1).seq, 54);
  assert.equal(stats.recent.find(({ seq }) => seq === 53).memMB, 20);
  assert.ok(stats.recent.every((entry) => !Object.hasOwn(entry, "frame")));
  assert.equal(stats.lastStart.seq, 1);
  assert.equal(stats.lastStop.seq, 54);
  assert.equal(stats.firstAt, stats.lastStart.receivedAt);
  assert.equal(stats.lastAt, stats.lastStop.receivedAt);

  const latest = await app.inject({ url: image, headers });
  assert.equal(latest.statusCode, 200);
  assert.equal(latest.headers["content-type"], "image/jpeg");
  assert.equal(latest.headers["cache-control"], "no-store");
  assert.deepEqual(latest.rawPayload, latestFrame);
  assert.deepEqual(await readdir(frameDir), ["last.jpg"]);
});

test("heartbeat rejects bodies larger than 512 KiB", async (t) => {
  const { app } = await setup(t);
  assert.equal((await post(app, { seq: 1, frame: "a".repeat(512 * 1024) })).statusCode, 413);
});
