import { modelFetch, codexTurn } from "./model-usage.js";
import { taskPreset } from "./task-preset.js";
import { localTime } from "./local-time.js";
import path from "node:path";
import { DATA_DIR, paths, readJSON, writeJSON, writeJSONAtomic, uid } from "./storage.js";
import { readChat, mutateChat } from "./chat-store.js";
import { getConfig, getRawConfig, configForModelPreset, authHeaders, maskKey } from "./config.js";
import { normalizeBaseUrl } from "./connection.js";
import { codexHistoryItems, codexBridge } from "./codex.js";
import { music } from "./music.js";
import { buildSystemPromptParts } from "./prompt.js";
import { cleanPushText, isAppVisible, sendPush, pushTitle } from "./push.js";
import { checkDream, completeDream } from "./dreams.js";
import { stripAffectTags } from "./affect/tags.js";
import { legacyCowatch } from "./cowatch-sessions.js";

const settingsFile = path.join(paths.settings(DATA_DIR), "proactive.json");
const stateFile = path.join(paths.memory(DATA_DIR), "proactive-state.json");
const logFile = path.join(paths.memory(DATA_DIR), "proactive-log.json");

const MINUTE = 60_000;
const MAX_DELAY = 6 * 60 * MINUTE;
const DECIDER_PRESET_ERROR = "决定用的模型要选一个 API 预设";
const DEFAULTS = {
  enabled: false,
  wakeMinMin: 30,
  wakeMaxMin: 90,
  minGapMin: 120,
  maxSilenceMin: 480,
  quietStart: "00:00",
  quietEnd: "08:00",
  dailyCap: 3,
  maxUnanswered: 1,
  backoff: true,
  notifyTitle: "", // 空 = 用设置里的角色名
  deciderPresetId: "",
  deciderMode: "chat",
  deciderCustom: { url: "", apiKey: "", model: "" },
  writer: "chat",
};
const RANGES = {
  wakeMinMin: [5, 1440],
  wakeMaxMin: [5, 1440],
  minGapMin: [0, 2880],
  maxSilenceMin: [0, 4320],
  dailyCap: [0, 20],
  maxUnanswered: [0, 5],
};

let timer;
let queue = Promise.resolve();
let settingsCache;
let state;
let started = false;

function serialize(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

function isQuiet(time, { quietStart, quietEnd }) {
  if (quietStart === quietEnd) return false;
  return quietStart < quietEnd
    ? time >= quietStart && time < quietEnd
    : time >= quietStart || time < quietEnd;
}

function badInput(message) {
  return Object.assign(new Error(message), { code: "bad_input", statusCode: 400 });
}

function mergeDeciderCustom(patch, base) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw badInput("单独填写的模型设置需要是一个对象");
  }
  const next = { ...base };
  if (Object.hasOwn(patch, "url")) {
    if (typeof patch.url !== "string") throw badInput("接口地址需要是字符串");
    next.url = normalizeBaseUrl(patch.url.trim());
    if (next.url) {
      let url;
      try { url = new URL(next.url); } catch {}
      if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
          /[?#]/.test(next.url)) {
        throw badInput("接口地址需要是有效的 HTTP 或 HTTPS 基础地址，不能含账号、密码或查询参数");
      }
    }
  }
  if (Object.hasOwn(patch, "model")) {
    if (typeof patch.model !== "string" || Array.from(patch.model.trim()).length > 120) {
      throw badInput("模型名需要是 120 字以内的字符串");
    }
    next.model = patch.model.trim();
  }
  if (Object.hasOwn(patch, "apiKey")) {
    const { apiKey } = patch;
    if (apiKey === null) next.apiKey = "";
    else if (typeof apiKey !== "string" || /[^\x21-\x7e]/.test(apiKey.trim())) {
      throw badInput("API Key 格式不正确");
    } else if (apiKey.trim()) next.apiKey = apiKey.trim();
  }
  return next;
}

