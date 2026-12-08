const visionPrompt = "用中文客观描述这张抖音截图，包括画面主体和正在做什么，原样摘出屏幕上的字幕、标题和评论文字。不要评价，不超过 120 字。";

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

export function createCowatchMedia({ env, lehui, fetchImpl, now }) {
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
    // ASR requests can finish out of capture order. Evict the oldest segment.
    entries.sort((a, b) => a.ts - b.ts);
    if (entries.length > 30) entries.shift();
  }

  async function transcribe(wav, key, ts) {
    const start = performance.now();
    let text = "";
    try {
      const form = new FormData();
      form.set("file", new Blob([wav], { type: "audio/wav" }), "cowatch.wav");
      form.set("model", asrModel);
      const result = await request("/v1/audio/transcriptions", key, form);
      if (typeof result?.text === "string") {
        text = result.text.replace(/<\|[^<>|]*\|>/g, "").replaceAll(key.apiKey, "〔已隐藏〕").trim();
      }
      remember(transcripts, ts, text);
    } catch {
      // 不记录上游错误详情或音频内容。
    } finally {
      console.log("[cowatch] asr", JSON.stringify({ chars: text.length, ms: Math.round(performance.now() - start) }));
    }
  }

  async function describe(frame, ts) {
    if (visionBusy || now() - lastVisionAt < 8_000) return;
    visionBusy = true;
    try {
      const key = await credentials();
      if (!key) return;
      lastVisionAt = now();
      const start = performance.now();
      let text = "";
      try {
        const body = JSON.stringify({
          model: visionModel, enable_thinking: false, max_tokens: 200,
          messages: [{ role: "user", content: [
            { type: "text", text: visionPrompt },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${frame}` } },
          ] }],
        });
        const result = await request("/v1/chat/completions", key, body, { "Content-Type": "application/json" });
        const content = result?.choices?.[0]?.message?.content;
        if (typeof content === "string") text = content.replaceAll(key.apiKey, "〔已隐藏〕").trim();
        remember(visions, ts, text);
      } catch {
        // 不记录上游错误详情或画面内容。
      } finally {
        console.log("[cowatch] vision", JSON.stringify({ chars: text.length, ms: Math.round(performance.now() - start) }));
      }
    } finally {
      visionBusy = false;
    }
  }

  return { credentials, transcribe, describe, transcripts, visions, asrModel, visionModel };
}
