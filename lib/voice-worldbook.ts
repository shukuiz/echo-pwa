export const VOICE_TAGS = [
  "laughs", "chuckle", "breath", "inhale", "exhale", "sighs", "gasps",
  "sniffs", "emm", "humming", "clear-throat", "coughs", "pant", "groans",
  "snorts", "lip-smacking", "hissing", "sneezes", "burps",
] as const;

const allowedTags = new Set(VOICE_TAGS.map((tag) => `(${tag})`));
const markup = /\([a-z][a-z -]*\)|<#[^<>\r\n]*>/gi;
const pause = /^<#(?:\d+(?:\.\d+)?|\.\d+)#>$/;
const markupMatch = new RegExp(`^(${markup.source})$`, "i");
const markupGroup = new RegExp(`([ \\t]*)(?:${markup.source})(?:[ \\t]*(?:${markup.source}))*([ \\t]*)`, "gi");
const lineBreak = /(\r?\n)/;

export function cleanVoiceText(text: string): string {
  return text.split(lineBreak).map((line) => line.replace(markupGroup, (full, left, right, offset) => {
    if (offset === 0 || offset + full.length === line.length) return "";
    return left && right ? " " : left || right;
  })).join("");
}

/** 用等长占位保护标签及停顿，避免按句切段时在它们内部断开。 */
export function maskVoiceMarkup(text: string): string {
  return text.replace(markup, (tag) => "\uE000".repeat(tag.length));
}

function sanitizeLine(line: string): string {
  const tokens = line.split(new RegExp(`(${markup.source})`, "gi"));
  const containsSpeech = (token: string) => !markupMatch.test(token) && Boolean(token.trim());
  const first = tokens.findIndex(containsSpeech);
  if (first === -1) return "";
  let last = tokens.length - 1;
  while (!containsSpeech(tokens[last])) last--;

  let tags = 0;
  let previousPause = false;
  let spaces = "";
  let result = "";
  for (const [index, token] of tokens.entries()) {
    if (token && !token.trim()) {
      spaces += token;
      continue;
    }
    if (pause.test(token)) {
      if (index > first && index < last && !previousPause && token.length <= 32) {
        result += spaces + token;
        spaces = "";
        previousPause = true;
      } else if (previousPause) {
        spaces = "";
      }
    } else if (!markupMatch.test(token) && token) {
      result += spaces + token;
      spaces = "";
      previousPause = false;
    } else if (allowedTags.has(token) && tags < 2) {
      result += spaces + token;
      spaces = "";
      previousPause = false;
      tags++;
    }
  }
  return result.trim();
}

export function sanitizeVoiceText(text: string): string {
  return text.split(lineBreak).map((line) => lineBreak.test(line) ? line : sanitizeLine(line)).join("");
}

/** 模型只可插入标记，正文对不上就保留原稿。 */
export function toneOnly(original: string, candidate: string) {
  const exact = candidate.trim().replace(markup, "");
  const same = exact === original || cleanVoiceText(candidate).trim() === original;
  return { clean: original, spoken: sanitizeVoiceText(same ? candidate : original) };
}

/** Retain the tone marks when the UI reads only a bubble from a longer reply. */
export function toneForReply(text: string, candidates: string[]) {
  const original = cleanVoiceText(text).trim();
  if (!original) return text;
  for (const candidate of [...candidates, candidates.join("\n"), candidates.join("")]) {
    const whole = toneOnly(original, candidate).spoken;
    if (whole !== original) return whole;
    let removed = 0;
    const marks: { index: number; tag: string }[] = [];
    const bare = candidate.replace(markup, (tag: string, offset: number) => {
      marks.push({ index: offset - removed, tag });
      removed += tag.length;
      return "";
    });
    const start = bare.indexOf(original);
    if (start < 0) continue;
    const end = start + original.length;
    const inside = marks.filter(mark => mark.index >= start && mark.index <= end);
    if (!inside.length) continue;
    let styled = "";
    let offset = start;
    for (const { index, tag } of inside) {
      styled += bare.slice(offset, index) + tag;
      offset = index;
    }
    styled += bare.slice(offset, end);
    const spoken = toneOnly(original, styled).spoken;
    if (spoken !== original) return spoken;
  }
  return text;
}

export function voiceInstructions(book = ""): string {
  const source = book.trim();
  if (!source) return "";
  return [
    "【语音世界书】",
    "下面这份资料只指导语气、声音和停顿。故事内容、角色及输出格式仍按这次要求来。",
    source,
    `只可插入这些语气标签：${VOICE_TAGS.map((tag) => `(${tag})`).join(" ")}。每段最多两个。`,
    "停顿写成 <#0.5#> 这样的秒数格式，只放在段落中间，避免连续停顿。",
  ].join("\n");
}

export function tonePrompt(book = ""): string {
  return [
    "给用户提供的文字加语气与停顿，按照语音世界书在确有需要的地方插入标记。原文的字、标点、空格及换行必须完全保留。只输出处理后的原文。",
    voiceInstructions(book),
  ].filter(Boolean).join("\n\n");
}
