// 后端配置读写：API Key / 接口地址只存后端 settings，绝不进前端代码、不进 Git、不打印日志
import { randomBytes } from "node:crypto";
import { paths, readJSON, writeJSONAtomic, DATA_DIR } from "./storage.js";
import { normThinking } from "./thinking.js";
import { DEFAULT_CODEX, normCodex } from "./codex.js";
import { DEFAULT_TIMEOUTS, normTimeouts } from "./timeouts.js";
import { normalizeBaseUrl, sereinMemorySettings } from "./connection.js";
import { DEFAULT_VOICE, normVoice, publicVoice } from "./voice.js";
import { DEFAULT_WORLDBOOK_TOKEN_LIMIT, isWorldbookTokenLimit } from "./worldbooks.js";
import { normRecapSettings, saveRecapKey } from "./recap-settings.js";

// 官方接口地址：官方 API 模式下固定使用，不需要用户填写
// Anthropic 走官方 OpenAI 兼容层（https://api.anthropic.com/v1/），复用同一套 /chat/completions 转发
export const OFFICIAL_BASES = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com/v1",
  anthropic: "https://api.anthropic.com/v1",
};
export const OFFICIAL_PROVIDERS = Object.keys(OFFICIAL_BASES);
const MAX_PRESETS = 20;
const DEFAULT_EVENTIDE = { enabled: false, adult: true, dreams: true, callWords: "" };
const DEFAULT_MOOD = { engine: "affect", explicit: false };
const MOOD_ENGINES = new Set(["affect", "eventide", "off"]);
const MAX_CALL_WORDS_LENGTH = 500;

const DEFAULT_CONFIG = {
  apiMode: "official", // official | custom | codex（ChatGPT 订阅，走服务器上的 codex app-server）
  codex: { ...DEFAULT_CODEX }, // Codex 连接：{ model, effort, showThinking }
  voice: { ...DEFAULT_VOICE }, // 语音：{ enabled, baseUrl, apiKey, groupId, ttsModel, asrModel, voiceId, speed }
  timeouts: { ...DEFAULT_TIMEOUTS }, // 回复等待（秒）：{ firstToken, codexFirstToken, stall, total }
  worldbookTokenLimit: DEFAULT_WORLDBOOK_TOKEN_LIMIT,
  sereinHookEnabled: true,
  eventide: DEFAULT_EVENTIDE,
  mood: DEFAULT_MOOD,
  provider: "openai", // 官方模式下的厂商：openai | deepseek | anthropic
  officialKeys: {}, // { openai: "sk-…", deepseek: "…", anthropic: "…" } 各官方 Key 分开保存，切换不丢
  officialModels: {},
  officialThinking: {}, // { openai: {mode, format, effort, budget, extra, cotPrompt} } 每个官方连接各自的思考设置
  presets: [], // 自定义预设：[{ id, name, url, apiKey, model?, thinking? }]
  activePresetId: "",
  anthropicWorkspaceId: "", // 可选：未限定 workspace 的 Claude 个人/服务账户 Key 需要带 anthropic-workspace-id
  model: "gpt-4o-mini",
  models: ["gpt-4o-mini", "gpt-4o", "deepseek-chat"],
  codexEnabled: true,
  claudeEnabled: true,
  defaultHand: "claude",
  quietThink: true,
  showStatusBar: true,
  mute: false,
  tools: {},
  charName: "", // 角色名：界面上显示的名字（没填就显示「祂」）
  modelPresets: [], // 模型预设：[{ id, name, note, mode: official|custom|codex, provider?, presetId?, model, speed? }]
  activeModelPresetId: "",
  temperature: null, // 全局温度：null = 跟随模型默认（不发这个参数）；0~2 = 所有模型都用这个
};
const MAX_MODEL_PRESETS = 20;

