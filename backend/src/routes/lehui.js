import { lehui as defaultLehui, LehuiError } from "../lehui.js";
import { MusicError } from "../music.js";

export default async function lehuiRoute(app, { secured, service = defaultLehui }) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "乐会需要后端启用 Echo 登录" });
  });
  app.setErrorHandler((error, _req, reply) => {
    const known = error instanceof LehuiError || error instanceof MusicError;
    const message = known ? error.message : error.statusCode === 413 ? "提交内容太长" : "乐会请求失败，请稍后重试";
    return reply.code(known ? error.statusCode : error.statusCode === 413 ? 413 : 502).send({ message });
  });

  app.get("/api/lehui/worlds", () => service.list());
  app.post("/api/lehui/worlds", { bodyLimit: 8192 }, req => service.save("", req.body));
  app.put("/api/lehui/worlds/:id", { bodyLimit: 8192 }, req => service.save(req.params.id, req.body));
  app.get("/api/lehui/workshops/:id", req => service.workshop.read(req.params.id));
  app.patch("/api/lehui/workshops/:id", { bodyLimit: 24 * 1024 }, req => service.workshop.change(req.params.id, req.body));
  app.post("/api/lehui/workshops/:id/publish", req => service.workshop.publish(req.params.id));
  app.get("/api/lehui/worlds/:id/story", req => service.history(req.params.id));
  app.delete("/api/lehui/worlds/:id/story", req => service.resetStory(req.params.id));
  app.delete("/api/lehui/worlds/:id", req => service.remove(req.params.id));
  app.post("/api/lehui/song", { bodyLimit: 8192 }, req => service.song(req.body?.share));
  app.get("/api/lehui/train-song", () => service.trainSong());
  app.get("/api/lehui/music/:id", async (req, reply) => {
    const { buffer, contentType } = await service.track(req.params.id);
    return reply.type(contentType).send(buffer);
  });
  app.get("/api/settings/lehui-images", () => service.settings());
  app.put("/api/settings/lehui-images", { bodyLimit: 16384 }, req => service.saveSettings(req.body));
  app.post("/api/lehui/images", { bodyLimit: 32 * 1024 }, async (req, reply) =>
    reply.code(202).send(await service.startImage(req.body)));
  app.get("/api/lehui/image-jobs/:id", req => service.imageJob(req.params.id));
  app.get("/api/lehui/images/:id/prompt", req => service.readPrompt(req.params.id));
  app.get("/api/lehui/images/:id", async (req, reply) => {
    const { type, buffer } = await service.readImage(req.params.id);
    return reply.type(type).header("X-Content-Type-Options", "nosniff").send(buffer);
  });
}
