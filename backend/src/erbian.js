import { modelFetch } from "./model-usage.js";
import { createHash } from "node:crypto";
import { authHeaders, chatModelUpstream, configForChatModel, configForModelPreset, getConfig } from "./config.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "./connection.js";
import { roleName } from "./role-name.js";
import { DATA_DIR, DEFAULT_AGENTS, paths, readJSON, readText } from "./storage.js";
import { stripThink } from "./thinking.js";
import { indexFile } from "./windows-store.js";
import { activeBookIds, loadBooks, packWorldbooks } from "./worldbooks.js";
import { VOICE_PRESETS } from "./voice.js";

export class ErbianError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function erbianChatConfig(connection, model) {
  if (connection === undefined || connection === "") return getConfig();
  if (typeof connection !== "string" || (model !== undefined && typeof model !== "string")) {
    throw new ErbianError("聊天模型参数不正确");
  }
  try {
    return await configForChatModel(connection, model || "");
  } catch {
    throw new ErbianError("当前聊天窗口的模型连接已不可用");
  }
}

function describeConnection(cfg) {
  const activePreset = cfg.presets.find(preset => preset.id === cfg.activePresetId);
  const provider = { openai: "OpenAI", deepseek: "DeepSeek", anthropic: "Anthropic", codex: "Codex" }[cfg.provider];
  const name = cfg.apiMode === "custom" ? activePreset?.name || "自定义连接" : provider || "聊天连接";
  const model = cfg.apiMode === "codex" ? cfg.codex.model || "默认模型" : cfg.model;
  return [name, model].filter(Boolean).join(" · ");
}

async function activeCharacterCard(limit) {
  // Reading the existing index avoids the ordinary chat window's first-use migration.
  const index = await readJSON(indexFile(DATA_DIR), null);
  const window = Array.isArray(index?.windows) && index.windows.find(w => w.id === index.activeId);
  const ids = activeBookIds(window);
  if (!ids.length) return "";
  const books = (await loadBooks(new Set(ids))).filter(book => book.format.includes("角色卡"));
  return packWorldbooks(books, ids, "", { limit }).text;
}

export async function erbianContext(connection, model) {
  const [cfg, manual, store] = await Promise.all([
    erbianChatConfig(connection, model),
    readText(paths.agents(DATA_DIR), DEFAULT_AGENTS),
    readJSON(paths.store(DATA_DIR), { memory: [] }),
  ]);
  const persona = (Array.isArray(store.memory) ? store.memory : []).filter(item =>
    item?.tab === "persona" && item.status !== "archived" && typeof item.text === "string" && item.text.trim(),
  );
  const importedCard = await activeCharacterCard(cfg.worldbookTokenLimit);
  const card = [manual.trim(), importedCard, ...persona.map(item => [item.title, item.text].filter(Boolean).join("："))].filter(Boolean).join("\n\n");
  const { voice } = cfg;
  const voiceVersion = [voice.baseUrl, voice.groupId, voice.voiceId, voice.ttsModel, voice.speed, voice.language, voice.ttsPrompt];
  return {
    character: roleName(cfg),
    self: "她",
    card,
    voice: {
      voiceId: voice.voiceId,
      ttsModel: voice.ttsModel,
      speed: voice.speed,
      configured: voice.enabled && !!voice.apiKey,
      cacheKey: createHash("sha256").update(JSON.stringify(voiceVersion)).digest("hex").slice(0, 24),
      presets: VOICE_PRESETS,
    },
    connection: describeConnection(cfg),
  };
}

