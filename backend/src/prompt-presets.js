import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { paths, DATA_DIR, writeJSONAtomic } from "./storage.js";
import { builtinById, builtinEntries } from "./preset-catalog.js";
import { defaultEntries } from "./prompt-preset-default.js";

const FORMAT = "echo-prompt-preset";
const VERSION = 1;
const [manual, ...otherBuiltins] = builtinEntries;
const defaultOpening = defaultEntries.filter(entry => entry.section === "opening");
const defaultTail = defaultEntries.filter(entry => entry.section === "tail");
const initial = { revision: 0, selectedId: null, presets: [
  { id: "living-v2", name: "活人感 v2", connections: [], entries: [manual, ...defaultOpening, ...otherBuiltins.filter(entry => entry.section === "opening"), ...defaultTail, ...otherBuiltins.filter(entry => entry.section === "tail")] },
] };

const badRequest = message => Object.assign(new Error(message), { statusCode: 400 });
const validId = id => typeof id === "string" && /^[\w-]{1,80}$/.test(id);
const validName = name => typeof name === "string" && !!name.trim() && name.trim().length <= 80;
const validConnection = id => typeof id === "string" && /^(codex|official:[\w-]+|custom:[\w-]+)$/.test(id) && id.length <= 120;

function normalizeEntries(value) {
  if (!Array.isArray(value) || value.length > 100 + builtinEntries.length) throw badRequest("一套最多有 100 个自定义条目");
  const seen = new Set();
  const entries = value.map(entry => {
    if (!validId(entry?.id) || seen.has(entry.id) || typeof entry.enabled !== "boolean")
      throw badRequest("预设里有无效或重复的条目");
    seen.add(entry.id);
    const builtin = builtinById.get(entry.id);
    if (builtin) return { ...builtin, enabled: entry.enabled };
    if (!validName(entry.name) || typeof entry.content !== "string" || entry.content.length > 32_000 ||
        !["opening", "tail"].includes(entry.section) || !["system", "user", "assistant"].includes(entry.role))
      throw badRequest("条目名字、内容、位置或身份有误");
    return { id: entry.id, name: entry.name.trim(), content: entry.content, section: entry.section, role: entry.role, enabled: entry.enabled };
  });
  if (entries.filter(entry => entry.name).length > 100) throw badRequest("一套最多有 100 个自定义条目");
  return ["opening", "tail"].flatMap(section => {
    const group = entries.filter(entry => entry.section === section);
    for (const entry of builtinEntries.filter(item => item.section === section && !seen.has(item.id))) {
      if (entry.id === "manual") group.unshift({ ...entry });
      else group.push({ ...entry });
    }
    return group;
  });
}

export function uniquePresetName(name, presets) {
  const names = new Set(presets.map(preset => preset.name));
  let candidate = name;
  for (let n = 2; names.has(candidate); n++) {
    const suffix = ` (${n})`;
    candidate = name.slice(0, 80 - suffix.length) + suffix;
  }
  return candidate;
}

export function exportPromptPreset({ name, entries }) {
  return { format: FORMAT, version: VERSION, name, entries };
}

export function importPromptPreset(text, presets) {
  let value;
  try { value = JSON.parse(text); }
  catch { throw badRequest("这段文字读不成 JSON，请选预设 App 导出的文件。"); }
  if (value?.format !== FORMAT) throw badRequest("请导入预设 App 导出的 JSON。酒馆预设文件暂时无法导入。");
  if (value.version !== VERSION) throw badRequest("这份预设的版本暂不支持，请更新 App 后再试。");
  if (!validName(value.name)) throw badRequest("这份预设缺少有效的名称。");
  return { id: randomUUID(), name: uniquePresetName(value.name.trim(), presets), connections: [], entries: normalizeEntries(value.entries) };
}

function normalizePresets(value) {
  if (!Array.isArray(value) || value.length > 50) throw badRequest("预设最多保存 50 套");
  const ids = new Set();
  const names = new Set();
  const connections = new Set();
  return value.map(preset => {
    if (!validId(preset?.id) || ids.has(preset.id) || !validName(preset.name))
      throw badRequest("预设的名字或编号有误");
    const name = preset.name.trim();
    if (names.has(name)) throw badRequest("已经有一套叫这个名字的预设");
    ids.add(preset.id);
    names.add(name);
    if (!Array.isArray(preset.connections)) throw badRequest("跟随接口的格式有误");
    for (const id of preset.connections) {
      if (!validConnection(id) || connections.has(id)) throw badRequest("同一个接口只能跟随一套预设");
      connections.add(id);
    }
    return { id: preset.id, name, connections: preset.connections, entries: normalizeEntries(preset.entries) };
  });
}

export function createPromptPresetStore(dir = DATA_DIR) {
  const file = paths.promptPresets(dir);
  let pending = Promise.resolve();
  const read = async () => {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  };
  function update(change) {
    const result = pending.then(async () => {
      const stored = await read();
      const state = stored || structuredClone(initial);
      const next = change(state);
      if (next !== stored) await writeJSONAtomic(file, next, { mode: 0o600 });
      return next;
    });
    pending = result.catch(() => {});
    return result;
  }
  function replace(revision, change) {
    return update(state => {
      if (revision !== state.revision)
        throw Object.assign(new Error("预设刚在别处改过，已刷新，请再试一次"), { statusCode: 409 });
      const next = change(state);
      const presets = normalizePresets(next.presets);
      if (next.selectedId !== null && !presets.some(preset => preset.id === next.selectedId)) throw badRequest("找不到选中的预设");
      return { revision: state.revision + 1, selectedId: next.selectedId, presets };
    });
  }
  return {
    get: async () => (await read()) || update(state => state),
    save: (body) => replace(body?.revision, () => body),
    import: (body) => replace(body?.revision, state => ({ ...state, presets: [...state.presets, importPromptPreset(body.text, state.presets)] })),
  };
}

export const promptPresets = createPromptPresetStore();
export const presetConnection = cfg => cfg.provider === "custom" ? "custom:" + cfg.activePresetId
  : cfg.provider === "codex" ? "codex" : "official:" + cfg.provider;

export function choosePromptPreset(state, connection) {
  return state.presets.find(preset => preset.connections.includes(connection))
    || state.presets.find(preset => preset.id === state.selectedId);
}

export function usesPromptPreset(preset) {
  // 全开且无自定义正文时走原拼法，调过的内置顺序等预设真正生效后才使用。
  return !!preset?.entries.some(entry => entry.name ? entry.enabled && entry.content.trim() : !entry.enabled);
}

export async function activePromptPreset(cfg) {
  const selected = choosePromptPreset(await promptPresets.get(), presetConnection(cfg));
  return usesPromptPreset(selected) ? selected : null;
}
