// 登录会话：一次登录记 1 年（cookie Max-Age 和服务端会话过期是同一个数），重启后仍然有效
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";

const YEAR = 365 * 24 * 60 * 60;
const env = dir => ({ ECHO_AUTH_ORIGIN: "https://echo.example", ECHO_AUTH_PASSWORD: "auth-session-password-1234", ECHO_DATA_DIR: dir });

test("登录 cookie 和服务端会话都是 365 天", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-auth-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const app = Fastify();
  t.after(() => app.close());
  installAuth(app, env(dir));
  app.get("/api/ping", async () => ({ ok: true }));
  const started = Date.now();
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: "https://echo.example" }, payload: { password: env(dir).ECHO_AUTH_PASSWORD } });
  assert.equal(login.statusCode, 200);
  assert.match(login.headers["set-cookie"], new RegExp(`Max-Age=${YEAR};`));
  const { sessions } = JSON.parse(await readFile(path.join(dir, "auth-sessions.json"), "utf8"));
  assert.equal(sessions.length, 1);
  const expires = sessions[0][1];
  assert.ok(expires >= started + YEAR * 1000 && expires <= Date.now() + YEAR * 1000);

  // 重启后（重新读会话文件）340 天时仍然登录着，366 天时过期
  const cookie = login.headers["set-cookie"].split(";")[0];
  const again = Fastify();
  t.after(() => again.close());
  installAuth(again, env(dir));
  again.get("/api/ping", async () => ({ ok: true }));
  const realNow = Date.now;
  try {
    Date.now = () => started + 340 * 24 * 3600 * 1000;
    assert.equal((await again.inject({ url: "/api/ping", headers: { cookie } })).statusCode, 200);
    Date.now = () => started + 366 * 24 * 3600 * 1000;
    assert.equal((await again.inject({ url: "/api/ping", headers: { cookie } })).statusCode, 401);
  } finally { Date.now = realNow; }
});