/** 模型预设：把「哪个连接 + 哪个模型」存成一个名字，悬浮球里一点就换 */
function normModelPreset(p, raw) {
  if (!p || typeof p !== "object") return null;
  const mode = p.mode === "custom" || p.mode === "codex" ? p.mode : "official";
  const out = {
    id: typeof p.id === "string" && /^[a-z0-9]{4,24}$/.test(p.id) ? p.id : presetId(),
    name: String(p.name || "").trim().slice(0, 20) || "未命名",
    note: String(p.note || "").trim().slice(0, 120),
    mode,
    model: String(p.model || "").trim().slice(0, 200),
  };
  if (mode === "official") out.provider = OFFICIAL_PROVIDERS.includes(p.provider) ? p.provider : "openai";
  if (mode === "custom") {
    if (!raw.presets.some((c) => c.id === p.presetId)) throw new Error(`「${out.name}」用的自定义连接不存在了`);
    out.presetId = p.presetId;
  }
  if (p.speed && typeof p.speed === "object") {
    out.speed = { firstMs: Number(p.speed.firstMs) || 0, totalMs: Number(p.speed.totalMs) || 0, cps: Number(p.speed.cps) || 0, at: Number(p.speed.at) || 0 };
  }
  return out;
}

/** 温度：null / 空 = 跟随模型；数字夹在 0~2，保留两位小数 */
export function normTemperature(v) {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error("温度需要是 0 到 2 之间的数字");
  return Math.round(Math.min(2, Math.max(0, n)) * 100) / 100;
}

/** 把模型预设套到配置上：切连接 + 切模型 */
export function applyModelPresetTo(next, mp) {
  next.apiMode = mp.mode;
  if (mp.mode === "official") next.provider = mp.provider;
  if (mp.mode === "custom") next.activePresetId = mp.presetId;
  if (mp.mode === "codex") { if (mp.model) next.codex = normCodex({ ...next.codex, model: mp.model }, next.codex); }
  else if (mp.model) setActiveModel(next, mp.model);
  next.activeModelPresetId = mp.id;
}

/** 测速用：不改存盘的配置，算出「如果用这个模型预设」的完整配置 */
export async function configForModelPreset(id) {
  const raw = await getRawConfig();
  const mp = (raw.modelPresets || []).find((x) => x.id === id);
  if (!mp) throw new Error("预设不存在");
  const next = structuredClone(raw);
  applyModelPresetTo(next, mp);
  const up = activeUpstream(next);
  return { ...next, provider: up.kind, proxyUrl: up.proxyUrl, apiKey: up.apiKey, thinking: activeThinking(next, up), modelPreset: mp };
}

/** 测完速记到预设上 */
export async function saveModelPresetSpeed(id, speed) {
  return updateConfig((raw) => {
    const mp = (raw.modelPresets || []).find((x) => x.id === id);
    if (mp) mp.speed = { ...speed, at: Date.now() };
    return raw;
  });
}

export const presetId = () => randomBytes(6).toString("hex");

/** 旧版单 Key / 单地址配置迁移为「官方 Key」或「自定义预设」 */
function migrate(raw) {
  if (raw.apiMode) return raw;
  const next = { ...raw };
  const legacyKey = String(raw.apiKey || "");
  const legacyUrl = normalizeBaseUrl(raw.proxyUrl);
  const official = OFFICIAL_PROVIDERS.includes(raw.provider) && OFFICIAL_BASES[raw.provider];
  if (!legacyUrl || (official && normalizeBaseUrl(official) === legacyUrl)) {
    next.apiMode = "official";
    next.provider = official ? raw.provider : "openai";
    next.officialKeys = legacyKey ? { [next.provider]: legacyKey } : {};
  } else {
    const id = "legacy";
    next.apiMode = "custom";
    next.provider = official ? raw.provider : "openai";
    next.officialKeys = {};
    next.presets = [{ id, name: "默认预设", url: legacyUrl, apiKey: legacyKey }];
    next.activePresetId = id;
  }
  delete next.apiKey;
  delete next.proxyUrl;
  return next;
}

