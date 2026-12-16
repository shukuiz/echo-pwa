import { stripAffectContext, stripAffectTags } from "./affect/tags.js";
import { ChatTurnData } from "./chat-turn-data.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { buildUsage, logUsage, usageFromPayload } from "./usage.js";
import { chatDeltas } from "./chat-deltas.js";

const scope = new AsyncLocalStorage();
export function inSession(session, run) {
  return scope.run({ sessionId: session.sessionId, windowId: session.windowId }, run);
}

// Preserve prompt text and image positions. Never persist media, transport headers or URLs with credentials.
function clean(value, secret) {
  if (typeof value === "string") {
    const text = secret ? value.replaceAll(secret, "〔已隐藏〕") : value;
    return stripAffectTags(stripAffectContext(text))
      .replace(/data:(?:image|audio)\/[^;]+;base64,[\w+\/=]+/gi, "〔媒体〕")
      .replace(/\b(?:Bearer\s+|sk-)[\w.-]{6,}/gi, "〔已隐藏〕");
  }
  if (Array.isArray(value)) return value.map((v) => clean(v, secret));
  if (!value || typeof value !== "object") return value;
  if (["image", "input_image", "image_url", "input_audio"].includes(value.type))
    return { type: value.type, content: "〔媒体〕" };
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => !/^(authorization|apiKey|api_key)$/i.test(k))
      .map(([k, v]) => [k, clean(v, secret)]),
  );
}
function reason(error) {
  if (error?.name === "TimeoutError") return "请求超时";
  if (error?.name === "AbortError") return "请求中止";
  return error?.message || String(error || "请求失败");
}

// One recorder per actual upstream request, including retries. Streaming callers feed their existing parser.
export function beginUsage({ parts, secret, vector, ...meta }, { model, messages, input } = {}) {
  const start = Date.now();
  let prompt = clean(messages ?? input ?? [], secret);
  let firstMs,
    real,
    raw = "",
    finished = false;
  function push(text, usage) {
    if (text && !raw) firstMs = Date.now() - start;
    raw += text || "";
    if (usage) real = usage;
  }
  function finish(error, extra = {}) {
    if (finished) return;
    finished = true;
    const output = clean(new ChatTurnData().push(raw), secret);
    const failure = error ? clean(reason(error), secret) : "";
    const title = typeof meta.title === "function" ? meta.title(output) : meta.title;
    const usage = buildUsage({
      parts: { ...(parts || { history: JSON.stringify(prompt) }), output: vector ? "" : output },
      real,
      model: model || meta.model || "默认模型",
      via: meta.via || "副接口",
      firstMs,
      ms: Date.now() - start,
    });
    return logUsage(
      {
        ...scope.getStore(),
        ...usage,
        ms: Date.now() - start,
        ...meta,
        title: clean(title, secret),
        ...extra,
        ok: !failure,
        ...(failure && { error: failure.slice(0, 120) }),
      },
      { messages: prompt, raw: output, error: failure },
    );
  }
  async function send(url, init, request = fetch) {
    try {
      const response = await request(url, init);
      if (!response.ok) {
        let message = "";
        try {
          const text = await response.clone().text();
          try {
            const body = JSON.parse(text);
            message = body?.error?.message || body?.message || text;
          } catch {
            message = text;
          }
        } catch {}
        await finish("HTTP " + response.status + (message ? " · " + message : ""));
      }
      return response;
    } catch (error) {
      await finish(error);
      throw error;
    }
  }
  return {
    push,
    finish,
    send,
    setMessages(value) {
      prompt = clean(value, secret);
    },
  };
}

export async function modelFetch({ prompt, jsonOnly, ...meta } = {}, url, init, request = fetch) {
  if (!init.body) return request(url, init); // /models
  const payload = typeof init.body === "string" ? JSON.parse(init.body) : {};
  const secret = init.headers?.Authorization?.replace(/^Bearer /i, "") || init.headers?.["x-api-key"];
  const vector = !!(payload.documents || payload.encoding_format);
  const log = beginUsage({ vector, secret, ...meta }, { ...payload, messages: prompt || payload.messages });
  const res = await log.send(url, init, request);
  if (!res.ok) {
    if (!jsonOnly) return res;
    await res.body?.cancel();
    return null;
  }
  try {
    // Real-time audio callbacks need the parsed data immediately, without teeing the stream.
    const data = await (jsonOnly ? res : res.clone()).json();
    const { content, thought } = chatDeltas(data);
    const parts = data?.output?.flatMap?.((item) => item.content || []) || data?.content;
    const answer =
      content ||
      data?.output_text ||
      data?.text ||
      (Array.isArray(parts) && parts.map((p) => p.text).join("")) ||
      "";
    log.push(
      vector ? JSON.stringify(data.results || data.data) : (thought || "") + answer,
      usageFromPayload(data),
    );
    const written = log.finish(
      data.error?.message ||
        (data.base_resp?.status_code && data.base_resp.status_msg) ||
        (!vector && !answer && "模型没有返回正文"),
    );
    if (jsonOnly) return data;
    await written;
  } catch (error) {
    await log.finish("返回格式异常");
    if (jsonOnly) throw error;
  }
  return res;
}

export async function measured(meta, messages, run) {
  const log = beginUsage(meta, { messages });
  try {
    const text = await run(log);
    log.push(text);
    await log.finish(!text && "没有返回正文");
    return text;
  } catch (error) {
    await log.finish(error);
    throw error;
  }
}

export async function codexTurn(meta, bridge, options) {
  const { paper, cowatch, handlers = {}, text, images } = options;
  const messages = [
    paper?.presetOpening,
    paper?.prompt,
    cowatch,
    ...(paper?.items || []),
    { role: "user", content: text, images: images?.length },
  ].filter(Boolean);
  const log = beginUsage(meta, { model: options.cfg?.model || "Codex", messages });
  try {
    const result = await bridge.runTurn({
      ...options,
      handlers: {
        ...handlers,
        onPrompt(dev, items = []) {
          log.setMessages([{ role: "developer", content: dev }, ...items, messages.at(-1)]);
          handlers.onPrompt?.(dev, items);
        },
        onContent: (value, ...args) => {
          log.push(value);
          handlers.onContent?.(value, ...args);
        },
        onThought: (value, ...args) => {
          log.push(value);
          handlers.onThought?.(value, ...args);
        },
      },
    });
    const u = result?.usage;
    if (u)
      log.push("", {
        input: u.inputTokens,
        output: (u.outputTokens || 0) + (u.reasoningOutputTokens || 0),
        cached: u.cachedInputTokens,
      });
    await log.finish(
      ["failed", "interrupted", "cancelled"].includes(result?.status) && (result.error || result.status),
    );
    return result;
  } catch (error) {
    await log.finish(error);
    throw error;
  }
}
