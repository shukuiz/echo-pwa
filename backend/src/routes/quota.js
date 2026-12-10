import { createCodexQuotaReader, readAiStudioQuota } from "../quota.js";

export default async function quotaRoute(app, {
  secured, aiStudio = readAiStudioQuota, codex = createCodexQuotaReader(),
} = {}) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
  });

  app.get("/api/quota/aistudio", () => aiStudio());
  app.get("/api/quota/aistudio/model", async (req, reply) => {
    const model = typeof req.query?.name === "string" ? req.query.name : "";
    if (!model) return reply.code(400).send({ message: "请提供模型名称" });
    const result = await aiStudio({ model });
    return result ?? reply.code(404).send({ message: "没有这个模型的额度记录" });
  });
  app.get("/api/quota/aistudio/model/:model", async (req, reply) => {
    const result = await aiStudio({ model: req.params.model });
    return result ?? reply.code(404).send({ message: "没有这个模型的额度记录" });
  });
  app.get("/api/quota/codex", (req) => codex({ fresh: req.query?.fresh === "1" }));
}
