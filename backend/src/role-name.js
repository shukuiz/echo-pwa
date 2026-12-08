import { DATA_DIR, paths, readJSON } from "./storage.js";

export const roleName = (cfg, fallback = "祂") => cfg?.charName?.trim() || fallback;

export async function readRoleName(dir = DATA_DIR, fallback = "祂") {
  return roleName(await readJSON(paths.config(dir), {}), fallback);
}
