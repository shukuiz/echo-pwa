import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("收藏搜索分页沿用旧全量响应，删除游标项后也能继续读", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-favorites-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: route } = await import("../src/routes/favorites.js");
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  await app.register(route);
  const favorites = ["c", "b", "a"].map((id, index) => ({
    id, title: id, note: "", createdAt: index === 2 ? 9 : 10,
    messages: [{ id, role: "user", text: index === 2 ? "另一个收藏" : "同一个词" }],
  }));
  await storage.writeJSON(storage.paths.favorites(dir), { favorites });
  assert.deepEqual((await app.inject("/api/favorites")).json(), { favorites });
  const first = (await app.inject("/api/favorites?limit=1")).json();
  assert.deepEqual(first.favorites.map(row => row.id), ["c"]);
  assert.equal(first.total, 3);
  await app.inject({ method: "DELETE", url: "/api/favorites/c" });
  const next = (await app.inject("/api/favorites?limit=2&cursor=" + encodeURIComponent(first.nextCursor))).json();
  assert.deepEqual(next.favorites.map(row => row.id), ["b", "a"]);
  assert.equal(next.nextCursor, null);
  const search = (await app.inject("/api/favorites?limit=24&q=" + encodeURIComponent("词"))).json();
  assert.deepEqual(search.favorites.map(row => row.id), ["b"]);
  assert.equal(search.total, 1);
  const message = { id: "same", role: "echo", at: 1, text: "第一句。" };
  const added = (await app.inject({ method: "POST", url: "/api/favorites", payload: {
    messages: [{ ...message, voice: true, clipKey: "本机" }, { ...message, voice: false }, { ...message, voice: "true" }],
  } })).json();
  assert.deepEqual(added.messages, [{ ...message, voice: true }, { ...message, voice: false }, message]);
  assert.deepEqual((await app.inject("/api/favorites")).json().favorites[0].messages, added.messages);
});
