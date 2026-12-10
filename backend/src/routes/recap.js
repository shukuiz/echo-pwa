import { editRecap, rebuildRecap, recapStatus } from "../recap.js";

export default async function recapRoute(app, { secured } = {}) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
  });

  const handle = action => async (req, reply) => {
    try { return await action(req.body ?? {}); }
    catch (error) {
      if (error.statusCode === 400 || error.statusCode === 409) {
        return reply.code(error.statusCode).send({ message: error.message });
      }
      return reply.code(500).send({ message: "小本本暂时无法读写，请稍后重试" });
    }
  };

  app.get("/api/recap", handle(recapStatus));
  app.put("/api/recap", { bodyLimit: 24 * 1024 }, handle(editRecap));
  app.post("/api/recap/rebuild", { bodyLimit: 4096 }, handle(rebuildRecap));
}
