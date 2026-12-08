import { parseStickerMarkers } from "./sticker-contract";
import type { HistoryMessage } from "./api";
import { fileCardFromActions, parseEchoActions } from "./echo-actions";
import { uid, type Msg } from "./model";
import { seedMessages } from "./mock";

export function hydrateHistoryMessage(m: HistoryMessage): Msg {
  const id = m.id ?? uid();
  const rawText = m.text ?? "";
  const parsed = m.role === "echo" ? parseEchoActions(rawText) : undefined;
  const expression = parsed && parseStickerMarkers(parsed.text);
  const card = m.card ?? (parsed && fileCardFromActions(parsed.actions, id));

  return {
    id,
    role: m.role,
    ...(m.proactive === true ? { proactive: true } : {}),
    ...(m.proactiveThinking ? { proactiveThinking: m.proactiveThinking } : {}),
    ...(Array.isArray(m.files) && m.files.length ? { files: m.files.filter(f => typeof f?.name === "string").map(f => ({ ...f, text: "" })) } : {}),
    ...(m.room === "music" ? { room: m.room } : {}),
    text: expression?.text ?? rawText,
    ...(expression?.name ? { expression: expression.name } : {}),
    ...(m.imageCount ? { imageCount: m.imageCount } : {}),
    ...(m.letterIds?.length ? { letterIds: m.letterIds } : {}),
    ...(m.sticker ? { sticker: true, ...(m.stickerLabel ? { stickerLabel: m.stickerLabel } : {}) } : {}),
    ...(m.album ? { album: m.album } : {}),
    ...(card ? { card } : {}),
    steps: Array.isArray(m.steps) ? m.steps : undefined,
    reasoning: typeof m.reasoning === "string" ? m.reasoning : undefined,
    innerVoice: typeof m.innerVoice === "string" ? m.innerVoice : undefined,
    innerVoiceRequested: m.innerVoiceRequested === true,
    note: typeof m.note === "string" ? m.note : undefined,
    genId: typeof m.genId === "string" ? m.genId : undefined,
    model: typeof m.model === "string" ? m.model : undefined,
    via: typeof m.via === "string" ? m.via : undefined,
    errorKind: typeof m.errorKind === "string" ? m.errorKind : undefined,
    errorMessage: typeof m.errorMessage === "string" ? m.errorMessage : undefined,
    status: m.status === "streaming" ? "stopped" : m.status ?? "done",
    usage: m.usage && typeof m.usage === "object" && typeof m.usage.in === "number" ? m.usage : undefined,
    call: m.call && typeof m.call === "object" && Array.isArray(m.call.turns) ? { dur: Number(m.call.dur) || 0, turns: m.call.turns, dir: m.call.dir === "in" ? "in" : "out", missed: !!m.call.missed } : undefined,
    at: m.at ?? Date.now(),
  };
}

/** 本机只保留能立即画出最近聊天的内容，附件原件仍走原来的存储。 */
export function cachedChatMessages(messages: readonly Msg[]) {
  let budget = 500_000;
  const cached: Msg[] = [];
  for (const row of messages.slice(-60).reverse()) {
    let message: Msg = { ...row, images: undefined, files: row.files?.map(file => ({ ...file, text: "" })) };
    let size = JSON.stringify(message).length;
    if (size > budget && !cached.length) {
      // 即便最新一条超大，也留得住尾巴和上面的正常消息。
      message = { id: row.id, role: row.role, at: row.at, status: row.status, genId: row.genId,
        text: row.text.length > 20_000 ? "…" + row.text.slice(-20_000) : row.text || "这条记录需要联网加载" };
      size = JSON.stringify(message).length;
    }
    budget -= size;
    if (budget < 0) break;
    cached.push(message);
  }
  return cached.reverse();
}

export function restoreChatMessages(value: unknown): Msg[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is Msg => row && typeof row.id === "string" &&
    (row.role === "echo" || row.role === "user") && typeof row.text === "string" &&
    !seedMessages.some(seed => seed.id === row.id && seed.text === row.text))
    .map(row => row.status === "streaming" ? { ...row, status: "stopped" } : row);
}

/** 相同的记录沿用原对象，服务器的编辑与删除仍可同步。 */
export function mergeChatHistory(local: Msg[], remote: Msg[], sameWindow: boolean) {
  if (!sameWindow) return remote;
  const byId = new Map(local.map(row => [row.id, row]));
  const serverIds = new Set(remote.map(row => row.id));
  const next = remote.map(row => {
    const saved = byId.get(row.id);
    if (!saved) return row;
    if (row.genId === saved.genId && saved.status === "streaming") return saved;
    const merged = { ...row, images: saved.images, voice: saved.voice };
    // 服务端消息编辑只支持正文，保留本机已经补上的表情画面和名称。
    if (row.sticker && saved.stickerLabel?.sight && !row.stickerLabel?.sight &&
      (!row.stickerLabel?.id || row.stickerLabel.id === saved.stickerLabel.id)) merged.stickerLabel = saved.stickerLabel;
    if (row.files && saved.files) {
      merged.files = row.files.map((file, index) => {
        const copy = saved.files?.[index];
        return copy?.name === file.name && copy.bytes === file.bytes ? { ...file, text: copy.text } : file;
      });
    }
    return JSON.stringify(merged) === JSON.stringify(saved) ? saved : merged;
  });
  next.push(...local.filter(row => row.status === "streaming" && !serverIds.has(row.id)));
  return next.length === local.length && next.every((row, i) => row === local[i]) ? local : next;
}
