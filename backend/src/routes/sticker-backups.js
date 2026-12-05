import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DATA_DIR, readJSON, writeJSONAtomic } from "../storage.js";

const MAX_IMAGE = 16 * 1024 * 1024;
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-z0-9]{1,40}$/i;

function imageType(bytes) {
  const ascii = (start, end) => bytes.toString("ascii", start, end);
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12))) return "image/avif";
}

function entryOf(id, body) {
  const { group, sticker, original, still } = body || {};
  if (!idPattern.test(id) || typeof group?.id !== "string" || !idPattern.test(group.id) ||
    typeof group.name !== "string" || typeof sticker?.name !== "string" ||
    !Array.isArray(sticker.tags) || typeof original !== "string" || !digestPattern.test(original) ||
    (still !== undefined && (typeof still !== "string" || !digestPattern.test(still)))) return;
  return {
    group: { id: group.id, name: group.name.slice(0, 50), echo: group.echo === true },
    sticker: {
      id, groupId: group.id, name: sticker.name.slice(0, 50),
      tags: sticker.tags.filter((tag) => typeof tag === "string").slice(0, 12).map((tag) => tag.slice(0, 40)),
      url: typeof sticker.url === "string" && /^https?:\/\//i.test(sticker.url) ? sticker.url.slice(0, 2048) : undefined,
      hash: typeof sticker.hash === "string" && digestPattern.test(sticker.hash) ? sticker.hash : undefined,
      recognized: sticker.recognized === true, manualName: sticker.manualName === true, manualTags: sticker.manualTags === true,
      suggestedGroup: typeof sticker.suggestedGroup === "string" ? sticker.suggestedGroup.slice(0, 40) : undefined,
      sight: typeof sticker.sight === "string" && sticker.sight.trim() ? sticker.sight.trim().slice(0, 120) : undefined,
      favorite: sticker.favorite === true,
    },
    original,
    still,
  };
}

export default async function stickerBackups(app, { secured, dataDir = DATA_DIR }) {
  const directory = path.join(dataDir, "sticker-backups");
  const images = path.join(directory, "images");
  const entries = path.join(directory, "entries");
  const entryFile = (id) => path.join(entries, id + ".json");

  function requireLogin(_req, reply, done) {
    if (!secured) { reply.code(401).send({ error: "echo_login_required", message: "请先配置 Echo 登录" }); return; }
    done();
  }
  const privateRoute = { onRequest: requireLogin };
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_IMAGE }, (_req, body, done) => done(null, body));

  app.put("/api/stickers/backup/image/:hash", { ...privateRoute, bodyLimit: MAX_IMAGE }, async (req, reply) => {
    const { hash } = req.params;
    const bytes = req.body;
    if (!digestPattern.test(hash) || !Buffer.isBuffer(bytes) || !imageType(bytes) ||
      createHash("sha256").update(bytes).digest("hex") !== hash) {
      return reply.code(400).send({ message: "表情图片格式或校验值不对" });
    }
    const file = path.join(images, hash);
    if (await fs.access(file).then(() => true, () => false)) return { ok: true };
    await fs.mkdir(images, { recursive: true, mode: 0o700 });
    const temporary = path.join(images, "." + randomUUID());
    try {
      await fs.writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
    return { ok: true };
  });

  app.get("/api/stickers/backup/image/:hash", privateRoute, async (req, reply) => {
    const { hash } = req.params;
    if (!digestPattern.test(hash)) return reply.code(404).send();
    const bytes = await fs.readFile(path.join(images, hash)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    const type = bytes && imageType(bytes);
    if (!type || createHash("sha256").update(bytes).digest("hex") !== hash) return reply.code(404).send();
    return reply.type(type).header("X-Content-Type-Options", "nosniff").send(bytes);
  });

  app.get("/api/stickers/backup", privateRoute, async () => {
    const names = await fs.readdir(entries).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    const catalog = [];
    for (const name of names) {
      if (!name.endsWith(".json") || !idPattern.test(name.slice(0, -5))) continue;
      const entry = await readJSON(path.join(entries, name), null);
      if (entry) catalog.push(entry);
    }
    return { entries: catalog };
  });

  app.put("/api/stickers/backup/:id", { ...privateRoute, bodyLimit: 8 * 1024 }, async (req, reply) => {
    const entry = entryOf(req.params.id, req.body);
    if (!entry) return reply.code(400).send({ message: "表情备份信息不对" });
    for (const hash of [entry.original, entry.still].filter(Boolean)) {
      if (!await fs.access(path.join(images, hash)).then(() => true, () => false)) {
        return reply.code(409).send({ message: "请先上传表情图片" });
      }
    }
    await writeJSONAtomic(entryFile(req.params.id), entry, { mode: 0o600 });
    return { ok: true };
  });

  app.delete("/api/stickers/backup/:id", privateRoute, async (req, reply) => {
    if (!idPattern.test(req.params.id)) return reply.code(404).send();
    await fs.rm(entryFile(req.params.id), { force: true });
    return { ok: true };
  });
}
