import { readFileSync } from "node:fs";
import { authHeaders, configForChatModel, getConfig } from "./config.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "./connection.js";
import { codexBridge } from "./codex.js";
import { stripThink } from "./thinking.js";
import { readModelJSON, spotPlan } from "./lehui-spots.js";

export const imageStyles = [{
  id: "pixel", label: "像素",
  rules: readFileSync(new URL("./lehui-pixel-prompt.txt", import.meta.url), "utf8").trimEnd(),
}];

const recentText = (recent, character) => (Array.isArray(recent) ? recent.slice(-8) : [])
  .map(row => {
    const text = stripThink(row?.text).trim().slice(0, 400);
    return text ? `${row?.role === "user" ? "她" : character}：${text}` : "";
  }).filter(Boolean).join("\n");

export function imageSystemPrompt(rules, world, recent, character = "祂") {
  const values = {
    歌名: world.song?.name || "未绑定歌曲",
    歌手: world.song?.artists || "未知",
    世界名: world.name,
    场景描述: world.description,
    聊天记录: recentText(recent, character) || "暂无工坊对话",
  };
  return rules.replace(/\{(歌名|歌手|世界名|场景描述|聊天记录)\}/g, (_, name) => values[name]);
}

export const reviseImage = "保留同一个地方，换一个角度或几个小细节";

export const imageSpotsInstruction = `定三个互不相同、可以互动的具体物体作为剧情点。每个物体用 2～6 个字命名，配一句这里可能发生的事。
把三个物体及其大致方位都写进原八行的「场景」行，放在画面不同区域，避开顶部四分之一的留白。保留像素风和原有八行格式。
输出八行后另起一行，附上 <image-spots>[{"name":"路灯","beat":"可以一起找找灯柱上的刻痕。","position":"左中"},另外两项]</image-spots>。
position 从左上、上中、右上、左中、中、右中、左下、下中、右下中选择三个不同的位置。除此之外不输出说明。`;

export function parseImagePlan(answer, fixedPixel) {
  const raw = stripThink(answer);
  const block = raw.match(/<image-spots>([\s\S]*?)<\/image-spots>/);
  if (!block || block[1].length > 1800) return;
  const spots = spotPlan(readModelJSON(block[1]));
  if (!spots || new Set(spots.map(spot => spot.position)).size !== 3) return;
  const prompt = cleanImagePrompt(raw.slice(0, block.index), fixedPixel);
  if (!prompt) return;
  // Keep placement explicit even when the model omitted it in the scene line.
  const lines = prompt.split("\n");
  lines[1] += "。剧情点必须清晰可见并避开顶部四分之一：" +
    spots.map(spot => `${spot.position}有${spot.name}`).join("，") + "。";
  return { prompt: lines.join("\n"), spots };
}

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
