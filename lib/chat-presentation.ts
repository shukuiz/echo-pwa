import { stripTr, type EchoAction } from "./echo-actions";
import type { Msg } from "./model";

// 外语和只含标点、表情的片段可以连续等待同一份译文。
function canGroupWithTranslation(text: string) {
  return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)
    || !/\p{Script=Han}/u.test(text);
}

/** 记录原文区间，合并时保留空格和换行，单独删除气泡仍能精确定位。 */
export function splitTextIntoBubbles(text: string, streaming = false, groupTranslations = true): string[] {
  const s = String(text ?? "");
  type Span = { start: number; end: number };
  const parts: Span[] = [];
  let line: Span[] = [];
  let start = 0;
  const openQuotes = new Set<string>();
  function sentence(end: number) {
    const raw = s.slice(start, end);
    if (raw.trim()) line.push({ start: start + raw.length - raw.trimStart().length, end: start + raw.trimEnd().length });
    start = end;
    openQuotes.clear();
  }
  function flush(pair: boolean, unfinished = false) {
    let first = line.length;
    if (pair && first) {
      const last = line[first - 1];
      // 译文至少归给紧邻的那一句。流式末句的第一个汉字也可能是日语。
      if (unfinished || canGroupWithTranslation(s.slice(last.start, last.end))) {
        first--;
        while (first && canGroupWithTranslation(s.slice(line[first - 1].start, line[first - 1].end))) first--;
      }
    }
    parts.push(...line.slice(0, first));
    if (first < line.length) parts.push({ start: line[first].start, end: line[line.length - 1].end });
    line = [];
  }
  // 代码和省略号整段跳过，不把其中的换行或句号当边界。
  const special = /```[^\n]*(?:[\s\S]*?\n[ \t]*```[^\n]*|[\s\S]*$)|\.{2,}|\[\[tr:[^\]]*(?:\]\]|\]?$)|\n/;
  // 老版手动转语音的键含当时的分句原文，恢复时沿用旧句界。
  const ending = groupTranslations
    ? /(?:[。！？!?]|\.(?![0-9a-zA-Z]))[。！？!?]*[\p{Pe}\p{Pf}"']*|["']/u
    : /[。！？!?]|\.(?![0-9a-zA-Z])/;
  const tokens = new RegExp(special.source + "|" + ending.source, "gu");
  for (let match = tokens.exec(s); match; match = tokens.exec(s)) {
    const token = match[0], at = match.index;
    if (token.startsWith("```") || token.startsWith("..")) continue;
    if (token.startsWith("[[tr:")) {
      sentence(at);
      flush(groupTranslations);
      const last = parts[parts.length - 1];
      if (last) last.end = at + token.length;
      else parts.push({ start: at, end: at + token.length });
      start = at + token.length;
    } else if (token === "\n") {
      sentence(at);
      flush(false);
      start = at + 1;
    } else if (token === '"' || token === "'") {
      // don't、it's 等词内的撇号不参与引号配对。
      if (token === "'" && /[a-z0-9]/i.test(s.charAt(at - 1)) && /[a-z0-9]/i.test(s.charAt(at + 1))) continue;
      if (!openQuotes.delete(token)) openQuotes.add(token);
    } else {
      for (const quote of token.matchAll(/["']/g)) {
        if (!openQuotes.delete(quote[0])) {
          // 从开引号重新扫描，让它成为下一句的第一个字符。
          tokens.lastIndex = at + quote.index;
          break;
        }
      }
      sentence(tokens.lastIndex);
    }
  }
  const unfinished = !!s.slice(start).trim();
  sentence(s.length);
  flush(streaming, unfinished);
  return parts.length ? parts.map(part => s.slice(part.start, part.end)) : [s];
}

/** 显式暗号占自己的原文，连续的无参暗号依次念末尾尚未选中的句子。 */
export function planVoiceReply(text: string, actions: readonly EchoAction[]) {
  const voices = actions.filter((a): a is Extract<EchoAction, { kind: "voice" }> => a.kind === "voice");
  const explicit = voices.flatMap(a => a.text ? [a.text] : []);
  const body = text === explicit.join("\n") ? "" : text;
  const matches: { start: number; end: number; index: number; part: string }[] = [];
  const targets: number[] = [];
  const parts: string[] = [];
  voices.forEach(({ text: voice }, index) => {
    if (!voice) return;
    const spoken = stripTr(voice);
    if (!spoken) return;
    let start = body.indexOf(spoken);
    while (start >= 0 && matches.some(m => start < m.end && start + spoken.length > m.start)) {
      start = body.indexOf(spoken, start + spoken.length);
    }
    if (start < 0) return;
    const after = start + spoken.length;
    const translation = body.slice(after).match(/^\s*\[\[tr:[^\]]*\]\]/)?.[0] || "";
    matches.push({ start, end: after + translation.length, index, part: translation ? spoken + translation : voice });
  });
  let offset = 0;
  const addText = (value: string) => { if (value.trim()) parts.push(...splitTextIntoBubbles(value)); };
  for (const match of matches.sort((a, b) => a.start - b.start)) {
    addText(body.slice(offset, match.start));
    targets[match.index] = parts.length;
    parts.push(match.part);
    offset = match.end;
  }
  addText(body.slice(offset));
  voices.forEach((voice, index) => {
    if (voice.text && targets[index] === undefined) {
      targets[index] = parts.length;
      parts.push(voice.text);
    }
  });
  const used = new Set(targets);
  const remaining = parts.map((_, i) => i).filter(i => !used.has(i));
  const bare = voices.filter(a => !a.text).length;
  const tail = bare ? remaining.slice(-bare) : [];
  voices.forEach((voice, index) => {
    if (voice.text || !parts.length) return;
    targets[index] = tail.shift() ?? parts.push(parts[parts.length - 1]) - 1;
  });
  return { parts, targets };
}

export function messageBubbleParts(m: Pick<Msg, "role" | "text" | "voiceParts"> & { status?: Msg["status"] }, split: boolean) {
  return m.voiceParts ?? (m.role === "echo" && split ? splitTextIntoBubbles(m.text, m.status === "streaming") : [m.text]);
}

/** 截图沿用所选气泡的句界、译文和语音标记。媒体跟随第一个气泡。 */
export function pickMessageBubbleParts(m: Msg, selected: readonly number[], split: boolean): Msg | undefined {
  const all = messageBubbleParts(m, split);
  const parts = all.map((text, index) => ({ text, index })).filter(p => selected.includes(p.index));
  if (!parts.length) return;
  if (parts.length === all.length) return m;
  const first = selected.includes(0);
  return {
    ...m,
    text: parts.map(p => p.text).join("\n"),
    voiceParts: parts.map(p => p.text),
    voices: m.voices && Object.fromEntries(parts.flatMap((p, i) => m.voices?.[p.index] ? [[i, m.voices[p.index]]] : [])),
    images: first ? m.images : undefined,
    imageCount: first ? m.imageCount : undefined,
    files: first ? m.files : undefined,
    sticker: first ? m.sticker : false,
    stickerLabel: first ? m.stickerLabel : undefined,
    expression: first ? m.expression : undefined,
    album: first ? m.album : undefined,
    letterIds: first ? m.letterIds : undefined,
    card: first ? m.card : undefined,
    quote: first ? m.quote : undefined,
    reaction: first ? m.reaction : undefined,
  };
}

export function voiceLayout(text: string, actions: readonly EchoAction[]) {
  if (!actions.some(a => a.kind === "voice")) return {};
  const { parts, targets } = planVoiceReply(text, actions);
  return { voiceParts: parts, voices: Object.fromEntries(targets.map(i => [i, {}])) };
}

export const fmtDur = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const GROUP_GAP = 5 * 60 * 1000;
export function chatGroup(previous: { role: string; at: number } | undefined, message: { role: string; at: number }) {
  const time = !!previous && message.at - previous.at > GROUP_GAP;
  const date = new Date(message.at);
  const stamp = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return {
    first: !previous || previous.role !== message.role || time,
    time: time ? (new Date(previous!.at).toDateString() === date.toDateString() ? stamp : `${date.getMonth() + 1}月${date.getDate()}日 ${stamp}`) : "",
  };
}

/** 删掉拆好的第几个气泡，其余原文（换行、空行、译文暗号）不动 */
export function removeBubbleParts(text: string, drop: number[], parts = splitTextIntoBubbles(text)): string {
  const s = String(text ?? "");
  const gone = new Set(drop);
  const cuts: [number, number][] = [];
  let cursor = 0;
  parts.forEach((part, i) => {
    const at = s.indexOf(part, cursor);
    if (at < 0) return;
    cursor = at + part.length;
    if (gone.has(i)) cuts.push([at, cursor]);
  });
  let out = s;
  for (const [a, b0] of cuts.reverse()) {
    let start = a, end = b0;
    while (start > 0 && /[ \t\u3000]/.test(out[start - 1])) start--;
    while (end < out.length && /[ \t\u3000]/.test(out[end])) end++;
    const lineStart = start === 0 || out[start - 1] === "\n";
    const lineEnd = end === out.length || out[end] === "\n";
    if (lineStart && lineEnd) {
      if (end < out.length) end++;
      else if (start > 0) start--;
    } else if (!lineStart && !lineEnd) {
      start = a; end = b0;
    }
    out = out.slice(0, start) + out.slice(end);
  }
  return out.replace(/^\n+|\n+$/g, "");
}
