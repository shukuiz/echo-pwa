import { errorCodes } from "fastify";
import {
  hasPushSubscription,
  pushPublicKey,
  pushTitle,
  pushSubscriptionCount,
  sendPush,
  setPushPresence,
  subscribePush,
  unsubscribePush,
} from "../push.js";
import {
  getProactiveSettings,
  listCustomDeciderModels,
  proactiveStatus,
  saveProactiveSettings,
  testCustomDecider,
  wake,
} from "../proactive.js";

function badInput(reply, message) {
  return reply.code(400).send({ error: "bad_input", message });
}

function validEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.trim() !== endpoint) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export default async function pushRoute(app, { secured }) {
  // 转发层可能用 chunked 发送空 POST，Fastify 仍会走正文解析。
  app.addContentTypeParser("*", { parseAs: "buffer" }, (req, body, done) => {
    if (req.method === "POST" && body.length === 0) return done(null, undefined);
    done(new errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE(req.headers["content-type"]));
  });
  const parseJson = app.getDefaultJsonParser("error", "error");
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    if (req.method === "POST" && body.length === 0) return done(null, undefined);
    parseJson(req, body, done);
  });

  app.get("/api/push/vapid", async () => ({ publicKey: await pushPublicKey() }));

  app.post("/api/push/subscribe", async (req, reply) => {
    const subscription = req.body?.subscription;
    if (!validEndpoint(subscription?.endpoint) ||
        !nonEmptyString(subscription?.keys?.p256dh) ||
        !nonEmptyString(subscription?.keys?.auth)) {
      return badInput(reply, "订阅需要 HTTPS endpoint 和 keys.p256dh、keys.auth");
    }
    if (req.body.check === true) return { registered: await hasPushSubscription(subscription), publicKey: await pushPublicKey() };
    try {
      await subscribePush(subscription, req.headers["user-agent"] || "");
    } catch {
      console.warn("[push] subscribe failed", { status: 500, stage: "storage" });
      return reply.code(500).send({ error: "push_storage", message: "服务器没能保存推送订阅" });
    }
    return { ok: true };
  });

  app.post("/api/push/unsubscribe", async (req, reply) => {
    const endpoint = req.body?.endpoint;
    if (!validEndpoint(endpoint)) return badInput(reply, "endpoint 需要是有效的 HTTPS 地址");
    try {
      await unsubscribePush(endpoint);
    } catch {
      console.warn("[push] unsubscribe failed", { status: 500, stage: "storage" });
      return reply.code(500).send({ error: "push_storage", message: "服务器没能移除推送订阅" });
    }
    return { ok: true };
  });

  app.post("/api/push/presence", async (req, reply) => {
    const { visible, clientId, revision } = req.body || {};
    if (typeof visible !== "boolean") return badInput(reply, "visible 需要是布尔值");
    const tracked = typeof clientId === "string" && /^[a-z0-9-]{1,64}$/i.test(clientId) &&
      Number.isSafeInteger(revision) && revision > 0;
    await setPushPresence(visible, tracked ? { clientId, revision } : undefined);
    return { ok: true };
  });

  app.post("/api/push/test", async () => {
    const { notifyTitle } = await getProactiveSettings();
    const result = await sendPush({
      title: await pushTitle(notifyTitle),
      body: "推送通啦 (｡•̀ᴗ-)✧",
      url: "/proactive",
      tag: "test",
    });
    return { ...result, subscriptions: await pushSubscriptionCount() };
  });

  app.get("/api/proactive", async () => proactiveStatus());

  app.put("/api/proactive/settings", async (req, reply) => {
    try {
      await saveProactiveSettings(req.body);
    } catch (err) {
      if (err.code === "bad_input") return badInput(reply, err.message);
      throw err;
    }
    return proactiveStatus();
  });

  function requireDeciderLogin(_req, reply, done) {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "读取和测试决定模型需要后端启用 Echo 登录" });
    done();
  }

  // API Key 随 POST 正文传递，不放进 URL。
  const deciderOptions = { onRequest: requireDeciderLogin, bodyLimit: 16 * 1024 };
  app.post("/api/proactive/decider/models", deciderOptions, async (req, reply) => {
    try {
      return await listCustomDeciderModels(req.body);
    } catch (err) {
      if (err.code === "bad_input") return badInput(reply, err.message);
      return reply.code(502).send({ error: "model_list_failed", message: err.message });
    }
  });
  app.post("/api/proactive/decider/test", deciderOptions, async (req) => testCustomDecider(req.body));

  app.post("/api/proactive/run", async () => {
    const result = await wake({ manual: true });
    return { result, status: await proactiveStatus() };
  });
}
