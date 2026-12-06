import { postOffice } from "../mail/index.js";

export default async function mailRoute(app, { secured, office = postOffice }) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "邮局需要后端启用 Echo 登录" });
  });

  app.get("/api/mail", req => office.list(req.query?.unread === "1", req.query?.summary === "1"));
  app.post("/api/mail/send", { bodyLimit: 64 * 1024 }, req => office.post(req.body));
  app.get("/api/mail/pending", () => office.pending());
  app.delete("/api/mail/pending/:id", req => office.cancel(req.params.id));
  app.get("/api/mail/quota", () => office.quota());
  app.get("/api/mail/settings", () => office.settings());
  app.put("/api/mail/settings", req => office.saveSettings(req.body));
  app.post("/api/mail/settings/test", () => office.test());
  app.post("/api/mail/request", async (req, reply) => {
    const result = await office.request(req.body);
    return result.pending ? reply.code(202).send(result) : result;
  });
  app.get("/api/mail/:id", req => office.get(req.params.id));
  app.post("/api/mail/:id/resend", req => office.resend(req.params.id));
  app.patch("/api/mail/:id", req => office.patch(req.params.id, req.body));
  app.delete("/api/mail/:id", req => office.remove(req.params.id));
}
