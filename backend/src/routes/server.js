import { createCodexReader } from "../server/codex.js";
import { createMetricsSampler } from "../server/metrics.js";
import { allowedService, createServiceReader } from "../server/services.js";

export default async function serverRoute(app, {
  secured = false, metrics = createMetricsSampler(), units = createServiceReader(), codex = createCodexReader(),
} = {}) {
  // The global login hook protects the routes in production. The legacy direct mode has no sessions.
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ error: "echo_login_required", message: "请登录 Echo" });
  });
  app.addHook("onClose", async () => metrics.close());
  if (secured) await metrics.initialize();

  app.get("/api/server/overview", () => metrics.overview());
  app.get("/api/server/services", () => {
    void metrics.observe();
    return units.services();
  });
  app.get("/api/server/services/:id/logs", (req, reply) => {
    if (!allowedService(req.params.id)) return reply.code(404).send({ error: "not_found", message: "找不到该服务" });
    void metrics.observe();
    return units.readLogs(req.params.id, req.query.errors === "1");
  });
  app.get("/api/server/codex", () => {
    void metrics.observe();
    return codex.status();
  });
}