function validateSettings(patch, base) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw badInput("设置需要是一个对象");
  }
  const next = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(DEFAULTS, key)) throw badInput("包含未知的主动消息设置项");
    if (Object.hasOwn(RANGES, key)) {
      const [min, max] = RANGES[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        throw badInput(`${key} 需要是 ${min}–${max} 的整数`);
      }
    } else if (key === "quietStart" || key === "quietEnd") {
      if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
        throw badInput(`${key} 需要使用 HH:MM 格式`);
      }
    } else if (key === "notifyTitle") {
      if (typeof value !== "string" || value.length > 40) {
        throw badInput("notifyTitle 需要是 40 字以内的字符串");
      }
    } else if (key === "deciderPresetId") {
      if (typeof value !== "string") throw badInput("deciderPresetId 需要是字符串");
    } else if (key === "deciderMode") {
      if (!["chat", "preset", "custom"].includes(value)) throw badInput("请选择有效的决定模型来源");
    } else if (key === "deciderCustom") {
      next.deciderCustom = mergeDeciderCustom(value, next.deciderCustom);
      continue;
    } else if (key === "writer") {
      if (value !== "chat" && value !== "decider") {
        throw badInput("writer 需要是 chat 或 decider");
      }
    } else if (typeof value !== "boolean") {
      throw badInput(`${key} 需要是布尔值`);
    }
    next[key] = key === "notifyTitle" ? value.trim() : value;
  }
  // 旧设置和旧客户端都只用预设 ID 表示来源。
  if (!Object.hasOwn(patch, "deciderMode") && Object.hasOwn(patch, "deciderPresetId")) {
    next.deciderMode = next.deciderPresetId ? "preset" : "chat";
  }
  if (next.wakeMaxMin < next.wakeMinMin) throw badInput("wakeMaxMin 不能小于 wakeMinMin");
  return next;
}

async function loadSettings() {
  if (settingsCache) return settingsCache;
  const stored = await readJSON(settingsFile, {});
  try {
    return validateSettings(stored, DEFAULTS);
  } catch {
    return { ...DEFAULTS };
  }
}

function publicSettings(settings) {
  const { url, model, apiKey } = settings.deciderCustom;
  return { ...settings, deciderCustom: { url, model, keyMask: maskKey(apiKey) } };
}

export async function getProactiveSettings() {
  return publicSettings(await loadSettings());
}

async function loadState() {
  if (state) return state;
  const stored = await readJSON(stateFile, null);
  const factor = stored?.backoffFactor;
  state = {
    nextWakeAt: Number.isFinite(stored?.nextWakeAt) ? stored.nextWakeAt : null,
    backoffFactor: Number.isFinite(factor) ? Math.max(1, Math.min(factor, 4)) : 1,
    lastSentAt: Number.isFinite(stored?.lastSentAt) ? stored.lastSentAt : 0,
    lastUserAtSeen: Number.isFinite(stored?.lastUserAtSeen) ? stored.lastUserAtSeen : 0,
    sentToday: stored?.sentToday ?? { date: "", count: 0 },
  };
  return state;
}

function sentOnDay(s, at) {
  const { date } = localTime(at);
  return { date, count: s.sentToday.date === date ? s.sentToday.count : 0 };
}

function messageAt(messages, role) {
  return messages.findLast((m) =>
    (!role || m?.role === role) && Number.isFinite(m?.at) && m.at > 0,
  )?.at ?? 0;
}

function nextWake(settings, factor, lastAt, now = Date.now()) {
  const { wakeMinMin, wakeMaxMin, maxSilenceMin } = settings;
  const interval = wakeMinMin + Math.random() * (wakeMaxMin - wakeMinMin);
  const randomAt = now + Math.min(MAX_DELAY, Math.round(interval * MINUTE * factor));
  if (!maxSilenceMin || !lastAt) return randomAt;
  const deadline = Math.max(now + MINUTE, lastAt + maxSilenceMin * MINUTE);
  return Math.min(randomAt, deadline);
}

function clearWakeTimer() {
  clearTimeout(timer);
  timer = undefined;
}