/** 读取存盘的原始配置（含全部 Key，仅后端内部使用） */
export async function getRawConfig() {
  const raw = await readJSON(paths.config(DATA_DIR), {});
  const stored = migrate(raw);
  const engine = MOOD_ENGINES.has(stored.mood?.engine) ? stored.mood.engine : DEFAULT_MOOD.engine;
  return { ...DEFAULT_CONFIG, ...stored, officialKeys: { ...stored.officialKeys }, officialModels: { ...stored.officialModels }, officialThinking: { ...stored.officialThinking }, presets: stored.presets || [], codex: normCodex(stored.codex), voice: normVoice(stored.voice), timeouts: normTimeouts(stored.timeouts, undefined, { lenient: true }),
    recap: normRecapSettings(stored.recap),
    worldbookTokenLimit: isWorldbookTokenLimit(stored.worldbookTokenLimit) ? stored.worldbookTokenLimit : DEFAULT_WORLDBOOK_TOKEN_LIMIT,
    mood: {
      engine,
      explicit: stored.mood?.explicit === true,
    },
    eventide: {
      enabled: engine === "eventide", adult: stored.eventide?.adult !== false,
      dreams: stored.eventide?.dreams !== false,
      callWords: typeof stored.eventide?.callWords === "string" ? stored.eventide.callWords.trim().slice(0, MAX_CALL_WORDS_LENGTH) : "",
    } };
}

/** 当前生效的上游：官方厂商或选中的自定义预设 */
export function activeUpstream(raw) {
  if (raw.apiMode === "codex") return { kind: "codex", proxyUrl: "", apiKey: "" };
  if (raw.apiMode === "custom") {
    const preset = raw.presets.find((p) => p.id === raw.activePresetId);
    return { kind: "custom", preset, proxyUrl: preset ? normalizeBaseUrl(preset.url) : "", apiKey: preset?.apiKey || "" };
  }
  const provider = OFFICIAL_PROVIDERS.includes(raw.provider) ? raw.provider : "openai";
  return { kind: provider, proxyUrl: OFFICIAL_BASES[provider], apiKey: raw.officialKeys?.[provider] || "" };
}

/** 当前连接的思考设置（没设置过 = 关） */
export function activeThinking(raw, up = activeUpstream(raw)) {
  const t = up.preset ? up.preset.thinking : raw.officialThinking?.[up.kind];
  return { ...normThinking(null, t), saved: !!(t && typeof t === "object") };
}

/** 读取完整配置：附带当前生效的 provider / proxyUrl / apiKey / thinking，供聊天与模型请求使用 */
export async function getConfig() {
  const raw = await getRawConfig();
  const up = activeUpstream(raw);
  return { ...raw, provider: up.kind, proxyUrl: up.proxyUrl, apiKey: up.apiKey, thinking: activeThinking(raw, up) };
}

/** Per-request window selection uses configured connections without changing the global default. */
export async function configForChatModel(connection, model) {
  if (typeof connection !== "string" || typeof model !== "string" || model.length > 200) throw Error("模型参数不对");
  const raw = await getRawConfig();
  const preset = raw.presets.find((item) => "custom:" + item.id === connection);
  const provider = OFFICIAL_PROVIDERS.find((item) => "official:" + item === connection);
  if (connection === "codex") {
    raw.apiMode = "codex";
    raw.codex = normCodex({ ...raw.codex, model });
  } else if (preset) {
    raw.apiMode = "custom";
    raw.activePresetId = preset.id;
    raw.model = model || preset.model || raw.model;
  } else if (provider) {
    raw.apiMode = "official";
    raw.provider = provider;
    raw.model = model || raw.officialModels[provider] || raw.model;
  } else throw Error("连接不存在");
  const up = activeUpstream(raw);
  return { ...raw, provider: up.kind, proxyUrl: up.proxyUrl, apiKey: up.apiKey, thinking: activeThinking(raw, up) };
}

/** 合并写入原始配置 */
export async function saveRawConfig(next) {
  const clean = { ...next };
  delete clean.apiKey;
  delete clean.proxyUrl;
  await writeJSONAtomic(paths.config(DATA_DIR), clean);
  return clean;
}

let pendingWrite = Promise.resolve();

function updateConfig(change) {
  const result = pendingWrite.then(async () => saveRawConfig(await change(await getRawConfig())));
  pendingWrite = result.then(() => {}, () => {});
  return result;
}

function setActiveModel(config, model) {
  const { kind, preset } = activeUpstream(config);
  if (kind === "codex") return; // Codex 的模型单独存在 config.codex.model
  config.model = model;
  if (preset) preset.model = model;
  else if (kind !== "custom") config.officialModels[kind] = model;
  if (model && !config.models.includes(model)) config.models = [model, ...config.models];
}

