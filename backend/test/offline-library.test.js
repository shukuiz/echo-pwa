import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";

test("场次存档 · 预览、检索、并发版本、分支、重复封存、卡片、备份清理", async (t) => {
  const root = (process.env.ECHO_DATA_DIR = await mkdtemp(join(tmpdir(), "echo-offline-library-")));
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  const { ensureDataTree } = await import("../src/storage.js");
  await ensureDataTree(root);
  const { default: route } = await import("../src/routes/offline.js");
  const { readChat } = await import("../src/chat-store.js");
  const { backup, continuity } = await import("../src/offline/library.js");
  await app.register(route);
  async function request(method, path, payload, status = 200) {
    const res = await app.inject({ method, url: "/api/offline/" + path, payload });
    assert.equal(res.statusCode, status, res.body.slice(0, 160));
    return res.json();
  }
  const s = await request("POST", "import", {
    title: "旧花房",
    turns: [{ input: "花开了吗", versions: [{ text: "开了", scene: { room: "snow" } }] }],
  });
  assert.equal((await request("GET", "library?q=" + encodeURIComponent("花开"))).items[0].sessionId, s.sessionId);
  const ref = { sessionId: s.sessionId, revision: s.revision };
  const branch = await request("PUT", "session", { ...ref, operation: "branch", index: 0 });
  assert.notEqual(branch.sessionId, s.sessionId);
  await request("PUT", "session", { ...ref, mark: "开了" });
  await request("PUT", "session", { ...ref, scene: { room: "bed" } }, 409);
  const b = { ...ref, revision: 1, carry: true, summary: "看见玫瑰开花。" };
  await request("POST", "end", b);
  await request("POST", "end", b);
  assert.equal((await readChat()).messages.filter((m) => m.offline?.kind === "seal").length, 1);
  assert.match(await continuity(s.role, s.name), /玫瑰/);
  const sealed = await request("GET", "sessions/" + s.sessionId);
  const resumed = await request("PUT", "session", {
    sessionId: s.sessionId,
    revision: sealed.revision,
    resume: true,
  });
  assert.equal(resumed.sealed, undefined);
  assert.equal(resumed.turns.length, 1);
  await backup();
  await request("DELETE", "sessions/" + s.sessionId);
  await request("GET", "sessions/" + s.sessionId, undefined, 404);
  assert.equal((await request("GET", "library")).items.length, 2);
  assert.equal(
    (await readChat()).messages.some((m) => m.offline?.id === s.sessionId),
    false,
  );
  assert.equal(await continuity(s.role, s.name), "");
  const folder = join(root, "offline", "backups");
  const file = (await readdir(folder))[0];
  assert.ok(file);
  assert.equal((await readFile(join(folder, file), "utf8")).includes(s.sessionId), false);
  await request("GET", "rooms/bed/secret.html", undefined, 404);
  await request("GET", "rooms/other/manifest.json", undefined, 404);
});
