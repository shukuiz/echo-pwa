import fs from "node:fs/promises";
import path from "node:path";
import { paths, readJSON, writeJSONAtomic, DATA_DIR, uid } from "./storage.js";
import { lehuiGallery, lehuiAlbumId } from "./lehui-gallery.js";
import { albumThumbnail } from "./album-thumbnail.js";

export const ALBUM_LIMIT = 1000;
export const albumId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,60}$/.test(id);
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const MAX_IMAGE = 3 * 1024 * 1024;
const short = (value, length) => typeof value === "string" ? value.trim().slice(0, length) : "";
const latest = (a, b) => b.at - a.at;

export class AlbumError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const missing = () => new AlbumError(404, "not_found", "找不到这张图");

function newImage(input) {
  const { who, dataUrl } = input || {};
  const match = typeof dataUrl === "string" && /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/=]+)$/i.exec(dataUrl);
  if (!["mine", "echo"].includes(who) || !match) throw new AlbumError(400, "bad_input", "请选择可用的图片");
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > MAX_IMAGE) throw new AlbumError(413, "too_large", "单张图片须在 3MB 以内");
  const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
  const { windowId, firstId, lastId, count, summary } = input.chat || {};
  const source = short(input.source, 50) || "upload";
  const chat = source === "chat-shot" && albumId(firstId) && albumId(lastId) && Number.isInteger(count) && count > 0
    ? { ...(albumId(windowId) ? { windowId } : {}), firstId, lastId, count, ...(who === "echo" ? { summary: short(summary, 240) } : {}) }
    : undefined;
  return { buffer, item: {
    id: uid(), who, ...(input.savedBy === "echo" || input.savedBy === "mine" ? { savedBy: input.savedBy } : {}), title: short(input.title, 100), at: Date.now(), size: buffer.length, source, ext,
    ...(chat ? { chat } : {}), ...(who === "echo" && input.caption ? { caption: short(input.caption, 200) } : {}),
  } };
}

export function createAlbum({ dir = DATA_DIR, makeThumbnail = albumThumbnail } = {}) {
  const gallery = lehuiGallery(dir);
  const indexFile = paths.albumIndex(dir);
  const originalDir = path.join(paths.albumDir(dir), "files");
  const thumbDir = path.join(paths.albumDir(dir), "thumbs");
  const originalPath = (item) => path.join(originalDir, `${item.id}.${MIME[item.ext] ? item.ext : "png"}`);
  const thumbPath = (id) => path.join(thumbDir, id + ".webp");
  let writes = Promise.resolve();
  function serialize(task) {
    const result = writes.then(task);
    writes = result.catch(() => {});
    return result;
  }
  async function index() {
    const data = await readJSON(indexFile, {});
    return { ...data, items: Array.isArray(data?.items) ? data.items : [] };
  }
  const linked = async data => (await gallery.list(data.hiddenLehui)).map(item => ({ ...item, ...data.lehuiDetails?.[item.id] }));
  const list = async (who = "all") => {
    const data = await index();
    return [...data.items, ...(who === "echo" ? [] : await linked(data))]
      .filter(item => who === "all" || who === item.who).sort(latest);
  };
  const find = async id => {
    if (!albumId(id)) throw missing();
    const data = await index();
    const item = data.items.find(entry => entry.id === id) ||
      (lehuiAlbumId(id) && (await linked(data)).find(entry => entry.id === id));
    if (!item) throw missing();
    return item;
  };
  const readImage = async (id) => {
    const item = await find(id);
    if (item.source === "lehui" && lehuiAlbumId(id)) return gallery.open(id).catch(error => {
      if (error.code === "ENOENT") throw missing();
      throw error;
    });
    const buffer = await fs.readFile(originalPath(item)).catch(error => {
      if (error.code === "ENOENT") throw missing();
      throw error;
    });
    return { buffer, type: MIME[item.ext] || MIME.png };
  };
  async function generateThumb(id, buffer) {
    const data = await makeThumbnail(buffer);
    await fs.mkdir(thumbDir, { recursive: true });
    await fs.writeFile(thumbPath(id), data);
    return data;
  }
  return {
    list, find, readImage,
    async thumb(id) {
      await find(id);
      return serialize(async () => {
        const cached = await fs.readFile(thumbPath(id)).catch(error => {
          if (error.code !== "ENOENT") throw error;
        });
        if (cached) return cached;
        const { buffer } = await readImage(id);
        return generateThumb(id, buffer);
      });
    },
    save(inputs) {
      return serialize(async () => {
        if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > ALBUM_LIMIT)
          throw new AlbumError(400, "bad_input", "每次可存 1 到 1000 张");
        const data = await index();
        if (data.items.length + (await linked(data)).length + inputs.length > ALBUM_LIMIT)
          throw new AlbumError(409, "album_full", "相册快满了（上限 1000 张），请先腾出一些空间");
        const photos = inputs.map(newImage);
        const written = [];
        try {
          await fs.mkdir(originalDir, { recursive: true });
          for (const { item, buffer } of photos) {
            written.push(item);
            try {
              await generateThumb(item.id, buffer);
            } catch (error) {
              if (error.code === "MODULE_NOT_FOUND" || error.code === "EACCES" || error.code === "ENOSPC") throw error;
              throw new AlbumError(422, "bad_image", "这张图片无法读取");
            }
            await fs.writeFile(originalPath(item), buffer);
          }
          const items = photos.map(photo => photo.item);
          data.items = [...items, ...data.items].sort(latest);
          await writeJSONAtomic(indexFile, data);
          return items;
        } catch (error) {
          await Promise.allSettled(written.flatMap(item => [originalPath(item), thumbPath(item.id)].map(file => fs.rm(file, { force: true }))));
          throw error;
        }
      });
    },
    update(id, input) {
      return serialize(async () => {
        const data = await index();
        const item = await find(id);
        const isLinked = item.source === "lehui" && lehuiAlbumId(id);
        const writable = isLinked ? { ...data.lehuiDetails?.[id] } : data.items.find(entry => entry.id === id);
        if (typeof input?.note === "string") writable.note = short(input.note, 1000);
        if (typeof input?.favorite === "boolean") writable.favorite = input.favorite;
        if (isLinked) data.lehuiDetails = { ...data.lehuiDetails, [id]: writable };
        await writeJSONAtomic(indexFile, data);
        return { ...item, ...writable };
      });
    },
    remove(id, { original = false } = {}) {
      return serialize(async () => {
        const data = await index();
        const item = await find(id);
        if (item.source === "lehui" && lehuiAlbumId(id)) {
          if (original) await gallery.remove(id);
          data.hiddenLehui = [...new Set([...(data.hiddenLehui || []), id])];
          if (data.lehuiDetails) delete data.lehuiDetails[id];
          await writeJSONAtomic(indexFile, data);
          await fs.rm(thumbPath(id), { force: true }).catch(() => {});
          return { ok: true };
        }
        data.items = data.items.filter(entry => entry.id !== id);
        await writeJSONAtomic(indexFile, data);
        await Promise.allSettled([originalPath(item), thumbPath(id)].map(file => fs.rm(file, { force: true })));
        return { ok: true };
      });
    },
  };
}

export const album = createAlbum();
