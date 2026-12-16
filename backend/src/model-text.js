import { stripAffectTags } from "./affect/tags.js";
import { modelFetch } from "./model-usage.js";
import { authHeaders } from "./config.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "./connection.js";
export { readModelJSON } from "./model-json.js";

export async function requestModelText(cfg, messages, { signal, usage, sereinWindowId, disableRecall = false, failureMessage = "模型没有返回正文" }) {
  const base = normalizeBaseUrl(cfg.proxyUrl);
  if (!cfg.apiKey || !/^https?:\/\//i.test(base)) throw new Error("聊天模型未接通");
  const { model } = cfg;
  const responses = usesChatResponses(cfg.provider, model);
  const body = responses ? { model, input: messages, store: false } : { model, messages, stream: false };
  if (disableRecall && isSereinGateway(cfg)) body.serein = { memory: false };
  const response = await modelFetch(usage, `${base}${responses ? "/responses" : "/chat/completions"}`, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", ...authHeaders(cfg),
      ...(sereinWindowId && isSereinGateway(cfg) ? { "X-Serein-Window-ID": sereinWindowId } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(failureMessage);
  }
  const data = await response.json();
  if (responses) return stripAffectTags(data.output_text || data.output?.flatMap(item =>
    (item.content || []).filter(part => part.type === "output_text").map(part => part.text)).join(""));
  const content = data.choices?.[0]?.message?.content;
  return stripAffectTags(Array.isArray(content) ? content.filter(part => part.type === "text").map(part => part.text).join("") : content);
}
