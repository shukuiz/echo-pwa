const visionPrompt = "用中文客观描述这张抖音截图里的视频内容：画面主体是谁、在做什么、场景氛围，原样摘出视频字幕和标题。如果是评论区，摘出最有意思的两三条评论。忽略点赞数、评论数、分享数、时间、电量、导航栏、按钮和系统弹窗。另外把可辨认的博主名、标题、字幕各写在单独一行，分别以「博主：」「标题：」「字幕：」开头，看不清的字段省略。不要评价，不超过 100 字。";

// SenseVoice 会在文字里夹表情标签：声音事件和说话情绪。翻成文字提示，方便 echo 懂气氛。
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

export function isPCM16kWav(buffer) {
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
      if (!hasFormat || hasData || !length || length % 2 !== 0) return false;
      hasData = true;
    }
  }
  return offset === buffer.length && hasFormat && hasData;
}

export function createCowatchMedia({ env, lehui, fetchImpl, now, onResult }) {
  const asrModel = env.ECHO_COWATCH_ASR_MODEL?.trim() || "FunAudioLLM/SenseVoiceSmall";
  const visionModel = env.ECHO_COWATCH_VISION_MODEL?.trim() || "Qwen/Qwen3.5-35B-A3B";
  const transcripts = [];
  const visions = [];
  let visionBusy = false;
  let lastVisionAt = -Infinity;

  async function credentials() {
    const apiKey = env.ECHO_SILICONFLOW_KEY?.trim();
    if (apiKey) return { origin: "https://api.siliconflow.cn", apiKey };
    return lehui.siliconFlowCredentials().catch(() => null);
  }

  async function request(path, key, body, headers = {}) {
    const response = await fetchImpl(new URL(path, key.origin), {
      method: "POST", redirect: "error", headers: { Authorization: `Bearer ${key.apiKey}`, ...headers },
      body, signal: AbortSignal.timeout(30_000),
    });
    if (response.ok) return response.json();
    await response.body?.cancel();
    return null;
  }

  function remember(entries, ts, text) {
    if (!text) return;
    entries.push({ ts, text });
    // 听写可能乱序返回，按片段时间淘汰最旧的一段。
    entries.sort((a, b) => a.ts - b.ts);
    if (entries.length > 30) entries.shift();
  }

  async function transcribe(wav, key, ts, source) {
    try {
      const form = new FormData();
      form.set("file", new Blob([wav], { type: "audio/wav" }), "cowatch.wav");
      form.set("model", asrModel);
      const result = await request("/v1/audio/transcriptions", key, form);
      if (typeof result?.text !== "string") return;
      const text = cleanTranscript(result.text, source !== "mic").replaceAll(key.apiKey, "〔已隐藏〕").trim();
      if (source === "mic") {
        if ((text.match(/[\p{L}\p{N}]/gu) || []).length >= 2) await onResult("mic", ts, text);
      } else if (text) {
        remember(transcripts, ts, text);
        await onResult("audio", ts, text);
      }
    } catch {
      // 不记录上游错误详情或音频内容。
    }
  }

  async function describe(frame, ts) {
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
      remember(visions, ts, text);
      if (text) await onResult("vision", ts, text);
    } catch {
      // 不记录上游错误详情或画面内容。
    } finally {
      visionBusy = false;
    }
  }

  return { credentials, transcribe, describe, transcripts, visions, asrModel, visionModel };
}
