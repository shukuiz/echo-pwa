import { parseStickerMarkers } from "./sticker-contract";
import type { HistoryMessage } from "./api";
import { fileCardFromActions, parseEchoActions } from "./echo-actions";
import { uid, type Msg } from "./model";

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
