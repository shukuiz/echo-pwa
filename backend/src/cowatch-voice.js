import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getConfig } from "./config.js";
import { normVoice, synthesize } from "./voice.js";

const sampleRate = 16_000;
const bytesPerSecond = sampleRate * 2;

export function pcm16kToWav(pcm) {
  return pcmToWav(pcm, sampleRate);
}

function pcmToWav(pcm, rate) {
  if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2 !== 0) return null;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** 规范化 16kHz 单声道 16-bit PCM WAV：兼容流式占位长度和额外信息块，重封标准 44 字节头并校验时长。 */
export function normalizePCM16kWav(buffer, maxSeconds = 29.99) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 ||
      buffer.toString("latin1", 0, 4) !== "RIFF" || buffer.toString("latin1", 8, 12) !== "WAVE") return null;
  let hasFormat = false;
  let pcm = null;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("latin1", offset, offset + 4);
    const length = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt ") {
      if (hasFormat || length < 16 || start + length > buffer.length ||
          buffer.readUInt16LE(start) !== 1 || buffer.readUInt16LE(start + 2) !== 1 ||
          buffer.readUInt32LE(start + 4) !== sampleRate || buffer.readUInt32LE(start + 8) !== bytesPerSecond ||
          buffer.readUInt16LE(start + 12) !== 2 || buffer.readUInt16LE(start + 14) !== 16) return null;
      hasFormat = true;
      offset = start + length + (length % 2);
    } else if (id === "data") {
      if (!hasFormat) return null;
      let end;
      if (length === 0xffffffff) {
        const available = buffer.length - start;
        end = start + available - (available % 2);
      } else if (length > 0 && start + length <= buffer.length) {
        end = start + length;
      } else {
        return null;
      }
      pcm = buffer.subarray(start, end);
      break;
    } else {
      if (start + length > buffer.length) return null;
      offset = start + length + (length % 2);
    }
  }
  if (!hasFormat || !pcm || !pcm.length || pcm.length % 2 !== 0 || pcm.length > maxSeconds * bytesPerSecond) return null;
  return pcm16kToWav(pcm);
}

// 通知声音按提醒音量播放，又要盖过正在播的视频：保持 16 kHz 清晰度，把说话响度拉到约 -16 dBFS，
// 峰值用软限幅收住，避免爆音。
const targetRms = 5200, maxGain = 8, knee = 0.7 * 32767;
function soften(value) {
  const size = Math.abs(value);
  if (size <= knee) return value;
  const room = 32767 - knee;
  return Math.sign(value) * (knee + room * Math.tanh((size - knee) / room));
}

export function notificationWav(audio) {
  const normalized = normalizePCM16kWav(audio);
  if (!normalized) return null;
  const pcm = normalized.subarray(44);
  const count = pcm.length / 2;
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 2) { const v = pcm.readInt16LE(i); sum += v * v; }
  const rms = Math.sqrt(sum / count);
  const gain = rms > 0 ? Math.min(maxGain, Math.max(1, targetRms / rms)) : 1;
  const loud = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i += 2) {
    loud.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(soften(pcm.readInt16LE(i) * gain)))), i);
  }
  return pcmToWav(loud, sampleRate);
}

export async function synthesizeCowatch(ja, signal) {
  const cfg = normVoice((await getConfig()).voice);
  if (!cfg.enabled || !cfg.apiKey) return null;
  // 请求原始 PCM 后自行封装标准 WAV 头，避免 TTS 流式占位头或附加块被拒。
  const pcm = await synthesize(ja, { ...cfg, language: "Japanese" }, signal, { format: "pcm", sampleRate });
  return pcm16kToWav(pcm);
}

export async function writeCowatchVoice(file, audio) {
  // 下载与网页回放共用响度拉齐后的 16 kHz 单声道 WAV（30 秒内约 1 MB 以下）。
  const compact = notificationWav(audio);
  if (!compact) return false;
  const temporary = file + ".tmp";
  await mkdir(dirname(file), { recursive: true });
  try {
    await writeFile(temporary, compact, { mode: 0o600 });
    await rename(temporary, file);
    return true;
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}