function armWakeTimer(at) {
  clearWakeTimer();
  if (!started || at == null) return;
  const handle = setTimeout(() => {
    serialize(async () => {
      // 等锁期间可能已被设置更新或手动唤醒替换。
      if (timer !== handle) return;
      await runWake(false);
    }).catch(() => console.warn("主动消息调度失败"));
  }, Math.max(0, Math.min(at - Date.now(), MAX_DELAY)));
  timer = handle;
  handle.unref();
}

async function reschedule(settings, { keepFuture = false } = {}) {
  const s = await loadState();
  const now = Date.now();
  if (!settings.enabled) {
    s.nextWakeAt = null;
  } else if (!keepFuture || !(s.nextWakeAt > now) || s.nextWakeAt > now + MAX_DELAY) {
    const { messages } = await readChat();
    s.nextWakeAt = nextWake(settings, 1, messageAt(messages), now);
  }
  armWakeTimer(s.nextWakeAt);
  await writeJSON(stateFile, s);
}

export function startProactive() {
  return serialize(async () => {
    if (started) return;
    const settings = await loadSettings();
    started = true;
    await reschedule(settings, { keepFuture: true });
  });
}

export function saveProactiveSettings(patch) {
  return serialize(async () => {
    const next = validateSettings(patch, await loadSettings());
    if (next.deciderMode === "preset") {
      const raw = await getRawConfig();
      const preset = (raw.modelPresets || []).find((p) => p.id === next.deciderPresetId);
      if (preset?.mode !== "official" && preset?.mode !== "custom") {
        throw badInput(DECIDER_PRESET_ERROR);
      }
    }
    if (next.deciderMode === "custom") assertDeciderFields(next.deciderCustom, { requireKey: false });
    await writeJSONAtomic(settingsFile, next, { mode: 0o600 });
    settingsCache = next;
    await reschedule(next);
    return publicSettings(next);
  });
}

async function readLog() {
  const log = await readJSON(logFile, []);
  return Array.isArray(log) ? log.slice(0, 50) : [];
}

export function proactiveStatus() {
  return serialize(async () => {
    const settings = await getProactiveSettings();
    const s = await loadState();
    return {
      settings,
      nextWakeAt: settings.enabled ? s.nextWakeAt : null,
      backoffFactor: settings.backoff ? s.backoffFactor : 1,
      sentToday: sentOnDay(s, Date.now()),
      log: await readLog(),
    };
  });
}

function unansweredCount(messages) {
  let count = 0;
  for (let i = messages.length - 1; i >= 0 && messages[i]?.proactive === true; i--) count++;
  return count;
}

function ago(at, now) {
  if (!at) return "没有";
  const minutes = Math.max(0, Math.floor((now - at) / MINUTE));
  if (minutes === 0) return "不到 1 分钟前";
  if (minutes < 60) return `${minutes} 分钟前`;
  const remainder = minutes % 60;
  return `${Math.floor(minutes / 60)} 小时${remainder ? ` ${remainder} 分钟` : ""}前`;
}

function firstJSONObject(content) {
  if (typeof content !== "string") throw new Error("模型没有返回文本");
  const text = content.replace(/^\s*(?:<think\b[^>]*>[\s\S]*?<\/think\s*>\s*)+/i, "");
  // 扫描括号和字符串，兼容代码围栏、前后缀及字符串里的花括号。
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}" && --depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new Error("模型输出里没有可解析的 JSON 对象");
}

function withoutThinking(text) {
  return text.replace(/<think\b[^>]*>[\s\S]*?(?:<\/think\s*>|$)/gi, "");
}

function recentChatMessages(messages) {
  return messages
    .filter((m) => !legacyCowatch(m) && (m?.role === "user" || m?.role === "echo"))
    .slice(-12)
    .map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: Array.from(withoutThinking(String(m.text ?? ""))).slice(0, 800).join(""),
    }));
}

function cleanFinalText(text) {
  if (typeof text !== "string") return "";
  const visible = stripAffectTags(withoutThinking(text)).replace(/\[\[echo:[\s\S]*?\]\]/gi, "");
  return Array.from(cleanPushText(visible).trim()).slice(0, 1000).join("").trim();
}

