import { readFileSync } from "node:fs";
import { authHeaders, configForChatModel, getConfig } from "./config.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "./connection.js";
import { codexBridge } from "./codex.js";
import { stripThink } from "./thinking.js";

export const imageStyles = [{
  id: "pixel", label: "像素",
  rules: readFileSync(new URL("./lehui-pixel-prompt.txt", import.meta.url), "utf8").trimEnd(),
}];

const recentText = (recent) => (Array.isArray(recent) ? recent.slice(-8) : [])
  .map(row => {
    const text = stripThink(row?.text).trim().slice(0, 400);
    return text ? `${row?.role === "user" ? "她" : "Echo"}：${text}` : "";
  }).filter(Boolean).join("\n");

export function imageSystemPrompt(rules, world, recent) {
  const values = {
    歌名: world.song?.name || "未绑定歌曲",
    歌手: world.song?.artists || "未知",
    世界名: world.name,
    场景描述: world.description,
    聊天记录: recentText(recent) || "暂无工坊对话",
  };
  return rules.replace(/\{(歌名|歌手|世界名|场景描述|聊天记录)\}/g, (_, name) => values[name]);
}

export const reviseImage = "保留同一个地方，换一个角度或几个小细节";

export function cleanImagePrompt(answer, fixedPixel = false) {
  const text = stripThink(answer).replace(/\r\n?/g, "\n").trim();
  if (text.length > 8000) return "";
  const linesOf = value => value.split("\n").map(line => line.trim()).filter(Boolean);
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map(match => linesOf(match[1]));
  blocks.push(linesOf(text).filter(line => !line.startsWith("```")));
  const labels = ["场景", "时间和光", "色调", "视角", "质感", "构图", "不要"]
    .map(label => new RegExp(`^${label}[:：]\\s*\\S`));
  for (const lines of blocks) {
    const start = lines.findIndex((line, index) => index > 0 &&
      (!fixedPixel || /^(?:第一行[:：]\s*)?梦幻童话粉彩像素画，画面里没有任何人[。]?$/.test(lines[index - 1])) &&
      labels.every((label, offset) => label.test(lines[index + offset] || "")));
    if (start > 0) return lines.slice(start - 1, start + 7).join("\n");
  }
  // 自定义规则也可以用不同的行首标签。
  return fixedPixel ? "" : blocks.find(lines => lines.length === 8)?.join("\n") || "";
}

export async function writeImagePrompt({ system, user, selection, signal }) {
  const cfg = selection.connection
    ? await configForChatModel(selection.connection, selection.model)
    : await getConfig();
  signal.throwIfAborted();
  if (cfg.apiMode === "codex") {
    let text = "";
    const result = await codexBridge().runTurn({
      text: user, cfg: { ...cfg.codex, showThinking: false },
      paper: { prompt: system, items: [], textOnly: true },
      signal,
      handlers: { onContent: value => { text += value; } },
    });
    signal.throwIfAborted();
    if (!["completed", "done", "success", "succeeded"].includes(result?.status)) throw new Error("Codex 写词未完成");
    return text;
  }

  const base = normalizeBaseUrl(cfg.proxyUrl);
  if (!cfg.apiKey || !/^https?:\/\//i.test(base)) throw new Error("聊天模型未接通");
  const model = selection.model || cfg.model;
  const responses = usesChatResponses(cfg.provider, model);
  const messages = [{ role: "system", content: system }, { role: "user", content: user }];
  const response = await fetch(`${base}${responses ? "/responses" : "/chat/completions"}`, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", ...authHeaders(cfg),
      ...(isSereinGateway(cfg) ? { "X-Serein-Window-ID": "lehui-image-prompt" } : {}) },
    body: JSON.stringify(responses
      ? { model, input: messages, store: false }
      : { model, messages, stream: false }),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("聊天模型写词失败");
  }
  const data = await response.json();
  if (responses) return data.output_text || data.output?.flatMap(item =>
    (item.content || []).filter(part => part.type === "output_text").map(part => part.text)).join("");
  const content = data.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.filter(part => part.type === "text").map(part => part.text).join("") : content;
}
