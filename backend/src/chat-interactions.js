const REACTIONS = ["🥵", "🥺", "🙄", "❗️", "❓"];
const ACTION_PREFIXES = ["[[echo:react:", "[[echo:pat]]"];
const ACTION_MARKER = /\[\[echo:(react|pat)(?::([^\]\r\n]*))?\]\]/g;
const ACTION_INCOMPLETE = /\[\[echo:(?:react|pat)(?=[:\]]|$)[^\n]*$/;
const MESSAGE_ID = /^[\w-]{1,64}$/;
const within = (value, limit) => Array.from(value).slice(0, limit).join("");
const singleLine = (value) => value.replace(/\s+/gu, " ").trim();

export function cleanReactionEmoji(value) {
  const emoji = value === "❗" ? "❗️" : value === "❓️" ? "❓" : value;
  return REACTIONS.includes(emoji) ? emoji : null;
}

export function cleanQuote(quote) {
  if (typeof quote?.id !== "string" || !MESSAGE_ID.test(quote.id) ||
      (quote.who !== "me" && quote.who !== "ai") || typeof quote.text !== "string" || !quote.text.trim()) return null;
  const part = Number.isSafeInteger(quote.part) && quote.part >= 0 ? quote.part : undefined;
  return { id: quote.id, ...(part === undefined ? {} : { part }), who: quote.who, text: within(quote.text.trim(), 120) };
}

export function cleanPatSuffix(value, fromUser) {
  return typeof value === "string" ? within(singleLine(value), 40) : fromUser ? "的脑袋" : "的小脸";
}

export function interactionOptions(value, configuredName) {
  const name = typeof value?.charName === "string" ? within(singleLine(value.charName), 20) : "";
  return { name: name || singleLine(configuredName) || "祂", patSuffix: cleanPatSuffix(value?.patSuffix, false) };
}

export function interactionContext(message, text, { name }) {
  if (message?.role === "user" && Array.isArray(message.turnParts) && message.turnParts.length) {
    return message.turnParts.slice(0, 500).map(part =>
      interactionContext({ ...part, role: "user", turnParts: undefined },
        typeof part?.text === "string" ? part.text : "", { name })).join("\n\n");
  }
  const fromUser = message?.role === "user";
  if (message?.kind === "pat") {
    const subject = fromUser ? "她" : "你";
    const target = fromUser ? message.patSelf === true ? "自己" : "你" : "她";
    return `（${subject}拍了拍${target}${cleanPatSuffix(message.patSuffix, fromUser)}）`;
  }
  const quote = fromUser && cleanQuote(message?.quote);
  if (quote) return `（引用${quote.who === "me" ? "她" : name}的话：「${singleLine(quote.text)}」）\n${text}`;
  const emoji = !fromUser && cleanReactionEmoji(message?.reaction?.emoji);
  return emoji ? `${text}\n（她回应了：${emoji}）`.trimStart() : text;
}

export function interactionTarget(message, userId) {
  const candidate = Array.isArray(message?.originals)
    ? message.originals.findLast(item => item?.kind !== "pat" && typeof item?.id === "string")?.id
    : message?.kind === "pat" ? undefined : message?.id ?? userId;
  return typeof candidate === "string" && MESSAGE_ID.test(candidate) ? candidate : undefined;
}

// 暗号可以和正文在同一行。文件围栏中的文字照原样保留。
function replaceMarkers(text, onAction, streaming) {
  let fence = "";
  return text.split("\n").map((line, index, lines) => {
    const boundary = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (boundary && boundary[1][0] === fence[0] && boundary[1].length >= fence.length && !boundary[2].trim()) fence = "";
      return line;
    }
    if (boundary) {
      fence = boundary[1];
      return line;
    }
    let visible = line.replace(ACTION_MARKER, (_, kind, payload) => {
      onAction?.(kind, payload);
      return "";
    });
    visible = visible.replace(ACTION_INCOMPLETE, () => {
      onAction?.();
      return "";
    });
    if (!streaming) return visible === line || visible.trim() ? visible : null;
    if (index !== lines.length - 1) return visible;
    const tail = visible.lastIndexOf("[[");
    if (tail >= 0 && ACTION_PREFIXES.some(prefix => prefix.startsWith(visible.slice(tail)))) return visible.slice(0, tail);
    return visible.endsWith("[") ? visible.slice(0, -1) : visible;
  }).filter(line => line !== null).join("\n");
}

export function visibleInteractionText(text, streaming = true) {
  return text.includes("[") ? replaceMarkers(text, null, streaming) : text;
}

export function parseInteractionActions(raw) {
  if (!raw.includes("[[echo:")) return { text: raw };
  let emoji, pat;
  let found = false;
  const text = replaceMarkers(raw, (kind, payload) => {
    found = true;
    if (kind === "react") emoji ||= cleanReactionEmoji(payload?.trim()) || undefined;
    if (kind === "pat" && payload === undefined) pat = true;
  }, false);
  return { text: found ? text.trimEnd() : raw, ...(emoji ? { emoji } : {}), ...(pat ? { pat } : {}) };
}
