export type DisplayRule = { name: string; enabled: boolean; find: string; replace: string; flags?: string };
export type ProseBlock = { kind: "narrative" | "dialogue" | "action"; text: string; translation?: string };

export function firstPageOfLastReply<T extends { speaker?: string; sourceIndex?: number }>(entries: T[]) {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].speaker !== "祂") continue;
    const sourceIndex = entries[i].sourceIndex;
    while (i > 0 && entries[i - 1].speaker === "祂" && (sourceIndex === undefined || entries[i - 1].sourceIndex === sourceIndex)) i--;
    return i;
  }
  return 0;
}

export function applyDisplayRules(text: string, rules: DisplayRule[] = []) {
  return rules.reduce((value, rule) => {
    if (!rule.enabled || !rule.find) return value;
    try {
      const match = /^\/(.*)\/([dgimsuvy]*)$/.exec(rule.find);
      const pattern = match ? new RegExp(match[1], match[2]) : new RegExp(rule.find, rule.flags || "g");
      return value.replace(pattern, rule.replace);
    } catch { return value; }
  }, String(text ?? ""));
}

// Keep unfinished tokens out of display rules and both readers. A translation
// belongs to the previous line, even when a chunk ends in the middle of "]]".
export function completeProse(source: string) {
  const pairs: Record<string, string> = {
    "[[": "]]", "「": "」", "『": "』", "“": "”", '"': '"', "*": "*", "**": "**",
    "(": ")", "（": "）", "〔": "〕", "[": "]", "<": ">",
  };
  let end = 0;
  for (let i = 0; i < source.length; i++) {
    const pair = source.slice(i, i + 2);
    const open = pair === "[[" || pair === "**" ? pair : source[i];
    const close = pairs[open];
    if (close) {
      const pos = source.indexOf(close, i + open.length);
      if (pos < 0) break;
      i = pos + close.length - 1;
      // Wait for the translation (or the line break) before mounting dialogue.
      if (!'「『“"'.includes(open)) end = i + 1;
    } else if (open === "\n") end = i + 1;
  }
  return source.slice(0, end).trimEnd();
}

export function proseBlocks(source: string, rules: DisplayRule[] = []): ProseBlock[] {
  const value = applyDisplayRules(source, rules);
  const result: ProseBlock[] = [];
  const rows = value.replace(/(\[\[tr:.*?\]\])/g, "$1\n").split(/\n+/).map((row) => row.trim()).filter(Boolean);
  for (let i = 0; i < rows.length; i++) {
    const translation = /\[\[tr:([\s\S]*?)(?:\]\]|\]?$)/.exec(rows[i]);
    const row = translation ? rows[i].slice(0, translation.index).trim() : rows[i];
    const start = result.length;
    let quotedBlock: ProseBlock | undefined;
    const chunks = row.split(/(\*[^*]+\*|\([^()]+\)|（[^（）]+）|〔[^〕]+〕|\[[^\]]+\]|「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")/g).filter(Boolean);
    for (const chunk of chunks) {
      const action = /^(\*[^*]+\*|\([^()]+\)|（[^（）]+）|〔[^〕]+〕|\[[^\]]+\])$/.test(chunk);
      const quoted = /^(「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")$/.test(chunk);
      const text = action ? chunk.replace(/^\*/, "").replace(/\*$/, "").replace(/^[（(〔\[]/, "").replace(/[）)〕\]]$/, "").trim() : cleanQuotes(chunk);
      if (!text) continue;
      const dialogue = quoted || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
      const block: ProseBlock = { kind: action ? "action" : dialogue ? "dialogue" : "narrative", text };
      result.push(block);
      if (quoted) quotedBlock = block;
    }
    if (translation) {
      const block = quotedBlock ?? result.at(-1);
      if (!block) continue;
      if (result.length > start && block.kind === "narrative") block.kind = "dialogue";
      block.translation = translation[1].trim();
    }
  }
  return result;
}

function cleanQuotes(text: string) { return text.replace(/[「」『』“”"「」*]/g, "").replace(/\[\[tr:[\s\S]*$/, "").trim(); }

export function captionPages(text: string, rules: DisplayRule[] = [], maxCharacters = 100): ProseBlock[] {
  const blocks = proseBlocks(text, rules);
  const pages: ProseBlock[] = [];
  const limit = Math.max(24, maxCharacters);
  for (const block of blocks) {
    if (block.kind === "narrative" && block.text.length > limit) {
      const sentences = block.text.match(/[^。！？!?]+[。！？!?]?/g) || [block.text];
      let part = "";
      for (const sentence of sentences) {
        if (part && (part + sentence).length > limit) { pages.push({ ...block, text: part.trim() }); part = ""; }
        if (sentence.length > limit) {
          const clauses = sentence.match(/[^，,、；;]+[，,、；;]?/g) || [sentence];
          for (const clause of clauses) {
            if (part && (part + clause).length > limit) { pages.push({ ...block, text: part.trim() }); part = ""; }
            if (clause.length > limit) {
              const chars = Array.from(clause);
              while (chars.length > limit) pages.push({ ...block, text: chars.splice(0, limit).join("").trim() });
              part += chars.join("");
            } else part += clause;
          }
        } else part += sentence;
      }
      if (part.trim()) pages.push({ ...block, text: part.trim() });
    } else pages.push(block);
  }
  return pages;
}

export function speakableBlock(block: ProseBlock) {
  if (block.kind !== "dialogue") return "";
  const line = cleanQuotes(block.text);
  return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(line) ? line : "";
}

export function speakableProse(text: string, dialogueOnly: boolean, rules: DisplayRule[] = []) {
  return proseBlocks(text, rules)
    .filter((block) => !dialogueOnly || block.kind === "dialogue")
    .map(speakableBlock)
    .filter(Boolean)
    .reduce((spoken, line) => spoken && !/[。！？!?]$/.test(spoken) ? spoken + "。" + line : spoken + line, "");
}

export type Line = {
  index?: number;
  rich?: boolean;
  pageHTML?: string;
  transient?: boolean;
  character?: string;
  thought?: string;
  original?: string;
  speaker: string;
  text: string;
  action?: string;
  translation?: string;
  kind?: "narrative" | "dialogue" | "action";
  voiceId?: string;
  speech?: string;
  captionPage?: number;
  captionTotal?: number;
};