function configuredModel(config) {
  const { kind, preset } = activeUpstream(config);
  return kind === "custom" ? preset?.model : config.officialModels[kind];
}

function draftModel(model) {
  const value = typeof model === "string" ? model.trim() : "";
  if (!value || value.length > 200) throw new Error("请输入聊天模型，最多 200 个字符");
  return value;
}

/** 处理设置页的修改；返回新原始配置。抛出带 message 的错误表示参数不合法 */
export async function applySettingsPatch(body) {
  return updateConfig(async (next) => {
    const previous = activeUpstream(next);
    const official = body.officialConnection;

    if (body.apiMode === "official" || body.apiMode === "custom" || body.apiMode === "codex") next.apiMode = body.apiMode;
    if (body.codex !== undefined) next.codex = normCodex(body.codex, next.codex);
    if (body.voice !== undefined) next.voice = normVoice(body.voice, next.voice);
    if (body.timeouts !== undefined) next.timeouts = normTimeouts(body.timeouts, next.timeouts);
    if (body.recap !== undefined) next.recap = normRecapSettings(body.recap, next.recap, { strict: true });
    if (body.sereinHookEnabled !== undefined) {
      if (typeof body.sereinHookEnabled !== "boolean") throw new Error("请选择是否接入 Serein 记忆");
      next.sereinHookEnabled = body.sereinHookEnabled;
    }
    if (body.mood !== undefined) {
      const patch = body.mood;
      if (!patch || typeof patch !== "object" || Array.isArray(patch) ||
          Object.entries(patch).some(([key, value]) => !Object.hasOwn(DEFAULT_MOOD, key) ||
            (key === "engine" ? !MOOD_ENGINES.has(value) : typeof value !== "boolean"))) {
        throw new Error("情绪引擎设置格式不正确");
      }
      next.mood = { ...next.mood, ...patch };
    }
    if (body.eventide !== undefined) {
      const patch = body.eventide;
      if (!patch || typeof patch !== "object" || Array.isArray(patch) ||
          Object.entries(patch).some(([key, value]) => !Object.hasOwn(DEFAULT_EVENTIDE, key) || typeof value !== typeof DEFAULT_EVENTIDE[key])) {
        throw new Error("晚潮设置格式不正确");
      }
      next.eventide = { ...next.eventide, ...patch };
      if (patch.enabled !== undefined && body.mood?.engine === undefined)
        next.mood.engine = patch.enabled ? "eventide" : "off";
      next.eventide.callWords = next.eventide.callWords.trim();
      if (next.eventide.callWords.length > MAX_CALL_WORDS_LENGTH) throw new Error("称呼触发词最多 500 个字符");
    }
    // Keep the old client setting in sync with the three-way selector.
    next.eventide.enabled = next.mood.engine === "eventide";
    if (body.worldbookTokenLimit !== undefined) {
      if (!isWorldbookTokenLimit(body.worldbookTokenLimit)) throw new Error("世界书每轮上限要填非负整数");
      next.worldbookTokenLimit = body.worldbookTokenLimit;
    }
    if (OFFICIAL_PROVIDERS.includes(body.provider)) next.provider = body.provider;
    if (typeof body.activePresetId === "string") {
      if (body.activePresetId && !next.presets.some((p) => p.id === body.activePresetId)) throw new Error("连接不存在");
      next.activePresetId = body.activePresetId;
    }

    if (official) {
      const { provider, model, apiKey, anthropicWorkspaceId, activate, thinking } = official;
      if (!OFFICIAL_PROVIDERS.includes(provider)) throw new Error("未知的官方服务");
      next.officialModels[provider] = draftModel(model);
      if (thinking !== undefined) next.officialThinking[provider] = normThinking(thinking, next.officialThinking[provider]);
      if (typeof apiKey === "string") next.officialKeys[provider] = apiKey.trim();
      if (provider === "anthropic" && typeof anthropicWorkspaceId === "string") {
        next.anthropicWorkspaceId = anthropicWorkspaceId.trim();
      }
      if (activate === true) {
        next.apiMode = "official";
        next.provider = provider;
      }
    }

    // 旧接口写入当前连接的 Key，保留其请求格式。
    const active = activeUpstream(next);
    if (typeof body.apiKey === "string") {
      const key = body.apiKey.trim();
      if (active.preset) active.preset.apiKey = key;
      else if (active.kind === "custom") throw new Error("请先新建或选择一个自定义连接");
      else next.officialKeys[active.kind] = key;
    }

    if (typeof body.anthropicWorkspaceId === "string") next.anthropicWorkspaceId = body.anthropicWorkspaceId.trim();
    if (Array.isArray(body.models)) next.models = body.models.filter((m) => typeof m === "string" && m);
    const switched = previous.kind !== active.kind || previous.preset?.id !== active.preset?.id;
    if (switched) {
      if (previous.preset) previous.preset.model ||= next.model;
      else if (previous.kind !== "custom" && previous.kind !== "codex") next.officialModels[previous.kind] ||= next.model;
    }
    if (switched || typeof body.model === "string" || official?.provider === active.kind) {
      setActiveModel(next, typeof body.model === "string" ? body.model : configuredModel(next) || next.model);
    }
    for (const k of ["codexEnabled", "claudeEnabled", "quietThink", "showStatusBar", "mute"]) {
      if (body[k] !== undefined) next[k] = !!body[k];
    }
    if (body.defaultHand === "codex" || body.defaultHand === "claude") next.defaultHand = body.defaultHand;
    if (body.tools && typeof body.tools === "object") next.tools = body.tools;
    for (const key of ["avatarMe", "avatarEcho"]) {
      if (body[key] === undefined) continue;
      const image = body[key];
      if (image !== "" && (typeof image !== "string" || image.length > 128_000 || !/^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(image))) {
        throw new Error("头像需要是裁剪后的 JPEG 图片");
      }
      next[key] = image;
    }
    if (body.temperature !== undefined) next.temperature = normTemperature(body.temperature);
    if (typeof body.charName === "string") next.charName = body.charName.trim().slice(0, 20);
    if (Array.isArray(body.modelPresets)) {
      if (body.modelPresets.length > MAX_MODEL_PRESETS) throw new Error(`最多保存 ${MAX_MODEL_PRESETS} 个模型预设`);
      const keep = new Map((next.modelPresets || []).map((x) => [x.id, x]));
      next.modelPresets = body.modelPresets.map((p) => normModelPreset({ ...(keep.get(p?.id)?.speed && !p?.speed ? { speed: keep.get(p.id).speed } : {}), ...p }, next)).filter(Boolean);
      if (!next.modelPresets.some((x) => x.id === next.activeModelPresetId)) next.activeModelPresetId = "";
    }
    if (typeof body.useModelPreset === "string") {
      const mp = (next.modelPresets || []).find((x) => x.id === body.useModelPreset);
      if (!mp) throw new Error("预设不存在");
      if (mp.mode === "custom" && !next.presets.some((c) => c.id === mp.presetId)) throw new Error("这个预设用的连接已经删掉了");
      applyModelPresetTo(next, mp);
    } else if (body.apiMode !== undefined || body.model !== undefined || body.activePresetId !== undefined || official) {
      // 手动换了连接 / 模型：就不再算「正在用某个预设」
      const mp = (next.modelPresets || []).find((x) => x.id === next.activeModelPresetId);
      const up = activeUpstream(next);
      const still = mp && mp.mode === next.apiMode && (mp.mode !== "official" || mp.provider === up.kind) &&
        (mp.mode !== "custom" || mp.presetId === next.activePresetId) &&
        (!mp.model || (mp.mode === "codex" ? next.codex?.model === mp.model : next.model === mp.model));
      if (!still) next.activeModelPresetId = "";
    }
    if (body.recap?.siliconflowKey !== undefined) await saveRecapKey(body.recap.siliconflowKey);
    return next;
  });
}

