import { delBlob, getBlob, listBlobKeys, putBlob, rememberMissingBlob } from "./idb";
import { blobDuration } from "./wav";
import { messageBubbleParts, splitTextIntoBubbles } from "./chat-presentation";
import type { Msg } from "./model";

type Clip = { blob: Blob; dur: number };
const prefix = "chat-tts:";
const clips = new Map<string, Clip>();
const generating = new Map<string, Promise<Clip>>();

export function voiceClipKeys(message: Pick<Msg, "id" | "genId">, parts: string[]) {
  const counts = new Map<string, number>();
  return parts.map(text => {
    const count = counts.get(text) || 0;
    counts.set(text, count + 1);
    return prefix + JSON.stringify([message.id, message.genId || "", text, count]);
  });
}

export const peekVoiceClip = (key: string) => clips.get(key);

export async function loadVoiceClip(key: string) {
  const hit = clips.get(key);
  if (hit) return hit;
  const blob = await getBlob(key);
  if (!blob) return undefined;
  const clip = { blob, dur: await blobDuration(blob).catch(() => 0) };
  if (!clips.has(key)) clips.set(key, clip);
  return clips.get(key);
}

export function makeVoiceClip(key: string, synthesize: () => Promise<Blob>) {
  const pending = generating.get(key);
  if (pending) return pending;
  const task = synthesize().then(async blob => {
    await putBlob(key, blob).catch(() => {});
    const clip = { blob, dur: await blobDuration(blob).catch(() => 0) };
    clips.set(key, clip);
    return clip;
  }).finally(() => generating.delete(key));
  generating.set(key, task);
  return task;
}

export const favoriteVoiceKey = (favoriteId: string, index: number) => `fav-voice:${favoriteId}:${index}`;

export async function removeVoiceClip(key: string) {
  await generating.get(key)?.catch(() => {});
  clips.delete(key);
  await delBlob(key);
}

/** 删气泡时把同一句话的剩余录音移到新的序号。先读完再覆盖。 */
export async function removeVoiceParts(message: Msg, parts: string[], removed: number[]) {
  if (!message.voices) return;
  const before = voiceClipKeys(message, parts);
  const kept = parts.map((text, i) => ({ text, key: before[i] })).filter((_, i) => !removed.includes(i));
  const after = voiceClipKeys(message, kept.map(p => p.text));
  const moves = kept.flatMap((p, i) => p.key === after[i] ? [] : [{ from: p.key, to: after[i] }]);
  await Promise.allSettled(before.flatMap(key => generating.has(key) ? [generating.get(key)!] : []));
  const copies = await Promise.all(moves.map(async move => ({ ...move, clip: await loadVoiceClip(move.from) })));
  const retained = new Set(after);
  const obsolete = before.filter(key => !retained.has(key));
  for (const { to, clip } of copies) {
    if (clip) {
      clips.set(to, clip);
      await putBlob(to, clip.blob).catch(() => {});
    } else obsolete.push(to);
  }
  await Promise.all(obsolete.map(key => { clips.delete(key); return delBlob(key); }));
}

export const savedVoiceKeys = () => listBlobKeys(prefix);

/** 0.33.7 只保存了语音所在的气泡。迁移它的身份，正文仍由服务器提供。 */
export async function migrateVoiceMarks(messages: unknown, split: boolean) {
  if (!Array.isArray(messages)) return;
  await Promise.all(messages.map(async row => {
    if (row?.role !== "echo" || typeof row.id !== "string" || typeof row.text !== "string" || !row.voice || row.voice.pending) return;
    const parts = row.voiceParts ?? (split ? splitTextIntoBubbles(row.text, false, false) : [row.text]);
    const key = voiceClipKeys(row, parts)[row.voice.part ?? 0];
    if (key) await rememberMissingBlob(key);
  }));
}

// 手动「转语音」没有服务器暗号，只在本轮服务器原文仍匹配时恢复。
export function restoreVoiceBars(message: Msg, keys: Set<string>): Msg {
  if (message.role !== "echo" || !message.text || !keys.size) return message;
  const layouts = message.voiceParts ? [message.voiceParts] : [messageBubbleParts(message, true), [message.text]];
  // 手动转语音的旧记录可能只剩音频键，优先保留确实有录音的旧分句。
  if (!message.voiceParts) {
    const legacy = splitTextIntoBubbles(message.text, false, false);
    const current = new Set(voiceClipKeys(message, layouts[0]));
    if (voiceClipKeys(message, legacy).some(key => keys.has(key) && !current.has(key))) layouts.unshift(legacy);
  }
  for (const parts of layouts) {
    const voices = { ...message.voices };
    const matches = voiceClipKeys(message, parts).map((key, index) => keys.has(key) ? index : -1).filter(i => i >= 0);
    if (!matches.length) continue;
    if (message.voiceParts && matches.every(i => voices[i])) return message;
    for (const i of matches) voices[i] ??= {};
    return { ...message, voices, voiceParts: parts };
  }
  return message;
}
