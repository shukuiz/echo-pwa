import { stripAffectTags } from "../affect/tags.js";
import { modelFetch, codexTurn } from "../model-usage.js";
import { roleName } from "../role-name.js";
import { taskPreset } from "../task-preset.js";
import { readFileSync } from "node:fs";
import { getConfig, configForModelPreset, authHeaders } from "../config.js";
import { buildSystemPromptParts } from "../prompt.js";
import { readChat } from "../chat-store.js";
import { activeWindow, loadIndex, windowFile } from "../windows-store.js";
import { DATA_DIR, paths, readJSON, readText } from "../storage.js";
import { resumeCandidates } from "../serein-client.js";
import { music } from "../music.js";
import { codexBridge } from "../codex.js";
import { isSereinGateway } from "../connection.js";
import { stripThink } from "../thinking.js";
import { DEFAULT_INNER_VOICE_ADDRESS } from "../inner-voice.js";
import { legacyCowatch } from "../cowatch-sessions.js";
import { calendar, lengths, mailError } from "./rules.js";

export const defaultPrompt = readFileSync(new URL("./letter-prompt.md", import.meta.url), "utf8");
const cut = (text, max) => Array.from(String(text ?? "")).slice(0, max).join("");
const chatText = row => String(row.text ?? "").replace(/\[\[echo:[^\]]*\]\]/g, "").trim();
const banned = ["时光荏苒", "岁月静好", "星河滚烫", "你是我的救赎", "你是我生命中的光",
  "遇见你是我最大的幸运", "往后余生", "人间值得", "跨越山海奔赴你", "人海茫茫遇见你"];

export function findCliche(letter) {
  const text = [letter.subject, letter.body, letter.ps].join("\n").replace(/[\p{P}\p{Z}\s]/gu, "");
  return banned.find(phrase => text.includes(phrase));
}

