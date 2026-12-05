import { album as defaultAlbum, AlbumError, ALBUM_LIMIT } from "../album.js";

import { albumChat } from "../album-chat.js";

export default async function albumRoute(app, { secured, service = defaultAlbum, interactions = albumChat } = {}) {
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AlbumError) return reply.code(error.statusCode).send({ error: error.code, message: error.message });
    if (error.statusCode === 413) return reply.code(413).send({ error: "too_large", message: "图片体积太大" });
    req.log.error(error);
    return reply.code(500).send({ error: "album_error", message: "相册暂时不可用" });
  });
  const requireLogin = () => {
    if (!secured) throw new AlbumError(401, "album_login", "相册互动需要后端开启登录");
  };
  app.get("/api/album/chat-settings", async () => { requireLogin(); return interactions.settings(); });
  app.put("/api/album/chat-settings", async req => { requireLogin(); return interactions.configure(req.body); });
  app.get("/api/album/decision/:id", async req => {
    requireLogin();
    return { status: await interactions.decision(req.params.id) };
  });
  app.post("/api/album/share", { bodyLimit: 4096 }, async req => { requireLogin(); return interactions.stage(req.body); });
  app.get("/api/album/list", async req => {
    const items = await service.list();
    const who = req.query?.who || "all";
    return { items: who === "all" ? items : items.filter(item => item.who === who), total: items.length, limit: ALBUM_LIMIT };
  });
  app.get("/api/album/file/:id", async (req, reply) => {
    const { buffer, type } = await service.readImage(req.params.id);
    return reply.type(type).header("Cache-Control", "private, max-age=3600").header("X-Content-Type-Options", "nosniff").send(buffer);
  });
  app.get("/api/album/thumb/:id", async (req, reply) => (
    reply.type("image/webp").header("Cache-Control", "private, max-age=3600").send(await service.thumb(req.params.id))
  ));
  app.post("/api/album/save", { bodyLimit: 4 * 1024 * 1024 + 4096 }, async req => (await service.save([req.body]))[0]);
  app.post("/api/album/batch", { bodyLimit: 40 * 1024 * 1024 }, async req => ({ items: await service.save(req.body?.items) }));
  app.patch("/api/album/:id", { bodyLimit: 8192 }, req => service.update(req.params.id, req.body));
  app.delete("/api/album/:id", req => service.remove(req.params.id, { original: req.query?.original === "1" }));
}
