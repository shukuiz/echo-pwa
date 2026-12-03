import fs from "node:fs/promises";
import { paths, readJSON, writeJSONAtomic, uid, safeJoin, DATA_DIR } from "./storage.js";

let queue = Promise.resolve();

export function mutateFiles(fn, dir = DATA_DIR) {
  const run = queue.then(async () => {
    const index = await readJSON(paths.filesIndex(dir), []);
    const result = await fn(index);
    if (result !== undefined) await writeJSONAtomic(paths.filesIndex(dir), index);
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

export function createStoredFile({ id = uid(), kind, name, via, content, category, at = Date.now() }, dir = DATA_DIR) {
  return mutateFiles(async index => {
    const existing = index.find(row => row.id === id);
    if (existing) return existing;
    const stored = `${id}-${String(name).replace(/[^\w.\-一-龥]/g, "_")}`;
    const file = safeJoin(paths.files(dir), stored);
    await fs.writeFile(file, content, "utf8");
    const meta = { id, kind, name, via, at, stored, ...(category ? { category } : {}) };
    index.unshift(meta);
    return meta;
  }, dir);
}
