import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import webpush from "web-push";

test("空 POST 可试发推送和唤醒主动消息，订阅和设置仍使用 JSON", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-push-"));
  process.env.ECHO_DATA_DIR = dir;
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { default: pushRoute } = await import("../src/routes/push.js");
  const { startProactive } = await import("../src/proactive.js");
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { readChat } = await import("../src/chat-store.js");
  await ensureDataTree(dir);
  await writeJSON(paths.config(dir), { apiKey: "test-key", proxyUrl: "https://model.example/v1", model: "test-model" });
  await app.register(pushRoute);
  await startProactive();
  const setTimeoutReal = globalThis.setTimeout;
  let scheduledWake;
  t.mock.method(globalThis, "setTimeout", (fn, delay, ...args) => {
    if (delay >= 5 * 60_000 && delay <= 6 * 60 * 60_000) scheduledWake = () => fn(...args);
    return setTimeoutReal(fn, delay, ...args);
  });
  const vapid = (await app.inject("/api/push/vapid")).json().publicKey;
  const send = t.mock.method(webpush, "sendNotification", async () => {});
  const subscription = { endpoint: "https://push.example/echo", keys: { p256dh: "a", auth: "b" } };
  const subscribed = await app.inject({ method: "POST", url: "/api/push/subscribe", payload: { subscription } });
  assert.equal(subscribed.statusCode, 200, subscribed.body);
  const check = await app.inject({ method: "POST", url: "/api/push/subscribe", payload: { check: true, subscription } });
  assert.deepEqual(check.json(), { registered: true, publicKey: vapid });

  const enabled = await app.inject({
    method: "PUT", url: "/api/proactive/settings",
    payload: { enabled: true, writer: "decider", quietStart: "00:00", quietEnd: "00:00" },
  });
  assert.equal(enabled.statusCode, 200, enabled.body);
  assert.ok(enabled.json().nextWakeAt > Date.now());
  for (const headers of [{}, { "transfer-encoding": "chunked" }, { "content-type": "application/json" }]) {
    const tested = await app.inject({ method: "POST", url: "/api/push/test", headers });
    assert.equal(tested.statusCode, 200, tested.body);
    assert.deepEqual(tested.json(), { sent: 1, failed: 0, subscriptions: 1 });
  }
  assert.equal(send.mock.calls[0].arguments[2].vapidDetails.publicKey, vapid);
  const testedPayloads = send.mock.calls.map(({ arguments: [, payload] }) => JSON.parse(payload));
  assert.deepEqual(testedPayloads.map(payload => payload.app_badge), [1, 2, 3]);
  assert.ok(testedPayloads.every(payload => !Object.hasOwn(payload.notification, "app_badge")));
  const unsupported = await app.inject({
    method: "POST", url: "/api/push/test", headers: { "content-type": "application/octet-stream" }, payload: "x",
  });
  assert.equal(unsupported.statusCode, 415);

  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ thought: "问候", summary: "想和你说声晚安。", send: true, message: "晚安" }) } }],
  }));
  assert.equal(typeof scheduledWake, "function");
  scheduledWake();
  const automatic = (await app.inject("/api/proactive")).json().log[0];
  assert.equal(automatic.kind, "sent", automatic.reason);
  assert.equal(automatic.forced, false);
  assert.equal((await readChat()).messages.at(-1).proactive, true);
  assert.equal(automatic.proactiveThinking.summary, "想和你说声晚安。");
  assert.deepEqual((await readChat()).messages.at(-1).proactiveThinking, automatic.proactiveThinking);
  const fired = await app.inject({
    method: "POST", url: "/api/proactive/run", headers: { "transfer-encoding": "chunked" },
  });
  assert.equal(fired.statusCode, 200, fired.body);
  assert.equal(fired.json().result.kind, "sent", fired.body);
  assert.equal((await readChat()).messages.at(-1).text, "晚安");
  const [target, payload] = send.mock.calls.at(-1).arguments;
  assert.equal(target.endpoint, subscription.endpoint);
  const notice = JSON.parse(payload);
  assert.equal(notice.notification.body, "晚安");
  assert.equal(notice.app_badge, 5);
  assert.equal(Object.hasOwn(notice.notification, "app_badge"), false);
  await app.inject({ method: "PUT", url: "/api/proactive/settings", payload: { enabled: false } });
  send.mock.restore();
  await t.test("回复仅在后台送达，迟到的前台心跳无效，410 清掉旧订阅", async (t) => {
    const { notifyReply } = await import("../src/reply-notification.js");
    const { pushSubscriptionCount, subscribePush, unsubscribePush, setPushPresence } = await import("../src/push.js");
    const endpoint = "https://push.example/echo";
    const send = t.mock.method(webpush, "sendNotification", async () => {
      throw Object.assign(Error("expired"), { statusCode: 410 });
    });
    await subscribePush({ endpoint, keys: { p256dh: "a", auth: "b" } }, "iPhone");
    try {
      await setPushPresence(true, { clientId: "pwa", revision: 1 });
      await setPushPresence(true, { clientId: "tab", revision: 1 });
      await setPushPresence(false, { clientId: "tab", revision: 2 });
      await notifyReply({ text: "还在看聊天", genId: "foreground" });
      assert.equal(send.mock.callCount(), 0);

      await setPushPresence(false, { clientId: "pwa", revision: 3 });
      await setPushPresence(true, { clientId: "pwa", revision: 2 });
      await notifyReply({ text: "<think>私有思考</think>晚安", genId: "background" });
      assert.equal(send.mock.callCount(), 1);
      const [sub, payload, options] = send.mock.calls[0].arguments;
      assert.equal(sub.endpoint, endpoint);
      assert.ok(options.vapidDetails.publicKey);
      assert.equal(JSON.parse(payload).notification.body, "晚安");
      assert.equal(JSON.parse(payload).echo.url, "/chat?from_push=1&gen=background");
      assert.equal(await pushSubscriptionCount(), 0);
    const check = await app.inject({ method: "POST", url: "/api/push/subscribe", payload: { check: true, subscription } });
    assert.deepEqual(check.json(), { registered: false, publicKey: vapid });
    assert.equal(await pushSubscriptionCount(), 0);
    } finally {
      await unsubscribePush(endpoint);
    }
  });
});
