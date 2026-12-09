import { authHeaders } from "./config.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "./connection.js";
import { stripThink } from "./thinking.js";

export async function requestModelText(cfg, messages, { signal, sereinWindowId, failureMessage = "模型没有返回正文" }) {
  const base = normalizeBaseUrl(cfg.proxyUrl);
  if (!cfg.apiKey || !/^https?:\/\//i.test(base)) throw new Error("聊天模型未接通");
  const { model } = cfg;
  const responses = usesChatResponses(cfg.provider, model);
  const response = await fetch(`${base}${responses ? "/responses" : "/chat/completions"}`, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", ...authHeaders(cfg),
      ...(sereinWindowId && isSereinGateway(cfg) ? { "X-Serein-Window-ID": sereinWindowId } : {}) },
    body: JSON.stringify(responses
      ? { model, input: messages, store: false }
      : { model, messages, stream: false }),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(failureMessage);
  }
  const data = await response.json();
  if (responses) return data.output_text || data.output?.flatMap(item =>
    (item.content || []).filter(part => part.type === "output_text").map(part => part.text)).join("");
  const content = data.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.filter(part => part.type === "text").map(part => part.text).join("") : content;
}

export function readModelJSON(answer) {
  try { return JSON.parse(stripThink(answer).trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")); }
  catch { return undefined; }
}
