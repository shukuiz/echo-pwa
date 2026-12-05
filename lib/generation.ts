"use client";

// 回复不被打断：生成的状态放在页面外面（模块级），离开聊天页、切后台都不会把它弄丢。
// - 每次生成有自己的请求 ID（genId）；只有带同一个 ID 的进度才能改那条消息，旧请求晚到也不会盖掉重试后的回复
// - 后端不因断开连接而取消；流断了就改成按 genId 轮询，回到聊天页时从 /api/chat/active 接上
// - 「停止」走 POST /api/chat/stop，真正让后端停下
import { uid, type Msg } from "./model";
import { useSyncExternalStore } from "react";
import { api, ApiError, type GenSnapshot } from "./api";
import { cloudMusicNow, receivePlayerCommand } from "./cloud-player";
import { fileCardFromActions, parseEchoActions, type EchoAction } from "./echo-actions";

import { mergeStep, type ChatStep } from "./chat-steps";
import { fileKey, loadFileText } from "./chat-files";
import { pendingUserMessages } from "./chat-send";
import { expressionContext, forgetStickerMessage, readyStickerLibrary, recognizeOnSend, rememberStickerMessage, stickerLabel } from "./stickers";
import { readStickerBlob } from "./sticker-storage";
import { stickerImageForChat } from "./sticker-import";
import { parseStickerMarkers, stickerKey } from "./sticker-contract";

