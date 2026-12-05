import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const lehuiAlbumId = id => typeof id === "string" && uuid.test(id);
export function lehuiGallery(dir = DATA_DIR) {
  const root = path.join(dir, "lehui");
  const images = path.join(root, "images");
  const image = id => path.join(images, id);
  const meta = id => image(id) + ".album.json";
  const missing = error => { if (error.code !== "ENOENT") throw error; };
  return {
    async list(hidden = [], onlyId) {
      const files = onlyId ? [onlyId] : await fs.readdir(images).catch(error => missing(error) || []);
      const ids = files.filter(id => lehuiAlbumId(id) && !hidden.includes(id));
      if (!ids.length) return [];
      const worlds = await readJSON(path.join(root, "worlds.json"), []);
      const output = [];
      for (const id of ids) {
        const stat = await fs.stat(image(id)).catch(missing);
        if (!stat?.isFile()) continue;
        const info = await readJSON(meta(id), {});
        const world = worlds.find(entry => entry.imageId === id);
        output.push({ id, who: "mine", source: "lehui", at: info.at || stat.mtimeMs, size: stat.size,
          title: info.title || world?.song?.name || world?.name || "场景画",
        });
      }
      return output;
    },
    track(id, world) {
      const title = [world?.song?.name, world?.name].filter(Boolean).join(" / ").slice(0, 220);
      return writeJSONAtomic(meta(id), { title, at: Date.now() }, { mode: 0o600 });
    },
    async open(id) {
      const buffer = await fs.readFile(image(id));
      const type = buffer[0] === 0xff && buffer[1] === 0xd8 ? "image/jpeg" : buffer.toString("ascii", 0, 4) === "RIFF" ? "image/webp" : "image/png";
      return { buffer, type };
    },
    async remove(id) {
      await fs.rm(image(id), { force: true });
      await Promise.allSettled([meta(id), image(id) + ".prompt.txt"].map(file => fs.rm(file, { force: true })));
    },
  };
}
