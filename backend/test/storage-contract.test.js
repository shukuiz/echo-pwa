import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

test("legacy chat is adopted by window one and concurrent writes keep both messages", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "echo-arch-storage-"));
  const previous = process.env.ECHO_DATA_DIR;
  process.env.ECHO_DATA_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.ECHO_DATA_DIR;
    else process.env.ECHO_DATA_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });

  const { writeJSON, paths } = await import("../src/storage.js");
  const { readChat, mutateChat } = await import("../src/chat-store.js");
  const { loadIndex } = await import("../src/windows-store.js");
  const { saveMemoryModel } = await import("../src/memory-model-config.js");
  const chat = paths.chat(dir);
  const legacy = { messages: [{ id: "old", role: "user", text: "旧消息", at: 42000 }] };
  await writeJSON(chat, legacy);
  assert.deepEqual(await readChat(), { ...legacy, windowId: "w1" });
  assert.equal(await fs.readFile(chat, "utf8"), JSON.stringify(legacy, null, 2));
  assert.equal((await loadIndex()).windows[0].sereinWindowId, "main");

  await Promise.all([
    mutateChat((record) => { record.messages.push({ id: "new1" }); }),
    mutateChat((record) => { record.messages.push({ id: "new2" }); }),
  ]);
  const updated = await readChat();
  assert.deepEqual(updated.messages.map((message) => message.id), ["old", "new1", "new2"]);
  // 文件里多一份增量读取用的 sync（readChat 不带出来），其余和读到的一样
  const { sync, ...onDisk } = JSON.parse(await fs.readFile(chat, "utf8"));
  assert.deepEqual(onDisk, updated);
  assert.deepEqual([sync.rev, sync.revs], [2, { "m:new1": 1, "m:new2": 2 }]);

  const url = "https://model.example/v1/embeddings";
  await saveMemoryModel("embedding", { url, model: "one", apiKey: "fixture-key" }, {});
  await saveMemoryModel("embedding", { url, model: "two" }, {});
  const configFile = path.join(paths.settings(dir), "memory-models.json");
  assert.equal((await fs.stat(configFile)).mode & 0o777, 0o600);
  assert.equal(await fs.readFile(configFile, "utf8"), JSON.stringify({
    embedding: { url, model: "two", key: "fixture-key" },
  }, null, 2));
});

test("failed atomic replacement keeps the destination and removes its temporary file", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "echo-arch-write-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const { writeJSONAtomic } = await import("../src/storage.js");
  const existing = path.join(dir, "existing");
  await fs.mkdir(existing);
  await assert.rejects(writeJSONAtomic(existing, { data: "uncommitted" }));
  assert.deepEqual(await fs.readdir(dir), ["existing"]);
  assert.ok((await fs.stat(existing)).isDirectory());
});
