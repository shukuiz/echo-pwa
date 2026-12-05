import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import stickerBackups from "../src/routes/sticker-backups.js";

test("表情图片备份要求登录，限制大小，校验字节并按 SHA-256 去重", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "echo-sticker-backup-"));
  const app = Fastify();
  t.after(async () => { await app.close(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const origin = "https://echo.example.test";
  const password = "test-only-echo-password";
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dataDir });
  await app.register(stickerBackups, { secured, dataDir });
  const catalog = "/api/stickers/backup";
  assert.equal((await app.inject(catalog)).statusCode, 401);
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  assert.equal(login.statusCode, 200);
  const headers = { origin, cookie: login.headers["set-cookie"].split(";")[0] };
  const bytes = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const image = catalog + "/image/" + hash;
  const upload = (payload) => app.inject({ method: "PUT", url: image, payload, headers: { ...headers, "content-type": "application/octet-stream" } });
  assert.equal((await upload(Buffer.alloc(16 * 1024 * 1024 + 1))).statusCode, 413);
  assert.equal((await upload(Buffer.from("GIF89anot the same image"))).statusCode, 400);
  assert.equal((await upload(bytes)).statusCode, 200);
  assert.equal((await upload(bytes)).statusCode, 200);
  assert.deepEqual(await fs.readdir(path.join(dataDir, "sticker-backups", "images")), [hash]);
  assert.equal((await app.inject(image)).statusCode, 401);
  const downloaded = await app.inject({ url: image, headers });
  assert.equal(downloaded.headers["content-type"], "image/gif");
  assert.equal(downloaded.headers["cache-control"], "no-store");
  assert.deepEqual(downloaded.rawPayload, bytes);
  const entry = { group: { id: "group1", name: "一包表情", echo: true }, sticker: { name: "开心", tags: ["笑"] }, original: hash };
  for (const id of ["a", "b"]) {
    assert.equal((await app.inject({ method: "PUT", url: catalog + "/" + id, headers, payload: entry })).statusCode, 200);
  }
  const listing = (await app.inject({ url: catalog, headers })).json().entries;
  assert.deepEqual(listing.map(({ sticker }) => [sticker.id, sticker.name, sticker.tags]).sort(), [["a", "开心", ["笑"]], ["b", "开心", ["笑"]]]);
  assert.equal((await app.inject({ method: "DELETE", url: catalog + "/a", headers })).statusCode, 200);
  assert.deepEqual((await app.inject({ url: catalog, headers })).json().entries.map(({ sticker }) => sticker.id), ["b"]);
});
