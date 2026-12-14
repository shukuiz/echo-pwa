import { beginUsage } from "../model-usage.js";
// 设置接口：Key / 接口地址只经后端读写（GET 返回脱敏，PUT 保存，预设增删改，POST /test 真实连通测试）
import {
  getConfig,
  getRawConfig,
  applySettingsPatch,
  createPreset,
  updatePreset,
  deletePreset,
  publicConfig,
  authHeaders,
  chatModelUpstream,
  configForModelPreset,
  saveModelPresetSpeed,
} from "../config.js";
import { normalizeBaseUrl } from "../connection.js";
import { isMemoryModelKind, listMemoryModels, publicMemoryModels, readMemoryModels, saveMemoryModel } from "../memory-model-config.js";
import { testMemoryModel } from "../memory-recall.js";
import { DEFAULT_COT_PROMPT, DEFAULT_THINKING, normThinking, planThinking } from "../thinking.js";
import { eventideState } from "../eventide.js";


function modelIds(data) {
  const entries = Array.isArray(data) ? data : data?.data ?? data?.models;
  if (!Array.isArray(entries)) return [];
  return [...new Set(entries.map((item) => typeof item === "string" ? item : item?.id)
    .filter((id) => typeof id === "string" && id.trim()))];
}

/** 统一把参数错误转成 400 + message */
async function guarded(reply, fn) {
  try {
    return publicConfig(await fn());
  } catch (e) {
    reply.code(400);
    return { error: "bad_request", message: e.message || "参数不合法" };
  }
}

