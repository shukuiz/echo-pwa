import { join } from "node:path";
import { affectDreamMaterial, affectEnabled } from "./affect/state.js";
import { getRawConfig } from "./config.js";
import { activeRoleId, checkEventideDream, completeEventideDream, eventideEnabled } from "./eventide.js";
import { localTime } from "./local-time.js";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

const HOUR = 3_600_000;
const file = join(DATA_DIR, "affect", "dreams.json");

export async function checkDream({ now, lastUserAt }) {
  const cfg = await getRawConfig();
  if (!cfg.eventide.dreams) return null;
  if (eventideEnabled(cfg)) return checkEventideDream({ now, lastUserAt });

  // The proactive scheduler has already enforced the quiet hours and send limits.
  if (!lastUserAt || now - lastUserAt < 2 * HOUR || localTime(now).time >= "11:00") return null;
  const roleId = await activeRoleId();
  const last = (await readJSON(file, {}))[roleId];
  if (last && now - last < 24 * HOUR) return null;
  const material = affectEnabled(cfg) ? await affectDreamMaterial(roleId, now).catch(() => ({})) : {};
  const prompt = [
    "梦见一处似曾相识的地方，和她有一个醒来后还记得的片刻。可以从最近一两句对话里借一点素材。",
    material.mood && "可以把睡前的心情化成梦里的气氛：" + material.mood + "。",
    material.openLoop && "梦可轻轻带过还没说完的事：" + material.openLoop,
  ].filter(Boolean).join("\n");
  return { roleId, prompt };
}

export async function completeDream(dream, details) {
  if (dream.id) return completeEventideDream(dream, details);
  const last = await readJSON(file, {});
  await writeJSONAtomic(file, { ...last, [dream.roleId]: details.at }, { mode: 0o600 });
}