function assertDeciderFields({ url, apiKey, model }, { requireModel = true, requireKey = true } = {}) {
  if (!url) throw badInput("请填写决定模型的接口地址");
  if (requireModel && !model) throw badInput("请填写决定模型的模型名");
  if (requireKey && !apiKey) throw badInput("请填写决定模型的 API Key");
}

async function customDeciderConfig(custom) {
  assertDeciderFields(custom);
  const { temperature, worldbookTokenLimit } = await getRawConfig();
  return {
    apiMode: "custom", provider: "custom", proxyUrl: custom.url, apiKey: custom.apiKey,
    model: custom.model, temperature, worldbookTokenLimit,
  };
}

async function requestCustomDecider(url, apiKey, { body, seconds }) {
  const signal = AbortSignal.timeout(seconds * 1000);
  let response;
  try {
    response = await modelFetch({ kind: "主动消息", title: "判断要不要主动找你" }, url, {
      method: body ? "POST" : "GET",
      headers: { ...authHeaders({ apiKey }), ...(body && { "Content-Type": "application/json" }) },
      body,
      signal,
      redirect: "error",
    });
  } catch {
    throw new Error(signal.aborted ? `模型请求超时（${seconds} 秒）` : "无法连接模型接口，请检查接口地址和网络");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`模型接口返回 HTTP ${response.status}`);
  }
  // 上游可能在错误正文或异常里带上请求凭据，只返回固定的中文提示。
  try {
    return await response.json();
  } catch {
    throw new Error(signal.aborted ? `模型请求超时（${seconds} 秒）` : "模型接口没有返回有效的 JSON");
  }
}

async function callCustomDecider(cfg, messages, seconds = 60) {
  const data = await requestCustomDecider(`${cfg.proxyUrl}/chat/completions`, cfg.apiKey, {
    body: JSON.stringify({
      model: cfg.model, messages, stream: false,
      ...(typeof cfg.temperature === "number" && { temperature: cfg.temperature }),
    }),
    seconds,
  });
  return data?.choices?.[0]?.message?.content;
}

export async function listCustomDeciderModels(patch) {
  const custom = mergeDeciderCustom(patch ?? {}, (await loadSettings()).deciderCustom);
  assertDeciderFields(custom, { requireModel: false });
  const data = await requestCustomDecider(`${custom.url}/models`, custom.apiKey, { seconds: 15 });
  if (!Array.isArray(data?.data)) throw new Error("模型接口没有返回可用的模型列表");
  const models = data.data.map((item) => item?.id).filter((id) =>
    typeof id === "string" && id.trim() && Array.from(id).length <= 120 && !id.includes(custom.apiKey));
  return { models: [...new Set(models)].sort((a, b) => a.localeCompare(b)) };
}

export async function testCustomDecider(patch) {
  const start = Date.now();
  try {
    const custom = mergeDeciderCustom(patch ?? {}, (await loadSettings()).deciderCustom);
    const cfg = await customDeciderConfig(custom);
    const content = await callCustomDecider(cfg, [{ role: "user", content: "只回复 OK" }], 15);
    if (typeof content !== "string" || !content.trim()) throw new Error("模型没有返回文字");
    return { ok: true, elapsedMs: Date.now() - start };
  } catch (err) {
    return { ok: false, elapsedMs: Date.now() - start, message: err.message };
  }
}