export async function erbianTextConfig(connection, { secured, requireModel = true } = {}) {
  const selection = connection ?? { mode: "chat" };
  let cfg;
  if (selection.mode === "chat") {
    cfg = await erbianChatConfig(selection.chatConnection, selection.chatModel);
  } else if (selection.mode === "preset") {
    if (typeof selection.presetId !== "string" || !selection.presetId) throw new ErbianError("请选择模型预设");
    try { cfg = await configForModelPreset(selection.presetId); }
    catch { throw new ErbianError("模型预设已不可用，请重新选择"); }
  } else if (selection.mode === "custom") {
    if (!secured) throw new ErbianError("单独填写文字接口需要后端启用登录", 403);
    const { url, apiKey, model } = selection;
    if (typeof url !== "string" || url.length > 2048 || /[?#]/.test(url)) throw new ErbianError("请填写有效的接口地址");
    if (typeof apiKey !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(apiKey.trim())) throw new ErbianError("请填写有效的 API Key");
    if (model !== undefined && (typeof model !== "string" || model.length > 200)) throw new ErbianError("请填写有效的模型名");
    const upstream = await chatModelUpstream({ provider: "custom", url, apiKey }).catch(() => null);
    if (!upstream) throw new ErbianError("请填写有效的 HTTP 或 HTTPS 接口地址");
    cfg = { ...upstream, apiMode: "custom", model: model?.trim() };
  } else {
    throw new ErbianError("文字接口选择不正确");
  }

  if (cfg.apiMode === "codex") throw new ErbianError("耳边的文字接口请选择 API 模型预设，或单独填写。Codex 连接无法保证故事仅存在本机");
  if (isSereinGateway(cfg)) throw new ErbianError("请选择独立的文字接口，避免把故事写入聊天网关");
  if (!cfg.apiKey || !/^https?:\/\//i.test(cfg.proxyUrl)) throw new ErbianError("这个文字连接还没接通，请检查接口地址和 API Key");
  if (requireModel && !cfg.model) throw new ErbianError("请填写模型名");
  return cfg;
}

/** 上游错误和异常可能附带提交的文字或凭据，只返回固定说明和状态码。 */
async function requestModel(cfg, suffix, signal, { payload, ms }) {
  const timeout = AbortSignal.timeout(ms);
  const headers = authHeaders(cfg);
  if (payload) headers["Content-Type"] = "application/json";
  try {
    const res = await modelFetch({ kind: "耳边", title: ms === 15000 ? "测试文字接口" : "写耳边台词" }, normalizeBaseUrl(cfg.proxyUrl) + suffix, {
      method: payload ? "POST" : "GET",
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.any([signal, timeout]),
      redirect: "error",
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new ErbianError(`文字接口返回 HTTP ${res.status}`, 502);
    }
    return await res.json();
  } catch (error) {
    if (error instanceof ErbianError) throw error;
    if (signal.aborted) throw new ErbianError("已取消", 499);
    if (timeout.aborted) throw new ErbianError("文字接口请求超时，请重试", 504);
    throw new ErbianError("文字接口未返回可用结果，请检查连接和模型", 502);
  }
}

export async function writeErbianText(cfg, system, user, signal, ms = 120_000) {
  const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: user }];
  const responses = usesChatResponses(cfg.provider, cfg.model);
  const payload = responses ? { model: cfg.model, input: messages, store: false } : {
    model: cfg.model, messages, stream: false,
    ...(cfg.provider === "openai" && { store: false }),
    ...(typeof cfg.temperature === "number" && { temperature: cfg.temperature }),
  };
  const data = await requestModel(cfg, responses ? "/responses" : "/chat/completions", signal, { payload, ms });
  const content = responses
    ? data?.output_text ?? (Array.isArray(data?.output) ? data.output : []).flatMap(item => Array.isArray(item?.content) ? item.content : [])
      .filter(part => part?.type === "output_text" && typeof part.text === "string").map(part => part.text).join("")
    : data?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? stripThink(content).trim().replaceAll(cfg.apiKey, "****") : "";
  if (!text || text.length > 200_000) throw new ErbianError("文字接口没有返回可用的正文", 502);
  if (data?.status === "incomplete" || data?.choices?.[0]?.finish_reason === "length") {
    throw new ErbianError("文字接口提前结束了，请试试较短的篇幅", 502);
  }
  return text;
}

export async function erbianModels(cfg, signal) {
  const data = await requestModel(cfg, "/models", signal, { ms: 15_000 });
  const entries = Array.isArray(data) ? data : data?.data ?? data?.models;
  if (!Array.isArray(entries)) throw new ErbianError("文字接口没有返回可用的模型列表", 502);
  const ids = entries.map(item => typeof item === "string" ? item : item?.id)
    .filter(id => typeof id === "string" && id.trim() && id.length <= 200 && !id.includes(cfg.apiKey));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b)).slice(0, 1000);
}
