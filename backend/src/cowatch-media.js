import { modelFetch } from "./model-usage.js";
import { setTimeout as delay } from "node:timers/promises";
import { parseCowatchFrame } from "./cowatch-sessions.js";

const visionPrompt = [
  "先判断当前页面，只能用一行「页面：视频 / 设置 / 聊天 / 桌面 / 其他 / 未知」中的一个值。只有正在播放的视频算视频；聊天截图、图文、系统弹窗、设置、评论区盖住画面时都不算。",
  "另用一两句话描述眼前发生什么，供同伴聊天，忽略点赞数、时间和电量。非视频页到此为止，不要写以下字段。",
  "视频页可以逐行原样摘录「博主：」「标题：」「字幕：」。只填清楚读到的内容，不确定就省略，不能猜。",
  "只有画面片头、角标或播放器明确标出剧名时才填「剧名：」，必须原样抄；能看到第几集才填「集数：第N集」。人名、聊天文字、评论和对白里的书名号不算剧名。标题里的短剧、合集和集数标识请保留。",
  "普通视频可另写一行「题材：猫猫 / 宠物 / 美食 / 搞笑 / 游戏 / 日常 / 其他」，只写一个值。",
].join("\n");

// SenseVoice 的表情标签转成声音事件和语气提示。
const soundTags = new Map([
  ["🎼", "背景音乐"], ["👏", "掌声"], ["😀", "笑声"], ["😭", "哭声"], ["🤧", "咳嗽"],
]);
const moodTags = new Map([
  ["😡", "生气"], ["😔", "难过"], ["😰", "害怕"], ["🤢", "嫌弃"], ["😮", "惊讶"],
]);
const tagPattern = /🎼|👏|😀|😭|🤧|😊|😡|😔|😰|🤢|😮|😐/gu;

export function cleanTranscript(raw, withHints = true) {
  if (typeof raw !== "string") return "";
  const sounds = new Set();
  const moods = new Set();
  for (const tag of raw.match(tagPattern) || []) {
    if (soundTags.has(tag)) sounds.add(soundTags.get(tag));
    if (moodTags.has(tag)) moods.add(moodTags.get(tag));
  }
  const text = raw.replace(/<\|[^<>|]*\|>/g, "").replace(tagPattern, "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const hints = [...sounds].map((s) => `有${s}`).concat([...moods].map((m) => `语气${m}`));
  return withHints && hints.length ? `（${hints.join("，")}）${text}` : text;
}

export function isPCM16kWav(buffer, maxSeconds = Infinity) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.toString("latin1", 0, 4) !== "RIFF" ||
      buffer.readUInt32LE(4) !== buffer.length - 8 || buffer.toString("latin1", 8, 12) !== "WAVE") return false;

  let hasFormat = false;
  let hasData = false;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("latin1", offset, offset + 4);
    const length = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + length + (length % 2);
    if (offset > buffer.length) return false;
    if (id === "fmt ") {
      if (hasFormat || length < 16 || buffer.readUInt16LE(start) !== 1 || buffer.readUInt16LE(start + 2) !== 1 ||
          buffer.readUInt32LE(start + 4) !== 16_000 || buffer.readUInt32LE(start + 8) !== 32_000 ||
          buffer.readUInt16LE(start + 12) !== 2 || buffer.readUInt16LE(start + 14) !== 16) return false;
      hasFormat = true;
    } else if (id === "data") {
      if (!hasFormat || hasData || !length || length > maxSeconds * 32_000 || length % 2 !== 0) return false;
      hasData = true;
    }
  }
  return offset === buffer.length && hasFormat && hasData;
}

const echoBeforeMs = 6_000;
const echoAfterMs = 11_000;
const spokenChars = value => Array.from(value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));

function lcsLength(a, b) {
  const prev = new Uint16Array(b.length + 1);
  const curr = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const ch = a[i - 1];
    for (let j = 1; j <= b.length; j++) {
      curr[j] = ch === b[j - 1] ? prev[j - 1] + 1 : (prev[j] > curr[j - 1] ? prev[j] : curr[j - 1]);
    }
    prev.set(curr);
    curr.fill(0);
  }
  return prev[b.length];
}

export function isSpeakerEcho(mic, app, { substringOnly = false } = {}) {
  const left = spokenChars(mic), right = spokenChars(app);
  if (!left.length || !right.length) return false;
  const spoken = right.join("");
  if (left.some((_, index) => index + 6 <= left.length && spoken.includes(left.slice(index, index + 6).join("")))) return true;
  // 跨段拼接只做连续子串匹配；单段按局部有序重合率（>=60% 且至少 4 字）兜底，短于 5 字的口语反应不误杀。
  if (substringOnly || left.length < 5) return false;
  const sample = left.slice(0, 120);
  const target = right.slice(0, 400);
  const width = Math.min(target.length, Math.ceil(sample.length * 1.25));
  const step = Math.max(1, Math.floor(sample.length / 4));
  for (let start = 0; ; start += step) {
    const end = Math.min(start + width, target.length);
    const slice = target.slice(Math.max(0, end - width), end);
    const matched = lcsLength(sample, slice);
    if (matched >= 4 && matched * 5 >= sample.length * 3) return true;
    if (end >= target.length) break;
  }
  return false;
}

