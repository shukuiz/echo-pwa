import type { Card } from "./model";

// echo 的「小动作」：模型在回复末尾写暗号，前端解析后由调用方决定如何处理
// [[echo:voice]] / [[echo:shot:mine|echo]] / [[echo:memory:kind|标题|内容]] / [[echo:file:名字]] + ```代码块```
export type EchoAction =
  | { kind: "voice"; text?: string }
  | { kind: "shot"; who: "mine" | "echo"; count?: number; caption?: string }
  | { kind: "memory"; memKind: "scene" | "event" | "preference" | "persona"; title: string; text: string }
  | { kind: "file"; name: string; content: string }
  | { kind: "call" };

const MEM_KINDS = ["scene", "event", "preference", "persona"] as const;
type MemKind = (typeof MEM_KINDS)[number];
const isMemKind = (v: string): v is MemKind => (MEM_KINDS as readonly string[]).includes(v);

const VOICE_MARK = /^[ \t]*\[\[echo:(voice)(?::(.*?))?\]\]([ \t]*\[\[tr:[^\]]*\]\])?[ \t]*$/;
const MARK = /^[ \t]*\[\[echo:(voice|shot|memory|file|call)(?::([^\]]*))?\]\][ \t]*$/;
const FILE_OPEN = /^[ \t]*(`{3,})[^`]*$/;
const FILE_CLOSE = /^[ \t]*(`{3,})[ \t]*$/;

// The backend applies these actions. The client only hides the protocol text.
const INTERACTION_MARK = /\[\[echo:(?:pat|react(?::[^\]\r\n]*)?)\]\]/g;
const INCOMPLETE_INTERACTION = /\[\[echo:(?:pat|react)(?=[:\]]|$)[^\n]*$/;
const INTERACTION_PREFIXES = ["[[echo:pat]]", "[[echo:react:"];

export function stripInteractionMarkers(text: string, streaming = false) {
  if (!text.includes("[[")) return text;
  let fence = "";
  return text.split("\n").flatMap((line, index, lines) => {
    const boundary = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (boundary && boundary[1][0] === fence[0] && boundary[1].length >= fence.length && !boundary[2].trim()) fence = "";
      return [line];
    }
    if (boundary) {
      fence = boundary[1];
      return [line];
    }
    let clean = line.replace(INTERACTION_MARK, "").replace(INCOMPLETE_INTERACTION, "");
    if (streaming && index === lines.length - 1) {
      const mark = clean.lastIndexOf("[[");
      if (mark >= 0 && INTERACTION_PREFIXES.some(prefix => prefix.startsWith(clean.slice(mark)))) clean = clean.slice(0, mark);
    }
    return clean === line || clean.trim() || streaming ? [clean] : [];
  }).join("\n");
}

export function fileCardFromActions(
  actions: readonly EchoAction[],
  msgId: string,
): Extract<Card, { type: "file" }> | undefined {
  for (const action of actions) {
    if (action.kind !== "file") continue;
    return {
      type: "file",
      fileId: `h-${msgId}`,
      kind: "preset",
      name: action.name,
      preview: action.content.slice(0, 200),
      content: action.content,
    };
  }
  return undefined;
}

/** 解析已经收完的回复。没有暗号时原样返回，零副作用。 */
export function parseEchoActions(raw: string): { text: string; actions: EchoAction[] } {
  const original = String(raw || "");
  const src = stripInteractionMarkers(original);
  if (src !== original && !src.includes("[[echo:")) return { text: src.trimEnd(), actions: [] };
  if (!src.includes("[[echo:")) return { text: src, actions: [] };

  const lines = src.split(/\r?\n/);
  const kept: string[] = [];
  const actions: EchoAction[] = [];

  for (let i = 0; i < lines.length; i++) {
    const hit = lines[i].match(VOICE_MARK) ?? lines[i].match(MARK);
    if (!hit) {
      kept.push(lines[i]);
      continue;
    }

    const kind = hit[1];
    const payload = (hit[2] || "").trim();

    if (kind === "voice") {
      let translation = hit[3]?.trim() || "";
      if (payload && /^\s*\[\[tr:[^\]]*\]\]\s*$/.test(lines[i + 1] ?? "")) translation += lines[++i].trim();
      actions.push({ kind: "voice", ...(payload ? { text: payload + translation } : {}) });
      continue;
    }
    if (kind === "call") {
      if (!actions.some((a) => a.kind === "call")) actions.push({ kind: "call" });
      continue;
    }
    if (kind === "shot") {
      const [range, ...captionParts] = payload.split("|");
      const [rawWho = "", rawCount] = range.split(":");
      const caption = captionParts.join("|").trim().slice(0, 200);
      const who = rawWho.trim() === "mine" ? "mine" : "echo";
      const parsedCount = rawCount === undefined ? NaN : Number.parseInt(rawCount.trim(), 10);
      const count = Number.isInteger(parsedCount) ? Math.max(1, Math.min(30, parsedCount)) : undefined;
      actions.push({ kind: "shot", who, ...(count === undefined ? {} : { count }), ...(caption ? { caption } : {}) });
      continue;
    }
    if (kind === "memory") {
      const [rawKind = "", rawTitle, ...rest] = payload.split("|");
      const k = rawKind.trim();
      const memKind = isMemKind(k) ? k : "scene";
      const title = (rawTitle || "").trim().slice(0, 40) || "刚刚聊到的事";
      const text = rest.join("|").trim().slice(0, 800) || title;
      actions.push({ kind: "memory", memKind, title, text });
      continue;
    }

    const cleanName = payload.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "").trim();
    const name = cleanName && cleanName !== "." && cleanName !== ".." ? cleanName : "echo.md";
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const openingFence = lines[j]?.match(FILE_OPEN)?.[1];
    if (!openingFence) continue;

    let k = j + 1;
    for (; k < lines.length; k++) {
      const closingFence = lines[k].match(FILE_CLOSE)?.[1];
      if (closingFence && closingFence.length >= openingFence.length) break;
    }

    // 回复已收完时，缺少闭合围栏的文件正文延伸到消息末尾。
    actions.push({ kind: "file", name, content: lines.slice(j + 1, k).join("\n") });
    i = k;
  }

  const text = (actions.some((a) => a.kind === "file") ? kept.filter((l) => l.trim() !== "```") : kept)
    .join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  // 只有语音暗号时，保留要念的话，供语音气泡和重开聊天后的文字回退使用。
  const voiceText = actions.flatMap(a => a.kind === "voice" && a.text ? [a.text] : []).join("\n");
  return { text: text || voiceText, actions };
}

// echo 自己写的译文：[[tr:中文]] 紧跟在外语句子后面。显示在气泡下面、朗读时剥掉
const TR_ALL = /\[\[tr:([^\]]*)\]\]/g;

/** 去掉译文暗号（含流式时写到一半的） */
export function stripTr(text: string): string {
  return String(text ?? "").replace(TR_ALL, "").replace(/\[\[tr:[^\]]*\]?$/, "").replace(/[ \t]+(\n|$)/g, "$1").trim();
}

/** 拆出正文和译文 */
export function splitTr(text: string): { text: string; trs: string[] } {
  const trs: string[] = [];
  String(text ?? "").replace(TR_ALL, (_, t: string) => {
    if (t.trim()) trs.push(t.trim());
    return "";
  });
  return { text: stripTr(text), trs };
}

/** 复制、截图时把译文写成括号 */
export function inlineTr(text: string): string {
  return String(text ?? "").replace(TR_ALL, (_, t: string) => (t.trim() ? `（${t.trim()}）` : "")).replace(/\[\[tr:[^\]]*\]?$/, "");
}