function checkUrl(url) {
  const text = String(url || "").trim();
  let parsed;
  try { parsed = new URL(text); } catch {}
  if (!parsed || !/^https?:\/\//i.test(text) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("请输入 HTTP 或 HTTPS 接口地址，地址不能含有账号、参数或片段");
  }
  return normalizeBaseUrl(parsed.href);
}

/** 旧客户端默认设为当前，新设置页显式保存或切换。 */
export async function createPreset({ name, url, apiKey, model, thinking, activate = true }) {
  return updateConfig((raw) => {
    if (activate) {
      setActiveModel(raw, raw.model);
    }
    const preset = appendPreset(raw, { name, url, apiKey, model, thinking });
    if (activate) {
      raw.activePresetId = preset.id;
      raw.apiMode = "custom";
    }
    if (activate && preset.model) setActiveModel(raw, preset.model);
    return raw;
  });
}

function appendPreset(raw, { name, url, apiKey, model, thinking }) {
  if (raw.presets.length >= MAX_PRESETS) throw new Error(`最多保存 ${MAX_PRESETS} 个连接`);
  const preset = {
    id: presetId(),
    name: String(name || "").trim().slice(0, 40) || "未命名连接",
    url: checkUrl(url),
    apiKey: String(apiKey || "").trim(),
    ...(model !== undefined ? { model: draftModel(model) } : {}),
    ...(thinking !== undefined ? { thinking: normThinking(thinking) } : {}),
  };
  raw.presets.push(preset);
  return preset;
}