export function parseLetter(text) {
  const raw = String(text ?? "").trim().replace(/\r\n?/g, "\n");
  const tag = name => raw.match(new RegExp(`<${name}>([^]*?)</${name}>`, "i"))?.[1]?.trim() ?? "";
  let subject = tag("subject"), body = tag("body"), ps = tag("ps");
  if (!body && !/<\/?(?:subject|body|ps)>/i.test(raw)) {
    // 模型没按标签输出时：第一行短句当标题，其余当正文
    const lines = raw.replace(/^```[a-z]*\n?|```$/g, "").split("\n");
    const first = lines.findIndex(line => line.trim());
    const head = (lines[first] || "").replace(/^[#*\s]+|[*\s]+$/g, "").replace(/^(?:标题|主题|subject)[:：]\s*/i, "");
    const rest = lines.slice(first + 1).join("\n").trim();
    if (head && rest && Array.from(head).length <= 30 && !/[。！？!?]$/.test(head)) { subject = head; body = rest; }
    else { body = raw; subject = cut(raw.replace(/\s+/g, " "), 12); }
    const psMatch = body.match(/\n\s*(?:P\.?S\.?|附言)[:：.\s]*([^]+)$/i);
    if (psMatch) { ps = psMatch[1].trim(); body = body.slice(0, psMatch.index).trim(); }
  }
  if (!subject || !body || [subject, body, ps].some(v => /<\/?(?:subject|body|ps)>/i.test(v))) return null;
  return { subject: cut(subject.replace(/\s+/g, " "), 16), body, ps };
}

export function letterParts(body, character) {
  const paragraphs = body.split(/\n[ \t]*\n+/).map(v => v.trim()).filter(Boolean);
  const last = paragraphs.at(-1);
  if (paragraphs.length > 1 && last?.length <= 60 &&
      (last.endsWith(character) || (paragraphs.length > 2 && last.split("\n").every(line => line.length <= 18 && !/[。！？!?]$/.test(line))))) {
    return { paragraphs: paragraphs.slice(0, -1), signature: last };
  }
  const lines = paragraphs.at(-1)?.split("\n") || [];
  if (lines.length > 1 && lines.at(-1)?.trim().endsWith(character)) {
    const signature = lines.pop().trim();
    paragraphs[paragraphs.length - 1] = lines.join("\n");
    return { paragraphs, signature };
  }
  return { paragraphs, signature: character };
}

async function lastUserAcrossWindows(messages) {
  const lastAt = messages.findLast(row => row.role === "user")?.at;
  if (lastAt) return lastAt;
  const { windows } = await loadIndex();
  for (const win of [...windows].reverse()) {
    if (!win.archivedAt || !win.messageCount) continue;
    const history = await readJSON(windowFile(win.id), { messages: [] });
    const at = history.messages.findLast(row => row.role === "user")?.at;
    if (at) return at;
  }
  return 0;
}

export async function mailLastUser() {
  return lastUserAcrossWindows((await readChat()).messages);
}

async function recall(query) {
  if (!query) return "";
  const [events, scenes] = await Promise.all(["event", "scene"].map(kind =>
    resumeCandidates({ kind, q: cut(query, 200), limit: 5 }).then(data => data?.items || []).catch(() => [])));
  return [...events, ...scenes].slice(0, 5).map(row =>
    [row.date || row.created_at, row.source || row.kind, row.title, cut(row.body_md, 380)].filter(Boolean).join(" · ")).join("\n");
}

export async function ask(cfg, prompt, opening, paperPrompt = "你正在写一封独立的私人信。只输出要求的三个标签，不调用其他工具。", { signal, contextOnlyWindow, title = "祂给你写信", ...paperOptions } = {}) {
  const meta = contextOnlyWindow ? { kind: "一起看", title: "陪你聊这段视频", via: "主接口" }
    : { kind: "信件", title, via: "主接口" };
  if (cfg.apiMode === "codex") {
    const bridge = codexBridge();
    if (bridge.busy) throw mailError(409, "角色正在回复，稍后再写信");
    let text = "";
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      bridge.abortTurn().catch(() => {});
    }, 90_000);
    try {
      const result = await codexTurn(meta, bridge, {
        text: prompt, cfg: { ...cfg.codex, showThinking: false },
        paper: { prompt: paperPrompt, items: [], ...paperOptions, ...(opening ? { presetOpening: opening.codex } : {}) },
        signal, shouldStop: () => expired, handlers: { onContent: value => { text += value; } },
      });
      if (expired || !["completed", "done", "success", "succeeded"].includes(result?.status)) throw mailError(502, "Codex 没有写完这封信");
      return stripAffectTags(text);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!cfg.apiKey || !cfg.proxyUrl) throw mailError(400, "请先在 Echo 设置里配置写信模型");
  const responses = cfg.provider === "openai" && /^(?:gpt-[56](?:[.\-]|$)|o[134](?:-|$))/i.test(cfg.model) &&
    !/-(?:chat|codex)(?:-|$)/i.test(cfg.model);
  let messages = [...(opening?.messages ?? []), { role: "user", content: prompt }];
  const serein = isSereinGateway(cfg);
  const win = serein && !contextOnlyWindow ? await activeWindow() : null;
  if (serein && contextOnlyWindow) {
    // 共看素材和对话使用网关的附件格式，避免进入日常原话档案。
    messages = messages.map(message => message.role === "system" ? message : {
      ...message, content: '<attachment type="echo-cowatch">\n' +
        message.content.replace(/<\/attachment/gi, "&lt;/attachment") + "\n</attachment>",
    });
  }
  const payload = responses ? { model: cfg.model, input: messages, store: false } : { model: cfg.model, messages, stream: false };
  if (serein && contextOnlyWindow) payload.serein = { memory: false, window_id: contextOnlyWindow };
  const response = await modelFetch(meta, `${cfg.proxyUrl}${responses ? "/responses" : "/chat/completions"}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(cfg),
      ...(win?.sereinWindowId ? { "X-Serein-Window-ID": win.sereinWindowId } : {}) },
    body: JSON.stringify(payload),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(75_000)]) : AbortSignal.timeout(75_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw mailError(502, `写信模型返回 HTTP ${response.status}`);
  }
  const data = await response.json();
  return stripAffectTags(responses ? data.output_text || data.output?.flatMap(item => (item.content || []).filter(part => part.type === "output_text").map(part => part.text)).join("")
    : data.choices?.[0]?.message?.content);
}

/** 回信：她的信全文放进「她这次想读的内容」，提示词其余部分不变 */
export function replyRequest(letter) {
  return "她亲手写了一封信寄给你，这次是回她这封信。先读完，回应她信里真正说到的事；可以引用她的原话，别逐句复述。\n" +
    `——她的信（全文）——\n《${letter.subject}》\n${cut(letter.body, 6000)}${letter.ps ? `\nP.S. ${letter.ps}` : ""}\n——信到这里——`;
}

export async function generateLetter(settings, job, letters, now) {
  const cfg = settings.modelPresetId
    ? await configForModelPreset(settings.modelPresetId).catch(() => { throw mailError(400, "写信模型预设已删除，请到邮局设置重新选择"); })
    : await getConfig();
  const character = roleName(cfg);
  const [{ messages }, persona, about, listening] = await Promise.all([
    readChat(), buildSystemPromptParts(), readText(paths.aboutUs(DATA_DIR)),
    music.history.list({ limit: 5 }).catch(() => []),
  ]);
  const opening = await taskPreset(cfg, { persona, at: now });
  const recent = messages.filter(row => !legacyCowatch(row) && chatText(row)).slice(-10);
  const { date, time, weekday, timeOfDay } = calendar(now);
  const weather = "";
  const variable = {
    "角色名": character,
    "写信时刻": timeOfDay,
    "收信人称呼": (cfg.apiMode === "codex" ? cfg.codex?.thinking : cfg.thinking)?.innerVoiceAddress?.trim() || DEFAULT_INNER_VOICE_ADDRESS,
    reason: [({ self: "自己想写", absent: "她很久没来", anniversary: "纪念日", request: "她要的", reply: "她给你寄了一封信，你在回信" })[job.reason], job.note].filter(Boolean).join(" · "),
    letter_request: job.reason === "reply" && job.replyLetter ? replyRequest(job.replyLetter) : job.letter_request,
    "日期、星期、当地时间、天气；天气可空": [date, weekday, time, weather].filter(Boolean).join(" · "),
    "近期对话摘要，每条不超过30字，最多10条": recent.map(row => `${row.role === "user" ? "她" : character}：${cut(chatText(row).replace(/\s+/g, " "), 30)}`).join("\n"),
    "Serein召回，最多5条，保留原有时间与来源": await recall([job.letter_request, job.note, job.replyLetter && `${job.replyLetter.subject}\n${job.replyLetter.body}`, ...recent.slice(-3).map(chatText)].filter(Boolean).join("\n")),
    "about-us片段": opening ? "" : cut(about.split("\n").filter(line => line.trim() && !line.trimStart().startsWith("#")).join("\n"), 3500),
    "歌曲、收听时间、谁在听、是否确认一起听": listening.map(row => {
      const at = calendar(row.startedAt);
      return `《${row.name}》 ${at.date} ${at.time} · 她在听 · 未确认一起听`;
    }).join("\n"),
    "人设／说明书": opening ? "" : cut(persona.manual + "\n" + (persona.memory.split(/(?=【)/).find(s => s.startsWith("【人设记忆】")) || ""), 9000),
    "近期3–5条角色聊天原句": messages.filter(row => !legacyCowatch(row) && row.role === "echo" && chatText(row)).slice(-5).map(row => cut(chatText(row), 500)).join("\n"),
    "最近3封的标题、开头一句、正文最后一句、用过的意象": letters.filter(row => row.from !== "user").slice(0, 3).map(row => {
      const { paragraphs } = letterParts(row.body, row.character || character);
      if (paragraphs.length > 1 && /^[^\n]{1,24}[:：]$/.test(paragraphs[0])) paragraphs.shift();
      const sentences = paragraphs.join("\n").match(/[^。！？!?\n]+[。！？!?]?/g) || [];
      return [row.subject, cut(sentences[0], 100), cut(sentences.at(-1), 100), row.meta?.imagery].filter(Boolean).join(" · ");
    }).join("\n"),
    "长度": lengths[job.length],
  };
  const prompt = (settings.prompt || defaultPrompt).replace(/\{([^{}]+)\}/g, (whole, key) => Object.hasOwn(variable, key) ? variable[key] : whole);
  return writeLetterDraft(input => ask(cfg, input, opening), prompt, { character, weekday, timeOfDay, weather });
}

export async function writeLetterDraft(request, prompt, { character, weekday, timeOfDay, weather }) {
  let rewrite = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const letter = parseLetter(stripThink(await request(prompt + rewrite)));
    const cliche = letter && findCliche(letter);
    if (letter && !cliche) return { ...letter, character, signature: letterParts(letter.body, character).signature,
      meta: { weekday, timeOfDay, weather, imagery: letter.subject } };
    rewrite = cliche ? `\n\n请重写整封信，避开套话「${cliche}」，用手边能确认的具体细节。`
      : "\n\n上次的信缺少有效正文或标签，请只按要求输出完整的 <subject>、<body> 和 <ps>。";
  }
  throw mailError(502, "这封信还没写好，请稍后再试");
}