type SetMessages = (fn: (ms: Msg[]) => Msg[]) => void;
export type LiveGen = { genId: string; echoId: string; model: string; polling: boolean; startedAt: number };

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
  return parseStickerMarkers(text.replace(/^[ \t]*\[\[echo:(?:music_|write_letter)[^\n]*$/gm, ""), true).text;
}

function applySnapshot(echoId: string, s: GenSnapshot) {
  finishPlayerTurn(s.genId, s.status, s.card);
  const parsed = s.status === "streaming" ? undefined : parseEchoActions(s.text);
  const expression = parseStickerMarkers(parsed?.text ?? s.text, s.status === "streaming");
  patchIf(echoId, s.genId, (m) => {
    // 接续时只恢复展示数据，动作仍由流式结束路径处理。
    const card = s.card ?? (!m.card && parsed ? fileCardFromActions(parsed.actions, m.id) : undefined);
    return {
      text: s.status === "streaming" ? streamDisplay(s.text) : expression.text,
      expression: expression.name || undefined,
      ...(card ? { card } : {}),
      reasoning: s.reasoning || undefined, steps: s.steps ?? m.steps,
      innerVoice: s.innerVoice,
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
  /** 回复里带了「小动作」暗号时回调：正文已经剥干净，动作交给页面去执行 */
  onAction?: (action: EchoAction, ctx: { text: string; echoId: string }) => Promise<boolean> | boolean;
}) {
  setMsgs = opts.set;
  if (live) return;
  const genId = newGenId();
  const echoId = opts.echoId ?? uid();
  const model = opts.model || "";
  const pending = opts.replyOnly ? pendingUserMessages(opts.history, opts.room) : [];
  if (opts.replyOnly && !pending.length) return;
  const latestUser = pending.at(-1) ?? [...opts.history].reverse().find(m => m.role === "user");
  const room = opts.replyOnly ? opts.room : latestUser?.room;
  markPending(genId);
  if (opts.echoId) {
    void forgetStickerMessage(echoId).catch(() => {});
    opts.set((ms) => ms.map((m) => m.id === echoId ? { ...m, ...(["song", "player_command"].includes(m.card?.type || "") ? { card: undefined } : {}), text: "", expression: undefined, reasoning: undefined, steps: undefined, innerVoice: undefined, note: undefined, status: "streaming", errorMessage: undefined, errorKind: undefined, actions: undefined, genId, model, at: Date.now() } : m));
  } else {
    opts.set((ms) => [...ms, { id: echoId, role: "echo", room, text: "", status: "streaming", genId, model, at: Date.now() }]);
  }
  setLive({ genId, echoId, model, polling: false, startedAt: Date.now() });
  const controller = new AbortController();
  ac = controller;
  streamLen = 0;
  // 按 10 条一块滚动（每次发 20~29 条）：开头 10 轮才变一次，上游缓存才命中得上
  const library = await readyStickerLibrary();
  const expressions = expressionContext(library);
  let streamText = "";
  let command: Extract<Msg["card"], { type: "player_command" }> | undefined;
  const usable = opts.history.filter((m) => m.card?.type === "song" || m.card?.type === "player_command" || m.text || m.expression || m.sticker || m.files?.length || m.imageCount || (m.images && m.images.length));
  const pendingIds = new Set(pending.map(m => m.id));
  const context = usable.filter(m => !pendingIds.has(m.id));
  const recent = context.slice(Math.max(0, Math.floor((context.length - 20) / 10) * 10));
  // 文件正文只拼给这一轮：历史里再带一遍会把上下文撑爆
  let lastUser = -1;
  for (let i = recent.length - 1; i >= 0; i--) if (recent[i].role === "user") { lastUser = i; break; }
  const stickerOf = (m: Msg) => library.stickers.find((s) => s.id === (library.messages[m.id] || m.stickerLabel?.id));
  const stickerRefOf = (m: Msg) => {
    const item = stickerOf(m);
    return item ? { id: item.id, name: stickerLabel(item), tags: item.tags || [] } : m.stickerLabel;
  };
  const stickerText = (m: Msg) => {
    const item = stickerRefOf(m);
    const clean = (value: string) => value.replace(/[\[\]\p{Cc}]/gu, " ").trim().slice(0, 50);
    return `[表情：${[clean(item?.name || "未命名表情"), ...(item?.tags || []).slice(0, 3).map(clean)].filter(Boolean).join(" / ")}]`;
  };
  const stickerImages = new Map<string, string>();
  const textOf = (m: Msg, i: number) => {
    if (m.card?.type === "player_command") return [m.text, m.card.label].filter(Boolean).join("\n");
    if (m.card?.type === "song") return [m.text, `【分享歌曲：《${m.card.name}》 - ${m.card.artists}，ID ${m.card.id}】`].filter(Boolean).join("\n");
    if (m.sticker) return stickerText(m);
    if (m.expression) return [m.text, "【echo 发了一张表情包】"].filter(Boolean).join("\n");
    if (!m.files?.length) return m.text || (m.images?.length || m.imageCount ? "【发了图片】" : "");
    if (i !== lastUser && !pendingIds.has(m.id)) {
      return [m.text, ...m.files.map((f) => `【附件：${f.name}（前面发过，内容略）】`)].filter(Boolean).join("\n");
    }
    return [m.text, ...m.files.map(f => f.text ? `【附件：${f.name}】\n${f.text}` : `【附件：${f.name}（仅文件名）】`)].filter(Boolean).join("\n\n");
  };
  const inputFor = (m: Msg, i: number) => {
    return {
      role: m.role,
      text: textOf(m, i),
      ...(m.letterIds?.length ? { letterIds: m.letterIds } : {}),
      ...(i === lastUser && m.files?.length ? { attachmentMeta: {
        text: m.text, files: m.files.map(({ name, bytes, chars }) => ({ name, bytes, chars })),
      } } : {}),
      ...(m.sticker ? { sticker: stickerRefOf(m) || { name: "", tags: [] } } : {}),
      ...(stickerImages.has(m.id) ? { stickerImages: [stickerImages.get(m.id)!] } : {}),
      ...(m.expression || (m.role === "echo" && library.messages[m.id]) ? { usedSticker: true } : {}),
      ...(i === lastUser && !opts.replyOnly && m.images?.length ? { images: m.images } : {}),
    };
  };
  let stepSupport = false;
  try {
    controller.signal.throwIfAborted();
    if (liveGen()?.genId !== genId) return;
    const seen = new Set<string>();
    for (const message of [...recent, ...pending].reverse()) {
      if (!message.sticker) continue;
      const item = stickerOf(message);
      const blob = item && await (async () => await readStickerBlob(item.id, "still") || await readStickerBlob(item.id))().catch(() => undefined);
      if (!item || !blob || seen.has(item.id)) continue;
      seen.add(item.id);
      const image = await stickerImageForChat(blob).catch(() => undefined);
      if (liveGen()?.genId !== genId) return;
      controller.signal.throwIfAborted();
      if (image) stickerImages.set(message.id, image);
      if (seen.size >= 3) break;
    }
    const input = recent.map(inputFor);
    if (pending.length) {
      for (const message of pending) {
        const stickerId = message.sticker && stickerOf(message)?.id;
        if (stickerId) void recognizeOnSend(stickerId);
      }
      const text = (await Promise.all(pending.map(async m => {
        const files = m.files && await Promise.all(m.files.map(async (file, i) => ({
          ...file, text: file.text || await loadFileText(fileKey(m.id, i)),
        })));
        return textOf({ ...m, files }, -1);
      }))).join("\n\n");
      if (liveGen()?.genId !== genId) return;
      controller.signal.throwIfAborted();
      const images = pending.flatMap(m => m.images ?? []).slice(0, 4);
      const letterIds = pending.flatMap(m => m.letterIds ?? []).slice(-5);
      const pictures = pending.flatMap(m => stickerImages.get(m.id) || []);
      input.push({ role: "user", text, ...(images.length ? { images } : {}), ...(pictures.length ? { stickerImages: pictures } : {}), ...(letterIds.length ? { letterIds } : {}) });
    }
    const userId = latestUser?.id;
    await api.chatStream(input, {
      room, replyOnly: opts.replyOnly, windowId: opts.windowId, musicNow: room === "music" ? cloudMusicNow() ?? null : undefined,
      model: opts.model, modelConnection: opts.modelConnection, expressions, skillIds: opts.skillIds, signal: controller.signal, genId, ids: { user: userId, echo: echoId }, regenerate: opts.regenerate,
      onStepSupport: () => { stepSupport = true; },
      onStep: step => patchIf(echoId, genId, m => ({ steps: mergeStep(m.steps, step) })),
      onReasoning: (t) => patchIf(echoId, genId, (m) => ({ reasoning: (m.reasoning || "") + t })),
      onReasoningTranslated: (t) => patchIf(echoId, genId, () => ({ reasoning: t })),
      onFinalText: (text) => {
        streamText = text;
        streamLen = text.length;
        patchIf(echoId, genId, () => ({ text: streamDisplay(text) }));
      },
      onSong: card => patchIf(echoId, genId, () => ({ card })),
      onPlayerCommand: card => { command = card; patchIf(echoId, genId, () => ({ card })); },
      onNote: (t) => patchIf(echoId, genId, () => ({ note: t })),
      onInnerVoice: (text, content) => {
        if (content !== undefined) { streamText = content; streamLen = content.length; }
        patchIf(echoId, genId, () => ({ innerVoice: text || undefined, ...(content !== undefined ? { text: streamDisplay(content) } : {}) }));
      },
      onUsage: (u) => patchIf(echoId, genId, () => ({ usage: u })),
      onDelta: (d) => { streamText += d; streamLen = streamText.length; patchIf(echoId, genId, () => ({ text: streamDisplay(streamText) })); },
    });
    const cur = liveGen();
    if (cur?.genId !== genId || cur.polling) return; // 已经改成轮询接手了
    finishPlayerTurn(genId, "done", command);
    // 暗号只在写完这一下剥一次：流式过程中不会闪出来
    const parsed = parseEchoActions(streamText);
    const expression = parseStickerMarkers(parsed.text);
    const name = expressions.stickerRate === "off" ? undefined
      : expressions.stickers.find((s) => s.id === expression.name || stickerKey(s.name) === stickerKey(expression.name));
    if (name?.id) void rememberStickerMessage(echoId, name.id).catch(() => {});
    setMsgs?.((ms) => ms.map((m) => {
      if (m.id !== echoId || m.genId !== genId) return m;
      return { ...m, text: expression.text, expression: name ? name.id || name.name : undefined, status: m.status === "stopped" ? "stopped" : "done" };
    }));
    setLive(null);
    const onAction = opts.onAction;
    if (onAction) parsed.actions.forEach((action, index) => {
      void runClientAction(action, index, { text: expression.text, echoId }, genId, stepSupport, onAction);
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

async function runClientAction(action: EchoAction, index: number, context: { text: string; echoId: string },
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
  try { await api.chatStop(g.genId); } catch { ac?.abort(); }
}

/**
 * 回到聊天页 / 从后台切回来：问后端有没有进行中的回复，有就接上；刚结束的把最终结果补上
 */
export async function resumeGenerations(set: SetMessages) {
  setMsgs = set;
  let list: GenSnapshot[];
  try { list = (await api.chatActive()).generations; } catch { return; }
  for (const s of list) {
    finishPlayerTurn(s.genId, s.status, s.card);
    let known = false;
    set((ms) => {
      known = ms.some((m) => m.id === s.messageId || m.genId === s.genId);
      if (!known && s.status === "streaming") {
        return [...ms, { id: s.messageId, room: s.room, role: "echo", text: streamDisplay(s.text), reasoning: s.reasoning || undefined, steps: s.steps, innerVoice: s.innerVoice, status: "streaming", genId: s.genId, model: s.model, at: s.startedAt }];
      }
      // 本机这条还在转圈，但后端已经写完：补上结果
      return ms.map((m) => (m.genId === s.genId && m.status === "streaming" && s.status !== "streaming") || (m.genId === s.genId && s.status === "streaming")
        ? { ...m, ...(s.card ? { card: s.card } : {}), text: s.status === "streaming" ? streamDisplay(s.text) : s.text, reasoning: s.reasoning || m.reasoning, steps: s.steps ?? m.steps, innerVoice: s.innerVoice, note: s.note || m.note, status: s.status, errorMessage: s.errorMessage, errorKind: s.errorKind, actions: s.actions }
        : m);
    });
    if (s.status === "streaming" && (!live || live.genId === s.genId) && !(live && !live.polling && ac)) {
      const echoId = s.messageId;
      setLive({ genId: s.genId, echoId, model: s.model, polling: true, startedAt: s.startedAt });
      poll(echoId, s.genId);
    }
  }
}

/** 页面切回前台：如果流还开着但已经很久没动静，直接按 genId 拉一次最新进度 */
export async function refreshLive() {
  const g = live;
  if (!g) return;
  try {
    const s = await api.chatGeneration(g.genId);
    if (live?.genId !== g.genId) return;
    if (s.status !== "streaming") { applySnapshot(g.echoId, s); setLive(null); ac?.abort(); return; }
    if (!g.polling && s.text.length > streamLen) {
      applySnapshot(g.echoId, s); setLive({ ...g, polling: true }); ac?.abort(); poll(g.echoId, g.genId); }
  } catch {}
}
