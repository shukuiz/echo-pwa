// 聊天记录增量读取：GET /api/chat/history?since=<version>
// 覆盖：不带 since 和以前一样、没变、新增、编辑、删除、重新生成、回复完成后才出现、附件、动作步骤改旧消息、
// 换窗口、看不懂/太旧/被替换的 since 回全量、旧文件（没有 sync）也能接上
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";

/** 前端那边的合并规则（lib/history-delta.ts 同款）：先删、已有的原地换、新的按顺序追加 */
function merge(base, delta) {
  const drop = new Set(delta.deleted);
  const changed = new Map(delta.messages.map(m => [m.id, m]));
  const kept = base.messages.filter(m => !drop.has(m.id)).map(m => changed.get(m.id) ?? m);
  const have = new Set(kept.map(m => m.id));
  return [...kept, ...delta.messages.filter(m => !have.has(m.id))];
}

test("聊天记录 since：增量、没变、删除、编辑、重新生成、附件、换窗与全量兜底", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-history-since-"));
  process.env.ECHO_DATA_DIR = dir;
  const storage = await import("../src/storage.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: windowsRoute } = await import("../src/routes/windows.js");
  const { mutateChat } = await import("../src/chat-store.js");
  const app = Fastify();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await storage.ensureDataTree(dir);
  // 旧版本写下的聊天记录：没有 sync
  await storage.writeJSON(storage.paths.chat(dir), { messages: [
    { id: "old1", role: "user", text: "旧的第一条", at: 1 },
    { id: "old2", role: "echo", text: "第一句。第二句。第三句。", at: 2, status: "done" },
  ] });
  await storage.writeJSON(storage.paths.config(dir), {
    apiMode: "official", model: "test", provider: "openai", officialKeys: {},
    presets: [{ id: "test", name: "mock", apiKey: "test", url: "https://model.example/v1" }],
  });
  await app.register(chatRoute, { secured: true, musicService: { turnContext: async () => ({ hint: "", allowControl: false }) } });
  await app.register(windowsRoute);
  let replyText = "第一版回复";
  let stream;
  const sse = content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
  t.mock.method(global, "fetch", async () => new Response(stream ?? sse(replyText) + "data: [DONE]\n\n"));

  const get = async (since) => {
    const res = await app.inject(since === undefined ? "/api/chat/history" : `/api/chat/history?since=${encodeURIComponent(since)}`);
    assert.equal(res.statusCode, 200);
    return res.json();
  };
  let mirror = await get();
  // 不带 since：字段和以前一样（windowId + messages），只多一个 version，没有 sync / full
  assert.deepEqual(Object.keys(mirror).sort(), ["messages", "version", "windowId"]);
  assert.deepEqual(mirror.messages.map(m => m.id), ["old1", "old2"]);
  const sync = async () => {
    const d = await get(mirror.version);
    if (d.unchanged) { assert.equal(d.version, mirror.version); return d; }
    if (d.full) { mirror = { windowId: d.windowId, messages: d.messages, version: d.version }; return d; }
    assert.equal(d.delta, true);
    const messages = merge(mirror, d);
    assert.equal(messages.length, d.count);
    assert.equal(messages.at(-1)?.id ?? null, d.lastId);
    mirror = { windowId: d.windowId, messages, version: d.version };
    // 合并结果必须和全量一模一样
    assert.deepEqual(messages, (await get()).messages);
    return d;
  };

  // 什么都没变
  assert.deepEqual(await sync(), { windowId: mirror.windowId, version: mirror.version, unchanged: true });

  // 没有版本记录的旧文件被替换时，即使窗口没换，也得重新读全量。
  await storage.writeJSON(storage.paths.chat(dir), { messages: [...mirror.messages, { id: "restored", text: "恢复的旧消息" }] });
  assert.equal((await sync()).full, true);
  assert.equal(mirror.messages.at(-1).id, "restored");

  // 新增（带附件信息）：从旧文件的 rev 0 也能直接取增量。
  const append = payload => app.inject({ method: "POST", url: "/api/chat/messages", payload: { windowId: mirror.windowId, ...payload } });
  assert.equal((await append({ id: "u1", text: "带个文件", imageCount: 2, files: [{ name: "a.txt", chars: 3, bytes: 3 }] })).statusCode, 200);
  assert.deepEqual((await sync()).messages.map(m => m.id), ["u1"]);
  assert.deepEqual(mirror.messages.at(-1).files, [{ name: "a.txt", chars: 3, bytes: 3 }]);
  assert.equal(mirror.messages.at(-1).imageCount, 2);

  // 之后就是真正的增量：只带新的这条
  assert.equal((await append({ id: "u2", text: "第二条", sticker: true })).statusCode, 200);
  let d = await sync();
  assert.equal(d.delta, true);
  assert.deepEqual(d.messages.map(m => m.id), ["u2"]);
  assert.deepEqual(d.deleted, []);
  // 重复发同一个 id 不算改动
  assert.equal((await append({ id: "u2", text: "重复" })).statusCode, 200);
  assert.equal((await sync()).unchanged, true);

  // 如果历史里有逐步增长的消息，同一个 id 只替换，不会追加重复的气泡。
  await mutateChat(c => { c.messages.push({ id: "partial", role: "echo", text: "写", status: "streaming" }); });
  assert.deepEqual((await sync()).messages.map(m => m.text), ["写"]);
  await mutateChat(c => { c.messages.at(-1).text = "写到一半"; });
  assert.deepEqual((await sync()).messages.map(m => m.text), ["写到一半"]);
  await mutateChat(c => { c.messages.at(-1).status = "done"; });
  assert.deepEqual((await sync()).messages.map(m => m.status), ["done"]);

  // 真正的流式回复：生成接口逐步变长，历史接口直到落盘才收到一条完整回复。
  const chat = (payload) => app.inject({ method: "POST", url: "/api/chat", payload: {
    model: "test", modelConnection: "custom:test", streamFormat: "ndjson", chatSteps: true, ...payload,
  } });
  const genId = "g-since-1";
  let upstream;
  stream = new ReadableStream({ start(controller) { upstream = controller; } });
  const push = text => upstream.enqueue(new TextEncoder().encode(text));
  const pending = chat({ genId, ids: { user: "u3", echo: "e3" }, messages: [{ role: "user", text: "你好" }] });
  const waitForText = async text => {
    for (let i = 0; i < 100; i++) {
      const response = await app.inject(`/api/chat/generations/${genId}`);
      const body = response.json();
      if (body.text === text) return assert.equal(body.status, "streaming");
      await delay(10);
    }
    assert.fail(`流式回复未收到：${text}`);
  };
  try {
    push(sse("第一版"));
    await waitForText("第一版");
    assert.deepEqual((await sync()).messages.map(m => m.id), ["u3"]);
    push(sse("回复"));
    await waitForText(replyText);
    assert.equal((await sync()).unchanged, true);
  } finally {
    push("data: [DONE]\n\n");
    upstream.close();
    assert.equal((await pending).statusCode, 200);
    stream = undefined;
  }
  assert.deepEqual((await sync()).messages.map(m => m.id), ["e3"]);
  assert.equal(mirror.messages.at(-1).text, "第一版回复");

  // 回复写完后补上的动作步骤：改的是已有消息，增量里带这条新版本
  assert.equal((await app.inject({ method: "POST", url: "/api/chat/action-step", payload: {
    genId, id: "client-1", kind: "voice", status: "done", startedAt: 1, endedAt: 5,
  } })).statusCode, 200);
  d = await sync();
  assert.deepEqual(d.messages.map(m => m.id), ["e3"]);
  assert.equal(mirror.messages.find(m => m.id === "e3").steps.length, 1);

  // 编辑（删掉一个气泡）：原地替换，顺序不变
  assert.equal((await app.inject({ method: "PATCH", url: "/api/chat/messages/old2", payload: { text: "第一句。第三句。" } })).statusCode, 200);
  d = await sync();
  assert.deepEqual(d.messages.map(m => m.id), ["old2"]);
  assert.equal(mirror.messages[1].text, "第一句。第三句。");
  const persisted = await storage.readJSON(storage.paths.chat(dir));
  assert.equal(persisted.messages.find(m => m.id === "old2").text, "第一句。第三句。");
  assert.equal((await app.inject({ method: "PATCH", url: "/api/chat/messages/old2", payload: { text: "第一句。第三句。" } })).statusCode, 200);
  assert.equal((await get()).messages.filter(m => m.id === "old2").length, 1);

  // 删除
  assert.equal((await app.inject({ method: "DELETE", url: "/api/chat/messages", payload: { ids: ["u1", "old1"] } })).statusCode, 200);
  d = await sync();
  assert.deepEqual(d.messages, []);
  assert.deepEqual(d.deleted.sort(), ["old1", "u1"]);

  // 重新生成：先删旧回复，再用新 id 生成一条
  const before = mirror.version;
  assert.equal((await app.inject({ method: "DELETE", url: "/api/chat/messages", payload: { ids: ["e3"] } })).statusCode, 200);
  replyText = "第二版回复";
  assert.equal((await chat({ genId: "g-since-2", regenerate: true, ids: { user: "u3", echo: "e3b" }, messages: [{ role: "user", text: "你好" }] })).statusCode, 200);
  d = await sync();
  assert.deepEqual(d.deleted, ["e3"]);
  assert.deepEqual(d.messages.map(m => m.id), ["e3b"]);
  assert.equal(mirror.messages.at(-1).text, "第二版回复");

  // 隔了好几版的 since 也能一次补齐
  const skipped = await get(before);
  assert.equal(skipped.delta, true);
  assert.deepEqual(skipped.deleted, ["e3"]);

  // 删掉又用同一个 id 加回来：删除列表和新消息都有它，合并后在末尾
  await mutateChat(c => { c.messages = c.messages.filter(m => m.id !== "u2"); });
  await mutateChat(c => { c.messages.push({ id: "u2", role: "user", text: "又回来了", at: 9 }); });
  d = await sync();
  assert.deepEqual(d.deleted, ["u2"]);
  assert.equal(mirror.messages.at(-1).id, "u2");
  // 奇怪的 id 也照常记版本
  assert.equal((await append({ id: "__proto__", text: "原型" })).statusCode, 200);
  assert.deepEqual((await sync()).messages.map(m => m.id), ["__proto__"]);

  // 有重排时，条数和最后一条可能不变。也要用全量取回正确的顺序。
  await mutateChat(c => { [c.messages[0], c.messages[1]] = [c.messages[1], c.messages[0]]; });
  assert.equal((await sync()).full, true);
  assert.deepEqual(mirror.messages, (await get()).messages);

  // 看不懂、比服务器还新、被替换（epoch 不同）的 since：全量
  for (const bad of ["garbage", `${mirror.windowId}.zzzz.1`, mirror.version.replace(/\d+$/, "999999"), mirror.version + ".extra"]) {
    const full = await get(bad);
    assert.equal(full.full, true, bad);
    assert.deepEqual(full.messages, mirror.messages);
    assert.equal(full.version, mirror.version);
  }
  assert.equal((await app.inject("/api/chat/history?since=a&since=b")).json().full, true);

  // since 比留下的删除记录还旧：全量
  const ancient = mirror.version;
  for (let i = 0; i < 1005; i++) {
    await mutateChat(c => { c.messages.push({ id: "tmp" + i, role: "user", text: "x", at: 10 + i }); });
    await mutateChat(c => { c.messages = c.messages.filter(m => m.id !== "tmp" + i); });
  }
  assert.equal((await get(ancient)).full, true);
  assert.equal((await sync()).full, true);

  // 换窗口：新窗口的 version 窗口号不同，回全量（新窗口是空的）
  const switched = await app.inject({ method: "POST", url: "/api/windows/switch", payload: { skipShadow: true, skipContinuity: true } });
  assert.equal(switched.statusCode, 200, switched.body);
  d = await sync();
  assert.equal(d.full, true);
  assert.equal(d.windowId, "w2");
  assert.deepEqual(d.messages, []);
  assert.equal((await sync()).unchanged, true);
  assert.equal((await append({ id: "n1", text: "新窗口第一条" })).statusCode, 200);
  assert.deepEqual((await sync()).messages.map(m => m.id), ["n1"]);
  assert.equal((await append({ id: "n2", text: "新窗口第二条" })).statusCode, 200);
  assert.deepEqual((await sync()).messages.map(m => m.id), ["n2"]);
});
