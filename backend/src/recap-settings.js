import { entryInput, keychainStore } from "./keychain-store.js";
import { DATA_DIR, paths, readJSON } from "./storage.js";

export const DEFAULT_RECAP = Object.freeze({
  enabled: true,
  remind300: true,
  provider: "agy",
  agyModel: "gemini-4-carbon-low",
  siliconflowModel: "Qwen/Qwen3.5-35B-A3B",
});

export const SILICONFLOW_ORIGIN = "https://api.siliconflow.cn";
const KEY_ID = "siliconflow";
const credentials = keychainStore({ scope: "recap" });
const fields = Object.keys(DEFAULT_RECAP);

export function normRecapSettings(input, previous = DEFAULT_RECAP, { strict = false } = {}) {
  const next = { ...previous };
  if (input === undefined) return next;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    if (strict) throw new Error("小本本设置格式不正确");
    return next;
  }
  for (const field of fields) {
    if (!Object.hasOwn(input, field)) continue;
    const value = typeof input[field] === "string" ? input[field].trim() : input[field];
    const valid = typeof DEFAULT_RECAP[field] === "boolean" ? typeof value === "boolean"
      : field === "provider" ? ["agy", "siliconflow"].includes(value)
      : typeof value === "string" && /^[\w][\w./:-]{0,199}$/.test(value);
    if (valid) next[field] = value;
    else if (strict) throw new Error("请检查小本本开关、整理服务或模型名称");
  }
  return next;
}

export async function readRecapConfig() {
  const raw = await readJSON(paths.config(DATA_DIR), {});
  return { ...raw, recap: normRecapSettings(raw.recap) };
}

const readEntry = async () => (await credentials.read()).find(entry => entry.id === KEY_ID);
export const recapKeyTail = async () => (await readEntry())?.keyTail ?? null;

export async function recapSiliconflowKey() {
  const entry = await readEntry();
  return entry ? credentials.secret(entry) : "";
}

export async function saveRecapKey(apiKey) {
  const entry = entryInput(KEY_ID, {
    apiKey, name: "小本本 · 硅基流动", website: SILICONFLOW_ORIGIN, apiUrl: SILICONFLOW_ORIGIN + "/v1",
  });
  try {
    await credentials.transaction(async (entries, persist) => {
      entries.set(KEY_ID, await credentials.seal(entry));
      await persist();
    });
  } catch {
    throw new Error("小本本的 API Key 没能存进钥匙串，请稍后重试");
  }
}