export default async function settingsRoute(app, { secured } = {}) {
  const memoryModelsPath = "/api/settings/memory-models";
  app.get(memoryModelsPath, async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return publicMemoryModels(await readMemoryModels());
  });
  app.put(memoryModelsPath + "/:kind", { bodyLimit: 8192 }, async (req, reply) => {
    const { kind } = req.params;
    if (!isMemoryModelKind(kind)) return reply.code(404).send({ message: "未知的记忆模型类型" });
    try {
      return await saveMemoryModel(kind, req.body);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return reply.code(400).send({ error: "bad_request", message: error.message });
    }
  });
  app.post(memoryModelsPath + "/:kind/models", { bodyLimit: 8192 }, async (req, reply) => {
    const { kind } = req.params;
    if (!isMemoryModelKind(kind)) return reply.code(404).send({ message: "未知的记忆模型类型" });
    reply.header("Cache-Control", "no-store");
    try {
      return { models: await listMemoryModels(kind, req.body) };
    } catch (error) {
      if (error instanceof RangeError) return reply.code(400).send({ message: error.message });
      const message = error.message.startsWith("模型列表接口返回") ? error.message : "无法读取模型列表，可手动填写模型名";
      return reply.code(502).send({ message });
    }
  });
  app.post(memoryModelsPath + "/:kind/test", { bodyLimit: 1024 }, async (req, reply) => {
    const { kind } = req.params;
    if (!isMemoryModelKind(kind)) return reply.code(404).send({ message: "未知的记忆模型类型" });
    return testMemoryModel(kind, (await readMemoryModels())[kind]);
  });

  // 思考设置预览：设置页显示「最终会加到请求里的参数」，和聊天时用的是同一个函数
  app.post("/api/settings/thinking-preview", { bodyLimit: 128 * 1024 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const { thinking, provider, model } = req.body || {};
    try {
      const t = normThinking(thinking);
      const plan = planThinking(t, { provider: typeof provider === "string" ? provider : "custom", model });
      return { ...plan, defaults: { ...DEFAULT_THINKING, cotPrompt: DEFAULT_COT_PROMPT } };
    } catch (e) {
      return reply.code(400).send({ error: "bad_request", message: e.message });
    }
  });

  // 读设置（Key 脱敏）
  app.get("/api/settings", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return publicConfig(await getRawConfig());
  });

  app.get("/api/eventide/state", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return reply.send(await eventideState());
  });

  // 保存设置。apiKey 写入当前生效的官方厂商或当前预设；空字符串表示清除，不传则不改
  app.put("/api/settings", async (req, reply) => {
    if (!secured && req.body?.recap !== undefined) {
      return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
    }
    return guarded(reply, () => applySettingsPatch(req.body || {}));
  });

  // 自定义预设：新建（自动设为当前）/ 修改 / 删除
  app.post("/api/presets", async (req, reply) => guarded(reply, () => createPreset(req.body || {})));
  app.put("/api/presets/:id", async (req, reply) => guarded(reply, () => updatePreset(req.params.id, req.body || {})));
  app.delete("/api/presets/:id", async (req, reply) => guarded(reply, () => deletePreset(req.params.id)));

  // 预览当前草稿的候选模型，保存配置和测试当前连接使用独立接口。
  app.post("/api/settings/chat-models", { bodyLimit: 8192 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    let cfg;
    try {
      cfg = await chatModelUpstream(req.body || {});
    } catch (error) {
      return reply.code(400).send({ message: error.message });
    }
    try {
      const response = await fetch(`${cfg.proxyUrl}/models`, {
        headers: cfg.apiKey ? authHeaders(cfg) : undefined,
        signal: AbortSignal.timeout(12000),
        redirect: "error",
      });
      if (!response.ok) return reply.code(502).send({ message: `模型接口返回 ${response.status}` });
      return { models: modelIds(await response.json()) };
    } catch {
      return reply.code(502).send({ message: "无法读取模型列表，可手动填写模型名。" });
    }
  });

  // 拉取模型列表：走后端请求 {base}/models，支持 ?q= 前端/接口搜索过滤
  app.get("/api/models", async (req) => {
    const cfg = await getConfig();
    if (!cfg.apiKey) return { error: "no_key", message: "还没填 API Key", models: [] };
    const base = normalizeBaseUrl(cfg.proxyUrl);
    if (!/^https?:\/\//i.test(base)) return { error: "bad_base", message: "还没选择接口，或接口地址不是 http(s):// 开头", models: [] };
    try {
      const res = await fetch(`${base}/models`, {
        headers: authHeaders(cfg),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) return { error: "upstream", message: `接口返回 ${res.status}`, models: [] };
      const data = await res.json();
      let list = modelIds(data);
      const q = String(req.query?.q || "").trim().toLowerCase();
      if (q) list = list.filter((id) => id.toLowerCase().includes(q));
      return { models: list };
    } catch (e) {
      return { error: "connect_failed", message: "连不上接口：" + e.message, models: [] };
    }
  });

  // 模型预设测速：发一句「你好」，量首字时间、整条时间和每秒字数（不存进聊天记录）
  app.post("/api/model-presets/:id/test", { bodyLimit: 1024 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    let cfg;
    try { cfg = await configForModelPreset(String(req.params.id || "")); } catch (e) { reply.code(404); return { ok: false, message: e.message }; }
    if (cfg.apiMode === "codex") return { ok: false, message: "Codex 用的是订阅额度，不在这里测速，省着点用 (｡•̀ᴗ-)✧" };
    if (!cfg.apiKey) return { ok: false, message: "这个连接还没填 API Key" };
    const base = normalizeBaseUrl(cfg.proxyUrl);
    if (!/^https?:\/\//i.test(base)) return { ok: false, message: "接口地址不对" };
    const model = cfg.modelPreset.model || cfg.model;
    const started = Date.now();
    let first = 0, text = "";
    const payload = { model, messages: [{ role: "user", content: "你好，用一句话打个招呼" }], stream: true, max_tokens: 80 };
    const log = beginUsage({ kind: "接口测试", title: "模型测速", secret: cfg.apiKey }, payload);
    try {
      const res = await log.send(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(cfg) },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok || !res.body) return { ok: false, message: `接口返回 ${res.status}` };
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          const t = line.trim();
          if (!t.startsWith("data:") || t.includes("[DONE]")) continue;
          try {
            const d = JSON.parse(t.slice(5)).choices?.[0]?.delta || {};
            const piece = (d.content || "") + (d.reasoning_content || d.reasoning || "");
            if (piece && !first) first = Date.now();
            log.push(piece);
            text += d.content || "";
          } catch {}
        }
      }
      await log.finish(!text && "没有返回正文");
    } catch (e) {
      await log.finish(e);
      return { ok: false, message: e.name === "TimeoutError" ? "30 秒都没说完，太慢啦" : "连不上接口：" + e.message };
    }
    const totalMs = Date.now() - started;
    const firstMs = first ? first - started : totalMs;
    const genSecs = Math.max(0.2, (totalMs - firstMs) / 1000);
    const speed = { firstMs, totalMs, cps: Math.round([...text].length / genSecs) };
    await saveModelPresetSpeed(cfg.modelPreset.id, speed).catch(() => {});
    return { ok: true, ...speed, sample: text.slice(0, 60) };
  });

  // 测试连接：真实请求模型接口 /models
  app.post("/api/settings/test", async () => {
    const cfg = await getConfig();
    if (!cfg.apiKey) return { ok: false, message: "还没填 API Key" };
    const base = normalizeBaseUrl(cfg.proxyUrl);
    if (!/^https?:\/\//i.test(base)) return { ok: false, message: "还没选择接口，或接口地址不是 http(s):// 开头" };
    const started = Date.now();
    try {
      const res = await fetch(`${base}/models`, {
        headers: authHeaders(cfg),
        signal: AbortSignal.timeout(8000),
      });
      const ms = Date.now() - started;
      if (res.ok) return { ok: true, message: `连接成功 · ${ms}ms` };
      return { ok: false, message: `接口返回 ${res.status}` };
    } catch (e) {
      return { ok: false, message: "连不上接口：" + e.message };
    }
  });
}
