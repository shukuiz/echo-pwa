import { createReadStream } from "node:fs";
import { mkdir, writeFile, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { root } from "./library.js";
import { rooms } from "./scene.js";
import { problem } from "./models.js";
const folder = path.join(root, "uploads");
export function assets(app) {
  app.get("/api/offline/cubism-core", async (req, res) => {
    const file = path.join(root, "live2dcubismcore.min.js");
    if (!(await stat(file).catch(() => null))) throw problem("未安装 Cubism Core", 404);
    return res.type("text/javascript").send(createReadStream(file));
  });
  app.get("/api/offline/rooms/:id/:file", async (req, res) => {
    const { id, file } = req.params;
    if (!Object.hasOwn(rooms, id) || !/^(?:manifest\.json|[a-f0-9]{16}\.(?:html|mp3|jpg|js|vrma|glb))$/.test(file))
      throw problem("资源不存在", 404);
    const p = path.join(root, "rooms", id, file);
    if (!(await stat(p).catch(() => null))) throw problem("房间资源未部署", 404);
    const ext = file.split(".").pop();
    return res
      .header("Cache-Control", ext === "json" ? "no-store" : "private, max-age=31536000, immutable")
      .type(
        {
          html: "text/html; charset=utf-8",
          json: "application/json",
          jpg: "image/jpeg",
          mp3: "audio/mpeg",
          js: "text/javascript",
        }[ext] || "application/octet-stream",
      )
      .send(createReadStream(p));
  });
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: 4 * 1024 * 1024 },
    (_, b, done) => done(null, b),
  );
  // Chunks fit under the proxy's request size limit. No user filename becomes a path.
  app.post("/api/offline/uploads", async (req, res) => {
    const { id, offset } = req.query;
    const key = id || randomUUID();
    if (!/^[a-f0-9-]{36}$/.test(key) || !Buffer.isBuffer(req.body)) throw problem("上传格式错误");
    await mkdir(folder, { recursive: true });
    const file = path.join(folder, key);
    const size = id ? (await stat(file)).size : 0;
    if (size !== Number(offset) || size + req.body.length > 80 * 1024 * 1024)
      throw problem("上传超限或分片顺序错误");
    await writeFile(file, req.body, { flag: id ? "a" : "wx", mode: 0o600 });
    return { id: key };
  });
  app.get("/api/offline/uploads/:id", async (req, res) => {
    if (!/^[a-f0-9-]{36}$/.test(req.params.id)) throw problem("找不到立绘");
    return res
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .type("application/octet-stream")
      .send(createReadStream(path.join(folder, req.params.id)));
  });
}
