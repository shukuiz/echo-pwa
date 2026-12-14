import { beginUsage } from "../model-usage.js";
import { usageFromPayload } from "../usage.js";
import path from "node:path";
import { authHeaders, configForChatModel, getConfig, OFFICIAL_BASES } from "../config.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "../connection.js";
import { DATA_DIR, readJSON, writeJSONAtomic } from "../storage.js";
import { requestModelText } from "../model-text.js";
import { ThinkSplitter, stripThink } from "../thinking.js";
import { chatDeltas } from "../chat-deltas.js";
import { cuesFor, rooms, parseSceneTail } from "./scene.js";

const file = path.join(DATA_DIR, "offline", "models.json");
export const problem = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export async function chatConfig(choice) {
  if (!choice?.connection) return getConfig();
  return configForChatModel(choice.connection, choice.model).catch(() => getConfig());
}

export async function modelSettings(chat, patch) {
  const data = await readJSON(file, {});
  const result = {};
  for (const key of ["main", "secondary"]) {
    const input = patch?.[key];
    if (input === null) delete data[key];
    else if (input !== undefined) {
      const base = normalizeBaseUrl(String(input.baseUrl || "").trim());
      let url;
      try {
        url = new URL(base);
      } catch {}
      if (
        !url ||
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw problem("请填写完整的 Base URL，不要在地址里放 Key");
      const model = String(input.model || "").trim();
      if (!model || model.length > 200) throw problem("请填写模型名");
      // Never forward an old secret to a different URL, including a changed path.
      const previous = data[key] || chat;
      const apiKey = String(input.apiKey || "").trim() || (previous.proxyUrl === base && previous.apiKey);
      if (!apiKey) throw problem("新地址需要单独填写 Key");
      data[key] = { proxyUrl: base, model, apiKey };
    }
    const cfg = data[key] || chat;
    result[key] = { baseUrl: cfg.proxyUrl, model: cfg.model, hasKey: !!cfg.apiKey, inherited: !data[key] };
  }
  if (patch) await writeJSONAtomic(file, data, { mode: 0o600 });
  return result;
}

export async function connection(key, chat) {
  const saved = (await readJSON(file, {}))[key];
  const cfg = saved
    ? { ...saved, provider: saved.proxyUrl === OFFICIAL_BASES.openai ? "openai" : "custom", apiMode: "custom" }
    : chat;
  if (!cfg.apiKey || !cfg.proxyUrl || !cfg.model)
    throw problem("请在设定册里接通" + (key === "main" ? "主" : "副") + "接口");
  return cfg;
}

export async function secondaryText(chat, prompt, id, timeout = 120000, usage = { kind: "线下总结", title: "整理本场小结" }) {
  const cfg = await connection("secondary", chat);
  try {
    const text = await requestModelText(cfg, [{ role: "user", content: prompt }], {
      usage: { sessionId: id, ...usage },
      signal: AbortSignal.timeout(timeout),
      sereinWindowId: "offline-aux-" + id,
      disableRecall: true,
    });
    const result = stripThink(text || "").trim();
    if (result) return result;
  } catch {}
  throw problem("副接口没有返回正文，请检查接口后重试", 502);
}

export async function nextScene(raw, previous, chat, id, auto, memory) {
  const parsed = cuesFor(raw, previous, memory);
  if (!auto) return { text: parsed.text, scene: previous };
  if (parsed.cues.length || parsed.invalid) return parsed;
  let scene = previous;
  if (/烛室|花房|卧室|穹顶|雪庭|钟楼|天亮|天黑|晨光|黄昏|暮色|入夜|点灯|熄灯/.test(raw)) {
    try {
      const tag = await secondaryText(
        chat,
        [
          "只判断已发生的换房或换灯。提及、约定和打算均不算。无变化只答 NONE。",
          "房间 " + JSON.stringify(rooms) + "，灯光 day/dusk/night。此前 " + JSON.stringify(previous),
          '变化时仅输出一行，格式示例 <scene room="snow" light="day" cam="wide" act="2"/>。',
          "正文：" + parsed.text,
        ].join("\n"),
        id,
        12000,
        { kind: "线下换房", title: output => {
          const room = parseSceneTail(output).scene?.room;
          return room ? "场景 → " + rooms[room] : "判断房间和灯光变化";
        } },
      );
      const candidate = cuesFor(tag, previous, memory).scene;
      if (candidate) scene = candidate;
    } catch {
      /* A failed stage check must not lose a completed reply. */
    }
  }
  return { text: parsed.text, scene };
}

function sampling(preset, responses) {
  if (!preset) return {};
  if (responses) return { max_output_tokens: preset.openai_max_tokens };
  const params = { temperature: preset.temperature, top_p: preset.top_p, max_tokens: preset.openai_max_tokens };
  for (const key of ["frequency_penalty", "presence_penalty", "top_k", "top_a", "min_p", "repetition_penalty"]) {
    if (Number.isFinite(preset[key]) && preset[key] !== (key === "repetition_penalty" ? 1 : 0))
      params[key] = preset[key];
  }
  return params;
}

export async function streamStory(cfg, messages, id, preset, signal, emit, reasoning = () => {}, usage = {}, streaming = true) {
  const responses = usesChatResponses(cfg.provider, cfg.model);
  const gateway = isSereinGateway(cfg);
  const body = {
    model: cfg.model,
    stream: streaming,
    ...(responses ? { input: messages, store: false } : { messages }),
    ...(gateway ? { serein: { memory: false, window_id: "offline-" + id } } : {}),
  };
  let log;
  const send = (params) => {
    log = beginUsage({ kind: "线下剧情", sessionId: id, title: "继续剧情", via: "主接口", secret: cfg.apiKey, ...usage }, body);
    return log.send(normalizeBaseUrl(cfg.proxyUrl) + (responses ? "/responses" : "/chat/completions"), {
      method: "POST",
      redirect: "error",
      signal,
      headers: { ...authHeaders(cfg), "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, ...params }),
    });
  };
  try {
    let res = await send({ ...sampling(preset, responses), ...(!responses && streaming && { stream_options: { include_usage: true } }) });
    if ([400, 422].includes(res.status)) {
      await res.body?.cancel();
      res = await send(
        responses ? { max_output_tokens: preset?.openai_max_tokens } : { max_tokens: preset?.openai_max_tokens },
      );
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw problem("主接口返回 " + res.status + "，请检查模型和上下文长度", 502);
    }
    const splitter = new ThinkSplitter();
    const type = res.headers.get("content-type") || "";
    const json = type.includes("application/json") || (!streaming && !type.includes("text/event-stream"));
    let hasContent = false;
    let completed = false,
      buffer = "";
    function push(data) {
      if (!data) return;
      if (data === "[DONE]") {
        completed = true;
        return;
      }
      const event = JSON.parse(data);
      const { content, thought } = chatDeltas(event);
      const text = content || (json && responses && (event.output_text ||
        event.output?.flatMap(item => item.content?.filter(p => p.type === "output_text").map(p => p.text) || []).join("")));
      log.push((thought || "") + (text || ""), usageFromPayload(event));
      const reason = event.choices?.[0]?.finish_reason;
      if (reason === "length" || event.type === "response.incomplete" || event.status === "incomplete")
        throw problem("回复被截断，请调高设定册里的回复上限", 502);
      if (event.error || ["error", "response.failed"].includes(event.type) || (reason && reason !== "stop"))
        throw problem("主接口中断了回复，请重试", 502);
      if (reason || event.type === "response.completed" || json) completed = true;
      if (text || thought) {
        const parts = splitter.push(text || "");
        if (thought || parts.thought) reasoning(thought || parts.thought);
        if (parts.content?.trim()) hasContent = true;
        emit(parts.content);
      }
    }
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      if (json) continue;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) if (line.startsWith("data:")) push(line.slice(5).trim());
    }
    if (json) push(buffer);
    else if (buffer.startsWith("data:")) push(buffer.slice(5).trim());
    if (!completed) throw problem("回复中途断开，请重试", 502);
    const tail = splitter.flush().content;
    emit(tail);
    await log.finish(!hasContent && !tail?.trim() && "没有返回正文");
  } catch (error) {
    await log?.finish(error);
    throw error;
  }
}

export async function probeConfig(key, chat, body) {
  const saved = (await readJSON(file, {}))[key] || chat;
  const base = normalizeBaseUrl(String(body.baseUrl || "").trim());
  if (!/^https?:\/\//.test(base) || /[?#@]/.test(base)) throw problem("请填写正确的模型地址");
  const apiKey = String(body.apiKey || "").trim() || (base === saved.proxyUrl && saved.apiKey);
  if (!apiKey) throw problem("请填写当前地址的 Key");
  return { provider: "custom", proxyUrl: base, apiKey, model: body.model || saved.model };
}
