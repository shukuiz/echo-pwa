"use client";

import { chatVoiceBook } from "./erbian/chat-tone";

// 回复不被打断：生成的状态放在页面外面（模块级），离开聊天页、切后台都不会把它弄丢。
// - 每次生成有自己的请求 ID（genId）；只有带同一个 ID 的进度才能改那条消息，旧请求晚到也不会盖掉重试后的回复
// - 后端不因断开连接而取消；流断了就改成按 genId 轮询，回到聊天页时从 /api/chat/active 接上
// - 「停止」走 POST /api/chat/stop，真正让后端停下
import { acknowledgeStoryNote, storyListeningNote } from "./erbian/db";
import { uid, type Msg } from "./model";
import { useSyncExternalStore } from "react";
import { api, ApiError, type ChatInteractions, type GenSnapshot } from "./api";
import { cloudMusicNow, receivePlayerCommand } from "./cloud-player";
import { fileCardFromActions, parseEchoActions, stripInteractionMarkers, type EchoAction } from "./echo-actions";

import { planVoiceReply, voiceLayout } from "./chat-presentation";
import { mergeStep, type ChatStep } from "./chat-steps";
import { chatInput } from "./chat-input";
import { pendingUserMessages } from "./chat-send";
import { expressionContext, forgetStickerMessage, readyStickerLibrary, recognizeOnSend } from "./stickers";
import { parseStickerMarkers, stickerKey } from "./sticker-contract";
import { currentConnection } from "./window-model";
import type { VisionModel } from "./vision";

export type EchoActionContext = { text: string; echoId: string; genId: string; voicePart?: number; voiceTone?: Msg["voiceTone"]; parts?: string[]; expression?: string; card?: Msg["card"]; album?: Msg["album"] };

type SetMessages = (fn: (ms: Msg[]) => Msg[]) => void;
export type LiveGen = { genId: string; echoId: string; model: string; polling: boolean; startedAt: number; lookingAtSticker?: boolean };

let live: LiveGen | null = null;
let ac: AbortController | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let setMsgs: SetMessages | null = null;
let streamLen = 0; // 流式收到的正文长度：切回前台时和后端比一比，看流是不是早就断了
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const setLive = (v: LiveGen | null) => { live = v; emit(); };

export function useLiveGen() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => live, () => null);
}
const liveGen = () => live;
/** 有回复正在生成（自动刷新新版本时要避开）。 */
export const isGenerating = () => !!live;
const newGenId = () => "g" + uid() + uid();

// 只有本页签发起且尚未消费的生成可以控制播放器。刷新能接续，重读历史不执行。
const pendingKey = "echo-music-pending-generation";
let pendingGeneration = "";
function markPending(genId: string) {
  pendingGeneration = genId;
  try {
    if (genId) sessionStorage.setItem(pendingKey, genId);
    else sessionStorage.removeItem(pendingKey);
  } catch {}
}
function finishPlayerTurn(genId: string, status: Msg["status"], card?: Msg["card"]) {
  if (status === "streaming") return;
  let pending = pendingGeneration;
  try { pending ||= sessionStorage.getItem(pendingKey) || ""; } catch {}
  if (pending !== genId) return;
  markPending("");
  if (status === "done" && card?.type === "player_command") receivePlayerCommand(genId, card);
}

/** 只改「这条消息 + 这次生成」 */
function patchIf(echoId: string, genId: string, fn: (m: Msg) => Partial<Msg>) {
  setMsgs?.((ms) => ms.map((m) => (m.id === echoId && m.genId === genId ? { ...m, ...fn(m) } : m)));
}