export function createCowatchMedia({ env, lehui, fetchImpl, now, onResult, micGraceMs = 5500 }) {
  const asrModel = env.ECHO_COWATCH_ASR_MODEL?.trim() || "FunAudioLLM/SenseVoiceSmall";
  const visionModel = env.ECHO_COWATCH_VISION_MODEL?.trim() || "Qwen/Qwen3.5-35B-A3B";
  const transcripts = [];
  const visions = [];
  const appResults = [];
  const appRequests = new Set();
  let visionBusy = false;
  let lastVisionAt = -Infinity;

  async function credentials() {
    const apiKey = env.ECHO_SILICONFLOW_KEY?.trim();
    if (apiKey) return { origin: "https://api.siliconflow.cn", apiKey };
    return lehui.siliconFlowCredentials().catch(() => null);
  }

  async function request(path, key, body, headers = {}) {
    const vision = typeof body === "string" && body.includes('"image_url"');
    const meta = { jsonOnly: true, kind: "一起看", via: vision ? "识图接口" : "副接口",
      title: vision ? "看懂画面" : typeof body === "string" ? "整理剧情" : "听写视频声音",
      ...(typeof body !== "string" && { model: asrModel }) };
    return modelFetch(meta, new URL(path, key.origin), {
      method: "POST", redirect: "error", headers: { Authorization: `Bearer ${key.apiKey}`, ...headers },
      body, signal: AbortSignal.timeout(30_000),
    }, fetchImpl);
  }

  function remember(entries, ts, text, extra = {}) {
    if (!text) return;
    entries.push({ ts, text, ...extra });
    // 听写可能乱序返回，按片段时间淘汰最旧的一段。
    entries.sort((a, b) => a.ts - b.ts);
    if (entries.length > 30) entries.shift();
  }

  async function readTranscript(wav, key) {
    const form = new FormData();
    form.set("file", new Blob([wav], { type: "audio/wav" }), "cowatch.wav");
    form.set("model", asrModel);
    const result = await request("/v1/audio/transcriptions", key, form);
    return typeof result?.text === "string" ? result.text.slice(0, 2000).replaceAll(key.apiKey, "〔已隐藏〕") : "";
  }

  async function transcribe(wav, key, ts, source, sessionId) {
    const pending = { ts, sessionId };
    if (source === "app") appRequests.add(pending);
    try {
      const read = readTranscript(wav, key);
      if (source === "app") {
        pending.done = read.then(raw => {
          remember(appResults, ts, cleanTranscript(raw, false), { sessionId });
          const text = cleanTranscript(raw);
          remember(transcripts, ts, text);
          return text;
        });
        const text = await pending.done;
        if (text) await onResult("audio", ts, text, sessionId);
        return;
      }
      // App 声音每十秒才上传，给随后到达的一段和正在听写的片段留出时间。
      const [raw] = await Promise.all([read, delay(micGraceMs, undefined, { ref: false })]);
      const text = cleanTranscript(raw, false);
      if (spokenChars(text).length < 2) return;
      const nearby = row => row.sessionId === sessionId && row.ts >= ts - echoBeforeMs && row.ts <= ts + echoAfterMs;
      await Promise.allSettled([...appRequests].filter(nearby).map(row => row.done));
      const nearbyApp = appResults.filter(nearby).map(row => row.text);
      if (nearbyApp.some(line => isSpeakerEcho(text, line)) ||
          (nearbyApp.length > 1 && isSpeakerEcho(text, nearbyApp.join(""), { substringOnly: true }))) return;
      await onResult("mic", ts, text, sessionId);
    } catch {
      // 不记录上游错误详情或音频内容。
    } finally {
      appRequests.delete(pending);
    }
  }

  async function complete(text) {
    const key = await credentials();
    if (!key) throw new Error("没有配置硅基流动 key");
    const body = JSON.stringify({ model: "Qwen/Qwen3.5-35B-A3B", enable_thinking: false, max_tokens: 1400,
      messages: [{ role: "user", content: text }] });
    const result = await request("/v1/chat/completions", key, body, { "Content-Type": "application/json" });
    const content = result?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("剧情模型没有返回文字");
    return content.replaceAll(key.apiKey, "〔已隐藏〕").trim();
  }

  async function describe(frame, ts, sessionId) {
    if (visionBusy || now() - lastVisionAt < 8_000) return;
    visionBusy = true;
    try {
      const key = await credentials();
      if (!key) return;
      lastVisionAt = now();
      const body = JSON.stringify({
        model: visionModel, enable_thinking: false, max_tokens: 200,
        messages: [{ role: "user", content: [
          { type: "text", text: visionPrompt },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${frame}` } },
        ] }],
      });
      const result = await request("/v1/chat/completions", key, body, { "Content-Type": "application/json" });
      const content = result?.choices?.[0]?.message?.content;
      if (typeof content !== "string") return;
      const text = content.replaceAll(key.apiKey, "〔已隐藏〕").trim();
      remember(visions, ts, text, { page: parseCowatchFrame(text).page });
      if (text) await onResult("vision", ts, text, sessionId);
    } catch {
      // 不记录上游错误详情或画面内容。
    } finally {
      visionBusy = false;
    }
  }

  return { credentials, transcribe, describe, complete, transcripts, visions, asrModel, visionModel };
}
