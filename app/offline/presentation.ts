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

export function proseBlocks(source: string, rules: DisplayRule[] = []): ProseBlock[] {
  const value = applyDisplayRules(source, rules);
  const result: ProseBlock[] = [];
  const rows = value.split(/\n+/).map((row) => row.trim()).filter(Boolean);
  for (let i = 0; i < rows.length; i++) {
    let row = rows[i];
    const translation = /\[\[tr:([\s\S]*?)(?:\]\]|\]?$)/.exec(row);
    if (translation) {
      const spoken = row.slice(0, translation.index).trim();
      const quotedChunks = spoken.split(/(「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")/g).filter(Boolean);
      const hasQuotes = quotedChunks.some((chunk) => /^(「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")$/.test(chunk));
      if (!hasQuotes) {
        if (spoken) result.push({ kind: "dialogue", text: cleanQuotes(spoken), translation: translation[1].trim() });
        else if (result.length) result[result.length - 1].translation = translation[1].trim();
        continue;
      }
      let translated: ProseBlock | undefined;
      for (const chunk of quotedChunks) {
        const quoted = /^(「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")$/.test(chunk);
        const text = cleanQuotes(chunk);
        if (!text) continue;
        const block: ProseBlock = { kind: quoted || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "dialogue" : "narrative", text };
        result.push(block);
        if (quoted) translated = block;
      }
      if (translated) translated.translation = translation[1].trim();
      continue;
    }
    const chunks = row.split(/(\*[^*]+\*|\([^()]+\)|（[^（）]+）|〔[^〕]+〕|\[[^\]]+\]|「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")/g).filter(Boolean);
    for (const chunk of chunks) {
      const action = /^(\*[^*]+\*|\([^()]+\)|（[^（）]+）|〔[^〕]+〕|\[[^\]]+\])$/.test(chunk);
      const quoted = /^(「[^」]+」|『[^』]+』|“[^”]+”|"[^"]+")$/.test(chunk);
      const text = action ? chunk.replace(/^\*/, "").replace(/\*$/, "").replace(/^[（(〔\[]/, "").replace(/[）)〕\]]$/, "").trim() : cleanQuotes(chunk);
      if (!text) continue;
      result.push({ kind: action ? "action" : quoted || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "dialogue" : "narrative", text });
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

export function speakableProse(text: string, dialogueOnly: boolean, rules: DisplayRule[] = []) {
  return proseBlocks(text, rules)
    .filter((block) => block.kind === "dialogue" && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(block.text))
    .map((block) => block.text.replace(/\[\[tr:[^\]]*\]\]?$/g, "").trim()).join("。").trim();
}