function streamDisplay(text: string) {
  return parseStickerMarkers(stripInteractionMarkers(text, true).replace(/^[ \t]*\[\[echo:[^\n]*$/gm, "").replace(/\[\[tr:[^\]]*\]?$/, ""), true).text;
}

function applySnapshot(echoId: string, s: GenSnapshot) {
  finishPlayerTurn(s.genId, s.status, s.card);
  const parsed = s.status === "streaming" ? undefined : parseEchoActions(s.text);
  const expression = parseStickerMarkers(parsed?.text ?? s.text, s.status === "streaming");
  patchIf(echoId, s.genId, (m) => {
    // 接续时只恢复展示数据，动作仍由流式结束路径处理。
    const card = s.card ?? (!m.card && parsed ? fileCardFromActions(parsed.actions, m.id) : undefined);
    const layout = parsed ? voiceLayout(expression.text, parsed.actions) : {};
    return {
      text: s.status === "streaming" ? streamDisplay(s.text) : layout.voiceParts?.join("\n") ?? expression.text,
      ...layout,
      expression: expression.name || undefined,
      ...(card ? { card } : {}), album: s.album, offline: s.offline, voiceTone: s.voiceTone,
      reasoning: s.reasoning || undefined, steps: s.steps ?? m.steps,
      innerVoice: s.innerVoice,
      innerVoiceRequested: s.innerVoiceRequested,
      interactionOnly: s.interactionOnly,
      note: s.note || undefined,
      model: s.model || undefined,
      status: s.status,
      ...(s.status === "error" ? { errorMessage: s.errorMessage, errorKind: s.errorKind, actions: s.actions } : { errorMessage: undefined, errorKind: undefined, actions: undefined }),
    };
  });
}

/** 按 genId 轮询后端，直到这次生成结束 */
function poll(echoId: string, genId: string, misses = 0) {
  if (pollTimer) clearTimeout(pollTimer);
  if (live?.genId !== genId) return;
  if (!live.polling) setLive({ ...live, polling: true });
  pollTimer = setTimeout(async () => {
    if (live?.genId !== genId) return;
    try {
      const s = await api.chatGeneration(genId);
      if (live?.genId !== genId) return;
      applySnapshot(echoId, s);
      if (s.status === "streaming") return poll(echoId, genId);
      setLive(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // 后端已经不记得这次生成了（比如后端重启）：别让它一直转圈
        patchIf(echoId, genId, (m) => ({ status: m.text ? "stopped" : "error", errorKind: "network", errorMessage: m.text ? undefined : "这条回复没能接上，可能后端重启了，重试一下吧", actions: ["retry"] }));
        return setLive(null);
      }
      // 网还没回来：慢一点再试（最多约 10 分钟）
      if (misses > 200) { patchIf(echoId, genId, () => ({ status: "error", errorKind: "network", errorMessage: "网络一直没回来，已经写出的字都留着；稍后重试", actions: ["retry"] })); return setLive(null); }
      poll(echoId, genId, misses + 1);
    }
  }, misses ? Math.min(5000, 1500 + misses * 300) : 1200);
}

export async function startGeneration(opts: {
  set: SetMessages; history: Msg[]; echoId?: string; regenerate?: boolean; model?: string; modelConnection?: string; skillIds?: string[]; replyOnly?: boolean; windowId?: string; room?: Msg["room"];
  pillIds?: string[];
  interactions?: ChatInteractions;
  stickerFallback?: VisionModel;
  /** 回复里带了「小动作」暗号时回调：正文已经剥干净，动作交给页面去执行 */
  onSticker?: (messageId: string, stickerId: string) => Promise<void>;
  onAction?: (action: EchoAction, ctx: EchoActionContext) => Promise<boolean> | boolean;
}) {
  setMsgs = opts.set;
  if (live) return;
  const genId = newGenId();
  const echoId = opts.echoId ?? uid();
  const model = opts.model || "";
  const pending = opts.replyOnly ? pendingUserMessages(opts.history, opts.room) : [];
  if (opts.replyOnly && !pending.length) return;
  const latestUser = pending.at(-1) ?? [...opts.history].reverse().find(m => m.role === "user" && m.note !== "共看");
  const room = opts.replyOnly ? opts.room : latestUser?.room;
  markPending(genId);
  if (opts.echoId) {
    void forgetStickerMessage(echoId).catch(() => {});
    opts.set((ms) => ms.map((m) => m.id === echoId ? { ...m, ...(["song", "player_command"].includes(m.card?.type || "") ? { card: undefined } : {}), text: "", voices: undefined, voiceParts: undefined, voiceTone: undefined, offline: undefined, album: undefined, expression: undefined, reasoning: undefined, steps: undefined, innerVoice: undefined, innerVoiceRequested: undefined, note: undefined, status: "streaming", errorMessage: undefined, errorKind: undefined, actions: undefined, genId, model, at: Date.now() } : m));
  } else {
    opts.set((ms) => [...ms, { id: echoId, role: "echo", room, text: "", status: "streaming", genId, model, at: Date.now() }]);
  }
  setLive({ genId, echoId, model, polling: false, startedAt: Date.now() });
  const controller = new AbortController();
  ac = controller;
  streamLen = 0;
  let streamText = "";
  let album: Msg["album"];
  let voiceTone: Msg["voiceTone"];
  let song: Extract<Msg["card"], { type: "song" }> | undefined;
  let command: Extract<Msg["card"], { type: "player_command" }> | undefined;
  let stepSupport = false;
  let interactionOnly = false;
  try {
    const library = await readyStickerLibrary();
    controller.signal.throwIfAborted();
    if (liveGen()?.genId !== genId) return;
    let settingsFallback: Promise<VisionModel> | undefined;
    const fallback = opts.stickerFallback ?? (opts.modelConnection
      ? { connection: opts.modelConnection, model }
      : () => settingsFallback ??= api.getSettings().then(settings => ({ connection: currentConnection(settings), model: model || settings.model })));
    const input = await chatInput(opts.history, pending, !!opts.replyOnly, library, {
      signal: controller.signal,
      recognize: id => recognizeOnSend(id, { fallback }),
      onWait: lookingAtSticker => {
        if (live?.genId === genId) setLive({ ...live, lookingAtSticker });
      },
      onLabel: (ids, stickerLabel) => opts.set(ms => ms.map(m => ids.includes(m.id) && m.sticker && m.role === "user" ? { ...m, stickerLabel } : m)),
    });
    const expressions = expressionContext(await readyStickerLibrary());
    const storyNote = room ? undefined : await storyListeningNote();
    if (liveGen()?.genId !== genId) return;
    controller.signal.throwIfAborted();
    const userId = latestUser?.id;
    const voiceBook = await chatVoiceBook("chatTone");
    controller.signal.throwIfAborted();
    await api.chatStream(input, {
      room, storyTitle: storyNote?.title, replyOnly: opts.replyOnly, windowId: opts.windowId, musicNow: room === "music" ? cloudMusicNow() ?? null : undefined,
      interactions: opts.interactions, voiceBook,
      model: opts.model, modelConnection: opts.modelConnection, expressions, skillIds: opts.skillIds, pillIds: opts.pillIds,
      signal: controller.signal, genId, ids: { user: userId, echo: echoId }, regenerate: opts.regenerate,
      onStepSupport: () => { stepSupport = true; },
      onStep: step => patchIf(echoId, genId, m => ({ steps: mergeStep(m.steps, step) })),
      onReasoning: (t) => patchIf(echoId, genId, (m) => ({ reasoning: (m.reasoning || "") + t })),
      onReasoningTranslated: (t) => patchIf(echoId, genId, () => ({ reasoning: t })),
      onFinalText: (text) => {
        streamText = text;
        streamLen = text.length;
        patchIf(echoId, genId, () => ({ text: streamDisplay(text) }));
      },
      onReplyData: data => { voiceTone = data.voiceTone; patchIf(echoId, genId, () => data); },
      onAlbum: data => { album = data; patchIf(echoId, genId, () => ({ album })); },
      onInteractions: only => { interactionOnly = only; },
      onSong: card => { song = card; patchIf(echoId, genId, () => ({ card })); },
      onPlayerCommand: card => { command = card; patchIf(echoId, genId, () => ({ card })); },
      onNote: (t) => patchIf(echoId, genId, () => ({ note: t })),
      onInnerVoiceRequested: () => patchIf(echoId, genId, () => ({ innerVoiceRequested: true })),
      onInnerVoice: (text, content) => {
        if (content !== undefined) { streamText = content; streamLen = content.length; }
        patchIf(echoId, genId, () => ({ innerVoice: text || undefined, ...(content !== undefined ? { text: streamDisplay(content) } : {}) }));
      },
      onUsage: (u) => patchIf(echoId, genId, () => ({ usage: u })),
      onDelta: (d) => { streamText += d; streamLen = streamText.length; patchIf(echoId, genId, () => ({ text: streamDisplay(streamText) })); },
    });
    if (storyNote) void acknowledgeStoryNote(storyNote).catch(() => {});
    const cur = liveGen();
    if (cur?.genId !== genId || cur.polling) return; // 已经改成轮询接手了
    finishPlayerTurn(genId, "done", command);
    // 暗号只在写完这一下剥一次：流式过程中不会闪出来
    const parsed = parseEchoActions(streamText);
    const expression = parseStickerMarkers(parsed.text);
    const plan = parsed.actions.some(a => a.kind === "voice") ? planVoiceReply(expression.text, parsed.actions) : undefined;
    const text = plan?.parts.join("\n") ?? expression.text;
    const name = expressions.stickerRate === "off" ? undefined
      : expressions.stickers.find((s) => s.id === expression.name || stickerKey(s.name) === stickerKey(expression.name));
    if (name?.id) void opts.onSticker?.(echoId, name.id);
    setMsgs?.((ms) => ms.map((m) => {
      if (m.id !== echoId || m.genId !== genId) return m;
      return { ...m, text, voiceParts: plan?.parts, expression: name ? name.id || name.name : undefined, ...(interactionOnly ? { interactionOnly: true } : {}), status: m.status === "stopped" ? "stopped" : "done" };
    }));
    setLive(null);
    const onAction = opts.onAction;
    let voiceIndex = 0;
    if (onAction) parsed.actions.forEach((action, index) => {
      void runClientAction(action, index, { text, echoId, genId, voiceTone, parts: plan?.parts, voicePart: action.kind === "voice" ? plan?.targets[voiceIndex++] : undefined, expression: name?.id || name?.name, card: command ?? song ?? fileCardFromActions(parsed.actions, echoId), album }, genId, stepSupport, onAction);
    });
  } catch (e) {
    const cur = liveGen();
    if (cur?.genId !== genId || cur.polling) return;
    const err = e as ApiError;
    if (err?.name === "AbortError") { patchIf(echoId, genId, () => ({ status: "stopped" })); return setLive(null); }
    // 连接断了：后端多半还在写，改成按 genId 接上
    if (err instanceof ApiError && err.status === 0) return poll(echoId, genId);
    finishPlayerTurn(genId, "error");
    patchIf(echoId, genId, () => ({ status: "error", errorMessage: err.message, errorKind: err.kind, actions: err.actions }));
    setLive(null);
  } finally {
    if (ac === controller) ac = null;
  }
}

async function runClientAction(action: EchoAction, index: number, context: EchoActionContext,
  genId: string, stepSupport: boolean, run: NonNullable<Parameters<typeof startGeneration>[0]["onAction"]>) {
  const name = action.kind === "memory" ? action.title : action.kind === "file" ? action.name : undefined;
  const step: ChatStep = { type: "step", id: `client-${index}`, kind: action.kind === "memory" ? "remember" : action.kind,
    status: "running", title_args: { name }, startedAt: Date.now() };
  const publish = (event: ChatStep) => {
    if (stepSupport) patchIf(context.echoId, genId, m => ({ steps: mergeStep(m.steps, event) }));
  };
  publish(step);
  let status: "done" | "error" = "done";
  let detail: ChatStep["detail"];
  try {
    if (!await run(action, context)) throw new Error("当前设置或通话状态不允许这项操作");
  } catch (error) {
    status = "error";
    detail = { error: (error as Error).message || "操作没能完成" };
  }
  const endedAt = Date.now();
  const result: ChatStep = { ...step, status, detail, endedAt, durationMs: endedAt - step.startedAt };
  publish(result);
  if (stepSupport) void api.saveChatActionStep(genId, result).catch(() => {});
}

/** 停止：先请后端停（会保留已写的字），连不上后端时才直接断开 */
export async function stopGeneration() {
  const g = live;
  if (!g) return;
  finishPlayerTurn(g.genId, "stopped");
  patchIf(g.echoId, g.genId, () => ({ status: "stopped" }));
  setLive(null);
  if (pollTimer) clearTimeout(pollTimer);
  const controller = ac;
  if (g.lookingAtSticker) { controller?.abort(); return; }
  try { await api.chatStop(g.genId); } catch { controller?.abort(); }
}

/**
 * 回到聊天页 / 从后台切回来：问后端有没有进行中的回复，有就接上；刚结束的把最终结果补上
 */
export async function resumeGenerations(set: SetMessages, windowId: string | undefined, signal: AbortSignal, getMessages: () => readonly Msg[]) {
  let list: GenSnapshot[];
  try { list = (await api.chatActive(signal)).generations; } catch { return; }
  if (signal.aborted || live) return;
  setMsgs = set;
  for (const s of list) {
    if ((s.windowId || undefined) !== windowId) continue;
    if (s.status !== "streaming") {
      finishPlayerTurn(s.genId, s.status, s.card);
      // 已经结束的回复由历史接口恢复，不能当成一次新的生成来播放。
      continue;
    }
    const shouldResume = (m: Msg) => m.id === s.messageId && (m.status === "done" || (!!m.genId && m.genId !== s.genId));
    if (live || getMessages().some(shouldResume)) continue;
    set(ms => {
      const known = ms.find(m => m.id === s.messageId);
      if (known && shouldResume(known)) return ms;
      const row: Msg = {
        ...known, id: s.messageId, room: s.room, role: "echo", text: streamDisplay(s.text),
        reasoning: s.reasoning || undefined, steps: s.steps, innerVoice: s.innerVoice,
        innerVoiceRequested: s.innerVoiceRequested, status: "streaming", genId: s.genId,
        model: s.model, at: known?.at ?? s.startedAt,
      };
      return known ? ms.map(m => m === known ? row : m) : [...ms, row];
    });
    setLive({ genId: s.genId, echoId: s.messageId, model: s.model, polling: true, startedAt: s.startedAt });
    poll(s.messageId, s.genId);
  }
}

/** 页面切回前台：如果流还开着但已经很久没动静，直接按 genId 拉一次最新进度 */
export async function refreshLive() {
  const g = live;
  if (!g || g.lookingAtSticker) return;
  try {
    const s = await api.chatGeneration(g.genId);
    if (live?.genId !== g.genId) return;
    if (s.status !== "streaming") { applySnapshot(g.echoId, s); setLive(null); ac?.abort(); return; }
    if (!g.polling && s.text.length > streamLen) {
      applySnapshot(g.echoId, s); setLive({ ...g, polling: true }); ac?.abort(); poll(g.echoId, g.genId); }
  } catch {}
}