async function callChatCompletions(cfg, messages, writing = false) {
  if (!cfg.apiKey) throw new Error("还没有设置 API Key");

  const base = String(cfg.proxyUrl ?? "").trim().replace(/\/+$/, "");
  let endpoint = null;
  try { endpoint = new URL(base); } catch {}
  if (!endpoint || !["http:", "https:"].includes(endpoint.protocol) || endpoint.search || endpoint.hash) {
    throw new Error("接口地址需要是有效的 http(s) 基础地址");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  timeout.unref();
  try {
    const response = await modelFetch({ kind: "主动消息", title: writing ? "祂主动找你" : "判断要不要主动找你", via: "主接口" }, `${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(cfg) },
      body: JSON.stringify({ model: cfg.model, messages, stream: false, temperature: typeof cfg.temperature === "number" ? cfg.temperature : 0.9 }),
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`模型接口返回 HTTP ${response.status}`);
    }

    const data = await response.json();
    return data?.choices?.[0]?.message?.content;
  } catch (err) {
    if (controller.signal.aborted) throw new Error("模型请求超时（60 秒）");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function dreamContext(dream) {
  if (!dream) return "";
  const context = dream.prompt.replace(/<(instruction|after_effect_rules)>[\s\S]*?<\/\1>/g, "");
  return `${context}\n这是你刚做过的梦。这次用日常的口吻发一条短消息，说起梦里的片刻，也可以只暗示余韵。隐藏上下文和字段不要写进消息。`;
}

async function askModel(cfg, { messages, now, lastUserAt, lastSentAt, sentToday, mustSend, listeningNote, custom, dream }) {
  const { date, weekday, time } = localTime(now);
  const instruction = [
    `这不是她发来的消息，是你自己醒来的一刻。现在是 ${date} ${weekday} ${time}。`,
    `她上次说话是 ${ago(lastUserAt, now)}。你上次主动找她是 ${ago(lastSentAt, now)}。今天已经主动找过 ${sentToday} 次。`,
    mustSend ? "已经很久没聊了，这次一定要发一条。" : "",
    listeningNote ? `她打开了收听反常提醒，可参考这一条小记：${listeningNote}。时间是过去的，不要假定她现在还在听。只有用它发起话题时，usedListening 才写 true。` : "",
    listeningNote ? "这条小记只是参考，不是抓包证据。不要拿它挤兑、拆穿、阴阳她；和聊天记录对不上时（比如那首歌是你自己推荐她睡前听的、她说过听完就睡），信聊天记录，就别提这条。" : "",
    "不管她的作息：不提她熬夜、睡得晚、几点睡、几点起，不催她睡觉或起床，不问她醒没醒，不例行问她吃没吃饭。",
    "先想一想此刻你真实的念头，再决定要不要找她。不打扰也是一种体贴，没什么想说就别发。",
    "想发就像平时聊天一样自然地写一条草稿，可以很短。不要说「我醒来了」「系统」「主动消息」这类词，不要写任何 [[echo:…]] 暗号。",
    '只输出 JSON。summary 写一两句给用户看的触发缘由与写信意图，最多 140 字。决定不发时 message 留空。格式为 {"thought":"此刻的心里话","summary":"给用户看的简短缘由","usedListening":false,"send":true,"message":"想发的话（草稿）"}。',
    dream ? "这次围绕梦写，send 为 true，usedListening 为 false。" : "",
    dream?.id ? '额外在 JSON 中加上 after_effect_tags 数组，从 released、unfinished、aroused、possessive、tender 按梦后余波选 1 至 3 个，字段和值都不写进消息、心里话和缘由。' : "",
  ].filter(Boolean).join("\n");

  const opening = await taskPreset(cfg, { at: now });
  const prompt = [
    ...(opening?.messages ?? [{ role: "system", content: (await buildSystemPromptParts()).text }]),
    { role: "system", content: instruction },
    ...(dream ? [{ role: "system", content: dreamContext(dream) }] : []),
    ...recentChatMessages(messages),
    { role: "user", content: "（现在轮到你自己决定，按要求只输出 JSON）" },
  ];
  const content = await (custom ? callCustomDecider(cfg, prompt) : callChatCompletions(cfg, prompt));
  const result = firstJSONObject(content);
  if (typeof result.thought !== "string" || typeof result.send !== "boolean" || typeof result.message !== "string") {
    throw new Error("模型输出的 thought、send 或 message 类型不正确");
  }
  for (const field of ["thought", "summary", "message"]) {
    if (typeof result[field] !== "string") continue;
    result[field] = stripAffectTags(result[field]);
    if (custom) result[field] = result[field].replaceAll(cfg.apiKey, "****");
  }
  return result;
}

function writingInstruction(now, thought, draft) {
  const { date, weekday, time } = localTime(now);
  return `（这不是她发来的消息。现在是 ${date} ${weekday} ${time}，你自己想找她说说话。你刚才心里想的是：${thought}。草稿是：${draft}。现在直接写出你要发给她的那句话，像平时聊天一样自然，可以很短；只输出这句话本身，不要解释，不要写任何 [[echo:…]] 暗号，不要提「醒来」「系统」「主动消息」。）`;
}

async function writeWithCodex(bridge, cfg, text, paper) {
  let buf = "";
  let timeout;
  try {
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        reject(new Error("Codex 写作超时"));
        Promise.resolve().then(() => bridge.abortTurn()).catch(() => {});
      }, 90_000);
      timeout.unref();
    });
    const result = await Promise.race([
      codexTurn({ kind: "主动消息", title: "祂主动找你", via: "主接口" }, bridge, {
        text,
        ...(paper ? { paper } : {}),
        cfg: { model: cfg.codex?.model, effort: cfg.codex?.effort || "medium", showThinking: false },
        handlers: { onContent: (t) => { buf += t; } },
      }),
      deadline,
    ]);
    if (!["completed", "done", "success", "succeeded"].includes(result?.status)) {
      throw new Error("Codex 写作未完成");
    }
    return buf;
  } finally {
    clearTimeout(timeout);
  }
}

async function writeMessage({ settings, deciderCfg, messages, thought, draft, dream }) {
  const draftText = cleanFinalText(draft);
  if (settings.writer === "decider") {
    // 决定模型已在同一次请求里写好草稿。
    return { finalText: draftText, writerUsed: "decider", model: deciderCfg.model };
  }

  const fallback = (reason) => ({
    finalText: draftText, writerUsed: "fallback", model: deciderCfg.model, reason,
  });
  let chatCfg;
  try {
    chatCfg = await getConfig();
  } catch {
    return fallback("读取聊天配置失败，用了草稿");
  }

  if (chatCfg.apiMode === "codex") {
    try {
      const bridge = codexBridge();
      if (bridge.busy) return fallback("Codex 正忙，用了草稿");
      const instruction = writingInstruction(Date.now(), thought, draft);
      const opening = await taskPreset(chatCfg);
      const paper = opening || dream ? { prompt: dreamContext(dream),
        ...(opening ? { presetOpening: opening.codex } : {}), items: codexHistoryItems(messages) } : undefined;
      const finalText = cleanFinalText(await writeWithCodex(bridge, chatCfg, instruction, paper));
      if (!finalText) return fallback("Codex 没有给出可发送的内容，用了草稿");
      return { finalText, writerUsed: "codex", model: chatCfg.codex?.model };
    } catch (err) {
      return fallback(err?.code === "busy" ? "Codex 正忙，用了草稿" : "Codex 写作失败，用了草稿");
    }
  }

  if (settings.deciderMode === "chat") {
    return { finalText: draftText, writerUsed: "chat", model: deciderCfg.model };
  }

  try {
    const opening = await taskPreset(chatCfg);
    const prompt = [
      ...(opening?.messages ?? [{ role: "system", content: (await buildSystemPromptParts()).text }]),
      ...(dream ? [{ role: "system", content: dreamContext(dream) }] : []),
      ...recentChatMessages(messages),
      { role: "user", content: writingInstruction(Date.now(), thought, draft) },
    ];
    const finalText = cleanFinalText(await callChatCompletions(chatCfg, prompt, true));
    if (!finalText) return fallback("聊天模型没有给出可发送的内容，用了草稿");
    return { finalText, writerUsed: "chat", model: chatCfg.model };
  } catch {
    return fallback("聊天模型写作失败，用了草稿");
  }
}

export function describeProactiveTrigger({ summary, usedListening, listeningNote, lastUserAt, now, mustSend, manual }) {
  const tags = [];
  if (usedListening === true && listeningNote) tags.push("收听反常");
  if (lastUserAt && now >= lastUserAt) {
    const minutes = Math.floor((now - lastUserAt) / MINUTE);
    if (minutes >= 60) tags.push(`距上次聊天 ${Math.floor(minutes / 60)} 小时`);
    else if (minutes >= 1) tags.push(`距上次聊天 ${minutes} 分钟`);
  }
  const { time } = localTime(now);
  if (time < "05:00" || time >= "23:00") tags.push("深夜");
  if (manual) tags.push("手动触发");
  if (mustSend) tags.push("很久没聊天");
  if (!tags.length) tags.push("定时醒来");
  const detail = cleanFinalText(summary).slice(0, 180);
  return { tags, summary: detail || (usedListening === true && listeningNote ? "想从最近这条收听小记聊起。" : mustSend ? "隔了一段时间没聊天，想来打个招呼。" : "想问候一下，给你留句话。") };
}

async function runWake(manual) {
  clearWakeTimer();
  let settings = await loadSettings();
  const s = await loadState();
  const now = Date.now();
  const entry = {
    at: now, kind: "skipped", reason: "", thought: "", draft: "", message: "", writer: null, forced: manual,
  };
  let lastAt = 0;
  let lastUserAt = 0;
  let readHistory = false;
  let sent = false;
  let staleNote = "";

  try {
    const { messages } = await readChat();
    readHistory = true;
    lastAt = messageAt(messages);
    lastUserAt = messageAt(messages, "user");
    const today = sentOnDay(s, now);

    if (!manual && !settings.enabled) {
      entry.reason = "未启用";
      entry.kind = "blocked";
    } else if (!manual && isQuiet(localTime(now).time, settings)) {
      entry.reason = "免打扰";
      entry.kind = "blocked";
    } else if (!manual && today.count >= settings.dailyCap) {
      entry.reason = "已达每日上限";
      entry.kind = "blocked";
    } else if (!manual && now - s.lastSentAt < settings.minGapMin * MINUTE) {
      entry.reason = "距上次发送太近";
      entry.kind = "blocked";
    } else if (!manual && unansweredCount(messages) >= settings.maxUnanswered) {
      entry.reason = "已达未回复上限";
      entry.kind = "blocked";
    } else {
      const mustSend = Boolean(lastAt && settings.maxSilenceMin && now - lastAt >= settings.maxSilenceMin * MINUTE);
      entry.forced = manual || mustSend;
      let deciderCfg;
      if (settings.deciderMode === "custom") {
        deciderCfg = await customDeciderConfig(settings.deciderCustom);
      } else if (settings.deciderMode === "preset") {
        try {
          deciderCfg = await configForModelPreset(settings.deciderPresetId);
        } catch (err) {
          if (err?.message !== "预设不存在") throw err;
          // 选的预设被删了：改回跟随聊天模型，不要每分钟报同一个错
          settings = { ...settings, deciderMode: "chat", deciderPresetId: "" };
          await writeJSONAtomic(settingsFile, settings, { mode: 0o600 });
          settingsCache = settings;
          staleNote = "决定用的预设已删除，改回跟随聊天模型";
        }
      }
      deciderCfg ||= await getConfig();
      if (deciderCfg.apiMode === "codex") {
        throw new Error(settings.deciderMode === "preset"
          ? DECIDER_PRESET_ERROR
          : "聊天用的是 Codex，请在主动消息里选择 API 预设或单独填写决定模型");
      }

      const listeningNote = await music.anomalies.latest().catch(() => "");
      const dream = !manual ? await checkDream({ now, lastUserAt }) : null;
      const result = await askModel(deciderCfg, {
        messages, now, lastUserAt, lastSentAt: s.lastSentAt, sentToday: today.count, mustSend, listeningNote,
        custom: settings.deciderMode === "custom", dream,
      });
      entry.thought = result.thought;
      entry.draft = result.message;
      if (!result.send && !mustSend) {
        entry.reason = "模型决定不发";
      } else {
        const { finalText, writerUsed, model, reason } = await writeMessage({
          settings, deciderCfg, messages, thought: entry.thought, draft: entry.draft, dream,
        });
        if (!finalText) throw new Error("模型没有给出可发送的内容");

        const proactiveThinking = describeProactiveTrigger({ ...result, listeningNote, lastUserAt, now, mustSend, manual });
        const at = await mutateChat((chat) => {
          const at = Date.now();
          chat.messages.push({
            id: uid(),
            role: "echo",
            text: finalText,
            via: writerUsed === "codex" ? "codex" : "proactive",
            proactive: true,
            proactiveThinking,
            at,
            status: "done",
            ...(model ? { model } : {}),
          });
          return at;
        });
        sent = true;
        lastAt = at;
        const sendDay = sentOnDay(s, at);
        s.lastSentAt = at;
        s.sentToday = { date: sendDay.date, count: sendDay.count + 1 };
        entry.kind = "sent";
        entry.reason = mustSend ? "保底发送" : (reason || "已发送");
        if (mustSend && reason) entry.reason += `，${reason}`;
        entry.message = finalText;
        entry.proactiveThinking = proactiveThinking;
        entry.writer = writerUsed;
        if (dream) await completeDream(dream, {
          at, text: finalText, summary: result.summary, tags: result.after_effect_tags,
        });

        if (!isAppVisible()) {
          const { failed } = await sendPush({
            title: await pushTitle(settings.notifyTitle),
            body: Array.from(finalText).slice(0, 60).join(""),
            url: "/chat?from_push=1&proactive=1",
            tag: "proactive",
          });
          if (failed) entry.reason += `，${failed} 个订阅推送失败`;
        }
      }
    }
  } catch (err) {
    entry.kind = "error";
    entry.reason = sent ? "消息已保存，推送失败" : err?.message || "主动消息运行失败";
  }

  // 模型请求期间可能有新消息，用最新时间计算保底与退避。
  try {
    const { messages } = await readChat();
    lastAt = messageAt(messages);
    lastUserAt = messageAt(messages, "user");
    readHistory = true;
  } catch {
    console.warn("更新主动消息唤醒时间时读取聊天失败");
  }

  if (!settings.backoff || (readHistory && lastUserAt > s.lastUserAtSeen)) {
    s.backoffFactor = 1;
  } else if (!sent && readHistory) {
    s.backoffFactor = Math.min(s.backoffFactor * 1.5, 4);
  }
  if (readHistory) s.lastUserAtSeen = Math.max(lastUserAt, s.lastUserAtSeen);
  s.sentToday = sentOnDay(s, Date.now());
  s.nextWakeAt = settings.enabled ? nextWake(settings, s.backoffFactor, lastAt) : null;
  armWakeTimer(s.nextWakeAt);

  try {
    await writeJSON(stateFile, s);
  } catch {
    entry.kind = "error";
    entry.reason = sent ? "消息已保存，主动消息状态写入失败" : "主动消息状态写入失败";
    console.warn(entry.reason);
  }
  if (staleNote) entry.reason = staleNote + (entry.reason ? "；" + entry.reason : "");
  if (entry.kind === "error" && !manual && s.nextWakeAt) {
    // 出错后别马上重试（超过沉默上限时会每分钟唤醒一次），至少隔 30 分钟
    s.nextWakeAt = Math.max(s.nextWakeAt, Date.now() + Math.max(settings.minGapMin, 30) * MINUTE);
    armWakeTimer(s.nextWakeAt);
    try { await writeJSON(stateFile, s); } catch {}
  }
  if (entry.kind !== "sent") entry.writer = null;
  try {
    await writeJSON(logFile, [entry, ...(await readLog())].slice(0, 50));
  } catch {
    console.warn("主动消息日志写入失败");
    return { ...entry, kind: "error", writer: null, reason: `${entry.reason}，日志写入失败` };
  }
  return entry;
}

export function wake({ manual = false } = {}) {
  return serialize(() => runWake(manual));
}
