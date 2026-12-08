import { stripTr, type EchoAction } from "./echo-actions";
import type { Msg } from "./model";

/** 同一套规则用于流式和已完成的回复，后面的文字不会把已经断开的句子合回去。 */
export function splitTextIntoBubbles(text: string): string[] {
  const s = String(text ?? "");
  if (!s.trim()) return [s];
  const ellipses: string[] = [];
  // 译文暗号和省略号一样先遮住，别在里面断句
  const masked = s.replace(/```[^\n]*(?:[\s\S]*?\n[ \t]*```[^\n]*|[\s\S]*$)|\[\[tr:[^\]]*\]\]|\.{2,}|……|···/g, (m) => {
    ellipses.push(m);
    return `\uE000${ellipses.length - 1}\uE001`;
  });
  const restore = (p: string) => p.replace(/\uE000(\d+)\uE001/g, (_, i) => ellipses[Number(i)]).trim();
  const parts: string[] = [];
  const onlyTr = (p: string) => !p.replace(/\[\[tr:[^\]]*\]\]/g, "").trim();
  // 只剩译文暗号的一段（句号后紧跟 [[tr:…]]，或译文单独一行）并回上一句，不然会多一个空气泡；
  // 拼接时保留原来的换行，让每个气泡仍是原文里连续的一段（删气泡靠这个定位）
  const add = (p: string, newLine: boolean) => {
    if (parts.length && onlyTr(p)) parts[parts.length - 1] += (newLine ? "\n" : "") + p;
    else parts.push(p);
  };
  for (const line of masked.split("\n")) {
    const plain = restore(line);
    if (!plain) continue;
    let first = true;
    for (const piece of line.split(/(?<=[。！？!?])|(?<=\.)(?![0-9a-zA-Z])/)) {
      const p = restore(piece);
      if (!p) continue;
      const leading = p.match(/^(?:\[\[tr:[^\]]*\]\][ \t]*)+/)?.[0]?.trimEnd();
      if (leading && parts.length) {
        const indent = piece.match(/^[ \t]+/)?.[0] ?? "";
        add(indent + leading, first);
        const rest = p.slice(leading.length).trimStart();
        if (rest) parts.push(rest);
      } else add(p, first);
      first = false;
    }
  }
  return parts.length ? parts : [s];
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

export function messageBubbleParts(m: Pick<Msg, "role" | "text" | "voiceParts">, split: boolean) {
  return m.voiceParts ?? (m.role === "echo" && split ? splitTextIntoBubbles(m.text) : [m.text]);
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