/** 钥匙串关联随连接一同写盘。重复同步同一条记录时复用现有关联。 */
export async function linkKeychainPreset(entry, sourceId) {
  return updateConfig((raw) => {
    if (raw.presets.some((item) => item.keychainId === entry.id)) return raw;
    const preset = sourceId
      ? raw.presets.find((item) => item.id === sourceId)
      : appendPreset(raw, { name: entry.name, url: entry.apiUrl, apiKey: entry.apiKey });
    if (!preset || (sourceId && (preset.keychainId || checkUrl(preset.url) !== entry.apiUrl || preset.apiKey !== entry.apiKey))) {
      throw new Error("接口预设已修改，请重新导入");
    }
    preset.keychainId = entry.id;
    return raw;
  });
}

export async function syncKeychainPreset(entry) {
  return updateConfig((raw) => {
    const preset = raw.presets.find((item) => item.keychainId === entry.id);
    if (preset && preset.keychainKeyRevision !== entry.revision) {
      preset.url = checkUrl(entry.apiUrl);
      preset.apiKey = entry.apiKey;
      preset.keychainKeyRevision = entry.revision;
    }
    return raw;
  });
}

export async function unlinkKeychainPresets(ids) {
  return updateConfig((raw) => {
    for (const preset of raw.presets) {
      if (ids.has(preset.keychainId)) {
        delete preset.keychainId;
        delete preset.keychainKeyRevision;
      }
    }
    return raw;
  });
}

/** 修改预设；apiKey 不传表示不改 */
export async function updatePreset(id, patch) {
  return updateConfig((raw) => {
    const preset = raw.presets.find((item) => item.id === id);
    if (!preset) throw new Error("连接不存在");
    if (typeof patch.name === "string") preset.name = patch.name.trim().slice(0, 40) || preset.name;
    if (typeof patch.url === "string") {
      const url = checkUrl(patch.url);
      if (url !== normalizeBaseUrl(preset.url)) preset.apiKey = "";
      preset.url = url;
    }
    if (typeof patch.apiKey === "string") preset.apiKey = patch.apiKey.trim();
    if (patch.model !== undefined) preset.model = draftModel(patch.model);
    if (patch.thinking !== undefined) preset.thinking = normThinking(patch.thinking, preset.thinking);
    if (patch.activate === true && activeUpstream(raw).preset !== preset) {
      if (!preset.model) throw new Error("请先设置默认聊天模型");
      setActiveModel(raw, raw.model);
      raw.activePresetId = preset.id;
      raw.apiMode = "custom";
    }
    if (preset.model && activeUpstream(raw).preset === preset) setActiveModel(raw, preset.model);
    return raw;
  });
}

/** 删除预设；删掉的是当前预设时自动切到剩下的第一个 */
export async function deletePreset(id) {
  return updateConfig((raw) => {
    if (!raw.presets.some((p) => p.id === id)) throw new Error("连接不存在");
    raw.presets = raw.presets.filter((p) => p.id !== id);
    if (raw.activePresetId === id) {
      raw.activePresetId = raw.presets[0]?.id || "";
      if (raw.apiMode === "custom" && configuredModel(raw)) setActiveModel(raw, configuredModel(raw));
    }
    return raw;
  });
}

/** 只在草稿仍使用同一个地址时使用该连接的已存 Key。 */
export async function chatModelUpstream({ provider, presetId, url, apiKey, anthropicWorkspaceId }) {
  const raw = await getRawConfig();
  if (OFFICIAL_PROVIDERS.includes(provider)) {
    return {
      provider,
      proxyUrl: OFFICIAL_BASES[provider],
      apiKey: typeof apiKey === "string" ? apiKey.trim() : raw.officialKeys[provider] || "",
      anthropicWorkspaceId: typeof anthropicWorkspaceId === "string" ? anthropicWorkspaceId.trim() : raw.anthropicWorkspaceId,
    };
  }
  if (provider !== "custom") throw new Error("未知的聊天服务");
  const preset = raw.presets.find((item) => item.id === presetId);
  const proxyUrl = checkUrl(url);
  return {
    provider,
    proxyUrl,
    apiKey: typeof apiKey === "string" ? apiKey.trim() : proxyUrl === normalizeBaseUrl(preset?.url) ? preset?.apiKey || "" : "",
  };
}

/** 构造上游请求的认证头：统一 Bearer；Anthropic 未限定 workspace 的 Key 需额外带 anthropic-workspace-id */
export function authHeaders(cfg) {
  const h = { Authorization: `Bearer ${cfg.apiKey}` };
  if (cfg.provider === "anthropic" && cfg.anthropicWorkspaceId) {
    h["anthropic-workspace-id"] = cfg.anthropicWorkspaceId;
  }
  return h;
}

export function maskKey(key) {
  if (!key) return "";
  return key.length > 7 ? `${key.slice(0, 3)}****${key.slice(-4)}` : "****";
}

/** 供前端读取的脱敏配置：不回传任何 Key 明文 */
export function publicConfig(raw) {
  const up = activeUpstream(raw);
  const { officialKeys, presets, ...rest } = raw;
  const codex = normCodex(raw.codex);
  // Codex 模式下，聊天页顶部显示的是 Codex 的模型
  if (up.kind === "codex") Object.assign(rest, { model: codex.model || "Codex 默认模型", models: [codex.model || "Codex 默认模型"] });
  delete rest.apiKey;
  delete rest.proxyUrl;
  delete rest.voice; // 语音 Key 只经 publicVoice() 脱敏后返回
  return {
    ...rest,
    provider: OFFICIAL_PROVIDERS.includes(raw.provider) ? raw.provider : "openai",
    proxyUrl: up.proxyUrl,
    officialBases: OFFICIAL_BASES,
    officialKeyMasks: Object.fromEntries(OFFICIAL_PROVIDERS.map((p) => [p, maskKey(officialKeys?.[p])])),
    presets: presets.map((p) => ({
      id: p.id, name: p.name, url: p.url, hasKey: !!p.apiKey, keyMask: maskKey(p.apiKey),
      ...(p.keychainId ? { keychainId: p.keychainId } : {}),
      model: p === up.preset ? raw.model : p.model || "",
      thinking: normThinking(null, p.thinking),
    })),
    officialThinking: Object.fromEntries(OFFICIAL_PROVIDERS.map((p) => [p, normThinking(null, raw.officialThinking?.[p])])),
    codex,
    voice: publicVoice(normVoice(raw.voice)),
    timeouts: normTimeouts(raw.timeouts, undefined, { lenient: true }),
    defaultTimeouts: DEFAULT_TIMEOUTS,
    hasKey: up.kind === "codex" || !!up.apiKey,
    apiKeyMask: maskKey(up.apiKey),
    thoughtTranslationReady: Boolean(process.env.ECHO_CF_ACCOUNT_ID && process.env.ECHO_CF_TRANSLATE_TOKEN),
    ...sereinMemorySettings(up),
  };
}
