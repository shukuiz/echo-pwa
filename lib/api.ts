import { CHAT_CACHE_KEY } from "./browser-preferences";
import type { PresetPreview, PromptPresetState } from "./prompt-preset";
import type { LehuiSceneState, LehuiTurn } from "./lehui-types";
import type { ChatStep } from "./chat-steps";
import { invalidateReads, refreshRead, resetSessionReads } from "./read-cache";
import { readHistory } from "./history-delta";
import type { KeychainBalance, KeychainDraft, KeychainEntry, KeychainRecord, KeychainVersion } from "./keychain-types";
import type { ServerCodex, ServerLogs, ServerOverview, ServerServices } from "./server-data";
import type { AiStudioModel, AiStudioQuota, CodexQuota } from "./quota-types";
import type { ExpressionContext, Recognition, StickerRef } from "./sticker-contract";
import type {
  Card, MemoryExtra, MemoryItem, MemoryKind, ModelPreset, Msg, Reminder, ReplyAction, ReplyErrorKind,
  FileItem, ReplyStatus, Role, Settings, ThinkFormat, ThinkMode, ThinkingSettings, Usage, WorldbookInjection,
} from "./model";

// 后端 API 封装：聊天流式、记忆、文件、设置、提醒
// 后端地址可用 NEXT_PUBLIC_ECHO_API 覆盖，默认本机 8787（开发/同机部署）
export const ECHO_AUTH_ENABLED = process.env.NEXT_PUBLIC_ECHO_AUTH === "1";
export const ECHO_AUTH_VERIFIED_KEY = "echo-auth-verified";
export const ECHO_AUTH_REQUIRED_EVENT = "echo-auth-required";
/** 本机记住登录的时长：1 年，从首次验证算起，普通检查不续期。 */
export const ECHO_AUTH_REMEMBER_MS = 365 * 24 * 60 * 60 * 1000;
export function verifiedSessionAt() {
  try { return Number(localStorage.getItem(ECHO_AUTH_VERIFIED_KEY)) || 0; } catch { return 0; }
}
export function hasVerifiedSession() {
  const at = verifiedSessionAt();
  return at > 0 && Date.now() - at < ECHO_AUTH_REMEMBER_MS;
}
export function rememberVerifiedSession() {
  try { if (!hasVerifiedSession()) localStorage.setItem(ECHO_AUTH_VERIFIED_KEY, String(Date.now())); } catch {}
}
export function forgetVerifiedSession() {
  try { localStorage.removeItem(ECHO_AUTH_VERIFIED_KEY); localStorage.removeItem(CHAT_CACHE_KEY); sessionStorage.removeItem(ECHO_AUTH_VERIFIED_KEY); } catch {}
}
const API_BASE = ECHO_AUTH_ENABLED ? "" : (process.env.NEXT_PUBLIC_ECHO_API || "http://localhost:8787").replace(/\/+$/, "");

// 同源部署（Vercel）时 /api/* 改走 /eapi/*：echo-pwa-eight 域名上 /api/* 被 Vercel 卡成外部转发（502 DNS_HOSTNAME_NOT_FOUND）
export const wirePath = (path: string) => ECHO_AUTH_ENABLED ? path.replace(/^\/api\//, "/eapi/") : path;
export const apiUrl = (path: string) => API_BASE + wirePath(path);

export type ProactiveDeciderMode = "chat" | "preset" | "custom";
export type ProactiveDeciderInput = { url?: string; apiKey?: string | null; model?: string };
export type ProactiveDeciderTest = { ok: true; elapsedMs: number } | { ok: false; elapsedMs: number; message: string };

export type ProactiveSettings = {
  enabled: boolean;
  wakeMinMin: number;
  wakeMaxMin: number;
  minGapMin: number;
  maxSilenceMin: number;
  quietStart: string;
  quietEnd: string;
  dailyCap: number;
  maxUnanswered: number;
  backoff: boolean;
  notifyTitle: string;
  deciderPresetId: string;
  deciderMode?: ProactiveDeciderMode;
  deciderCustom?: { url: string; model: string; keyMask: string };
  writer: "chat" | "decider";
};

export type ProactiveStatus = {
  settings: ProactiveSettings;
  nextWakeAt: number | string | null;
  backoffFactor: number;
  sentToday: { date: string; count: number };
  log: {
    at: number | string;
    kind: "sent" | "skipped" | "blocked" | "error";
    reason: string | null;
    thought: string | null;
    message: string | null;
    forced: boolean;
    writer: "codex" | "chat" | "decider" | "fallback" | null;
    draft: string | null;
    proactiveThinking?: NonNullable<Msg["proactiveThinking"]>;
  }[];
};

// ---------- 思考（每个连接单独一份，后端 backend/src/thinking.js） ----------
export type ThinkingPlan = { mode: ThinkMode; format: Exclude<ThinkFormat, "auto">; extras: Record<string, unknown>; systemAppend: string; defaults: ThinkingSettings };
// ---------- Codex（ChatGPT 订阅，后端 backend/src/codex.js） ----------
export type CodexEffort = "minimal" | "low" | "medium" | "high" | "xhigh";
export type CodexSettings = { model: string; effort: CodexEffort; showThinking: boolean; thinking?: ThinkingSettings };
export type CodexModel = { id: string; name: string; description: string; efforts: CodexEffort[]; defaultEffort: string; isDefault: boolean; images: boolean };
export type CodexLogin = { loginId: string; url: string; code: string; startedAt: number; error?: string };
export type CodexStatus = {
  installed: boolean; alive: boolean; loggedIn: boolean; busy: boolean;
  account: { type: string; email: string; planType: string } | null;
  hasThread: boolean; threadStartedAt: number; agentsChanged: boolean;
  mcp: Record<string, { status: string; error: string }>; login: CodexLogin | null; error: string;
};
export type ManualFile = { content: string; defaultContent?: string; savedAt?: number };

// ---------- 语音（MiniMax，后端 backend/src/voice.js） ----------
export type VoiceSettings = {
  enabled: boolean; baseUrl: string; groupId: string;
  ttsModel: string; asrModel: string; voiceId: string; speed: number;
  language: string; ttsPrompt: string;
  hasKey: boolean; keyMask: string;
  presets: { id: string; name: string }[];
  ttsModels?: { id: string; name: string }[];
  asrModels?: { id: string; name: string }[];
  languages?: { id: string; name: string }[];
};

export type MoodSettings = { engine: "affect" | "eventide" | "off"; explicit: boolean };
export type EventideSettings = { enabled: boolean; adult: boolean; dreams?: boolean; callWords?: string };
export type EventideState = { cycle: string | null; activeEvent: string | null; levels: { label: string; level: string }[] };
export type Pill = { id: string; name: string; when: string };

export type EchoSettings = Omit<Settings, "apiKey"> & {
  worldbookTokenLimit?: number;
  sereinHookEnabled?: boolean;
  mood?: MoodSettings;
  eventide?: EventideSettings;
  codex?: CodexSettings;
  voice?: VoiceSettings;
  thoughtTranslationReady?: boolean;
  officialModels?: Record<string, string>;
  memoryOwner?: "echo" | "serein";
  timeouts?: ReplyTimeouts;
  defaultTimeouts?: ReplyTimeouts;
  sereinSettingsUrl?: string;
};
type ChatModelDraft = { provider: string; presetId?: string; url?: string; apiKey?: string; anthropicWorkspaceId?: string };

export type GenSnapshot = {
  offline?: Msg["offline"];
  voiceTone?: Msg["voiceTone"];
  interactionOnly?: boolean;
  room?: Msg["room"];
  album?: Msg["album"];
  card?: Extract<Card, { type: "song" | "player_command" }>;
  genId: string; messageId: string; windowId?: string; via: "api" | "codex"; model: string;
  status: ReplyStatus; text: string; reasoning: string; note: string; steps?: ChatStep[];
  innerVoice?: string;
  innerVoiceRequested?: boolean;
  errorKind?: ReplyErrorKind; errorMessage?: string; actions?: ReplyAction[];
  startedAt: number; firstAt: number; lastAt: number; finishedAt: number;
};
/** 当前与归档窗口共用落盘消息；早期记录可缺少非角色字段。 */
export type HistoryMessage = Pick<Msg, "role"> &
  Partial<Pick<Msg, "offline" | "voiceTone" | "room" | "proactive" | "proactiveThinking" | "at" | "genId" | "model" | "via" | "reasoning" | "steps" | "innerVoice" | "innerVoiceRequested" | "note" | "errorKind" | "errorMessage">> & {
    id?: string | null;
    text?: string | null;
    quote?: Msg["quote"];
    reaction?: Msg["reaction"];
    kind?: Msg["kind"];
    patSelf?: boolean;
    patQuiet?: boolean;
    patSuffix?: string;
    interactionOnly?: boolean;
    status?: ReplyStatus | null;
    card?: Card | null;
    album?: Msg["album"];
    files?: Omit<NonNullable<Msg["files"]>[number], "text">[];
    sticker?: boolean;
    stickerLabel?: StickerRef;
    letterIds?: string[];
    imageCount?: number;
    usage?: Usage | null;
    call?: {
      turns?: NonNullable<Msg["call"]>["turns"] | null;
      dur?: unknown;
      dir?: unknown;
      missed?: unknown;
    } | null;
  };

// ---------- 换窗（后端 backend/src/windows.js，资料来自 Serein） ----------
export type ResumeSelection = {
  latest_shadow: boolean; recent_events: boolean; recent_event_limit: number; recent_scenes: boolean; recent_scene_limit: number;
  favorite_scenes: boolean; recent_originals: boolean; recent_original_limit: number; pending_originals: boolean;
  selected_memories: boolean; selected_ids: string[];
};
export type ShadowSections = { title?: string; user_view?: string; self_view?: string; recent_events?: string };
export type ChatWindow = {
  id: string; n: number; title: string; sereinWindowId: string; createdAt: number; archivedAt: number; messageCount: number;
  via?: string; codexThreadId?: string; previousId?: string; hasContext?: boolean;
  shadow?: { title: string; id?: string; revision?: number; sections?: ShadowSections; savedAt: number };
  resume?: { pending: boolean; anchorText?: string; resumedAt?: number };
};
export type WindowList = { activeId: string; selection: ResumeSelection; windows: ChatWindow[]; mode: "resume" | "codex" | "prompt"; modeLabel: string; serein: boolean };
export type LatestShadow = { windowId: string; title: string; revision: number; createdAt?: string; sections: ShadowSections; content: string; portraitViews: Record<string, { text: string; position: number; title: string }> } | null;
export type ResumeItem = { id: string; kind: "shadow" | "event" | "scene" | "raw"; section: string; title: string; role?: string; createdAt?: string; body: string };
export type ResumePreview = { selection: ResumeSelection; counts: Record<string, number>; totals: Record<string, number>; chars: number; items: ResumeItem[] };
export type SwitchResult = { window: ChatWindow; previous: ChatWindow; shadow: { status: "saved" | "skipped" | "empty"; title?: string }; continuity: { mode: string; status: string; items: number } };
export type ResumeCandidate = { id: string; kind: "event" | "scene"; title: string; body_md: string; date: string };

// ---------- tokens 日志 / Codex 额度 / 世界书 / 模型预设 ----------
export type UsageRow = Usage & { id: string; kind: string; tags?: string[]; title?: string; ok?: boolean; error?: string;
  windowId?: string; sessionId?: string; at: number; msgId?: string; preview?: string; call?: boolean };
export type LimitWindow = { usedPercent: number; windowMins: number | null; resetsAt: number | null };
export type CodexLimits = { active: boolean; plan: string; primary: LimitWindow | null; secondary: LimitWindow | null; reached: string | null; allowed: boolean | null; at: number };
export type WorldbookEntry = { title: string; keys: string[]; content: string; constant: boolean; enabled: boolean; authorNote?: true };
export type Worldbook = { id: string; at: number; via?: string; title: string; author?: string; format: string; entries: WorldbookEntry[]; tokens: number; sectioned?: true; category?: string };
export type SpeedResult = { ok: boolean; message?: string; firstMs?: number; totalMs?: number; cps?: number; sample?: string };

export type ReplyTimeouts = { firstToken: number; codexFirstToken: number; stall: number; total: number };

/** status 0 表示没有连上后端。 */
export class ApiError extends Error {
  status: number;
  code?: string;
  savedAt?: number;
  kind?: ReplyErrorKind;
  actions?: ReplyAction[];
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function jsonFetch<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  // 空的 POST/PUT/PATCH 经 Vercel/隧道转发后没有 Content-Type，Fastify 会在路由前直接回 415
  //（「Unsupported Media Type: undefined」），所以统一带一个空对象
  if (opts.body == null && /^(POST|PUT|PATCH)$/i.test(opts.method || "")) opts = { ...opts, body: "{}" };
  if (opts.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { ...opts, headers });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError("连不上 echo 后端", 0, "offline");
  }
  // 写操作不论成败都先作废相关读取（失败的写也可能已部分生效）。
  if (opts.method && opts.method !== "GET") {
    // 很多写操作（预设、钥匙串、语音、模型连接…）都会改到设置，任何写都作废设置的共用读取。
    invalidateReads("/api/settings");
    for (const [pattern, prefixes] of [
      [/^\/api\/favorites(?:\/|$)/, ["/api/favorites"]],
      [/^\/api\/(?:memory|reminders)(?:\/|$)/, ["/api/memory"]],
      [/^\/api\/files(?:\/|$)/, ["/api/files", "/api/worldbooks"]],
      [/^\/api\/(?:worldbooks|windows|settings)(?:\/|$)/, ["/api/worldbooks"]],
      [/^\/api\/album(?:\/|$)/, ["/api/album/list"]],
      [/^\/api\/skills(?:\/|$)/, ["/api/skills"]],
      [/^\/api\/proactive(?:\/|$)/, ["/api/proactive"]],
      [/^\/api\/(?:chat|windows|lehui)(?:\/|$)/, [HISTORY_PATH]],
      [/^\/api\/lehui(?:\/|$)/, ["/api/lehui"]],
      [/^\/api\/prompt-presets(?:\/|$)/, ["/api/prompt-presets"]],
      [/^\/api\/mail(?:\/|$)/, ["/api/mail"]],
    ] as const) {
      if (pattern.test(path.split("?")[0])) prefixes.forEach(invalidateReads);
    }
  }
  if (!res.ok) throw await requestError(res);
  const data = await res.json();
  return data;
}

/**
 * GET through the per-open read dedupe (lib/read-cache.ts): concurrent identical reads share one request,
 * a result is reused for at most `maxAge` ms (default 0). Nothing older is ever returned.
 * The caller's signal only detaches that caller; the shared request keeps going for the others.
 */
export function readJson<T>(path: string, opts: { maxAge?: number; signal?: AbortSignal } = {}) {
  const shared = refreshRead(path, async () => {
    const started = performance.now();
    try { return await jsonFetch<T>(path, { cache: "no-store" }); }
    finally {
      if (process.env.NODE_ENV === "development" && typeof window !== "undefined")
        console.debug(`[echo 首屏] ${path.split("?")[0]} ${Math.round(performance.now() - started)}ms`);
    }
  }, opts.maxAge ?? 0);
  return opts.signal ? detachable(shared, opts.signal) : shared;
}

function detachable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const aborted = () => new DOMException("已取消", "AbortError");
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(aborted());
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export const HISTORY_PATH = "/api/chat/history";

async function requestError(res: Response) {
  const data = await res.json().catch(() => null);
  if (ECHO_AUTH_ENABLED && res.status === 401 && data?.error === "echo_login_required") {
    window.dispatchEvent(new Event(ECHO_AUTH_REQUIRED_EVENT));
  }
  if (data?.error === "no_key") return new ApiError("后端还没设置 API Key，请先到设置页保存", res.status, "no_key");
  const message = typeof data?.message === "string" && data.message;
  const code = typeof data?.code === "string" ? data.code : typeof data?.error === "string" ? data.error : undefined;
  const err = new ApiError(message || `请求失败 (${res.status})`, res.status, code);
  if (typeof data?.savedAt === "number") err.savedAt = data.savedAt; // 美化备份 409：云端那份的时间
  if (typeof data?.kind === "string") err.kind = data.kind;
  if (typeof data?.stage === "string") (err as ApiError & { stage?: string }).stage = data.stage;
  if (Array.isArray(data?.actions)) err.actions = data.actions;
  return err;
}

/** 音频接口失败时仍读取后端返回的 JSON 错误。 */
export async function blobFetch(path: string, opts: RequestInit = {}, format: "mp3" | "audio" = "mp3"): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), opts);
  } catch {
    throw new ApiError("连不上 echo 后端", 0, "offline");
  }
  const type = res.headers.get("content-type") || "";
  if (!res.ok || type.includes("application/json")) {
    if (type.includes("application/json")) throw await requestError(res);
    throw new ApiError(`请求失败 (${res.status})`, res.status);
  }
  const audio = await res.blob();
  if (format === "mp3" && (!audio.size || !/^audio\/(?:mpeg|mp3)(?:;|$)/i.test(type))) {
    throw new ApiError("语音接口没有返回可播放的 MP3", res.status, "voice_format");
  }
  if (!audio.size) throw new ApiError("没有收到音频", res.status, "empty_audio");
  return audio;
}
// ---------- 收藏本 ----------
export type EchoSkill = { id:string; name:string; desc:string; prompt:string; builtin:boolean; enabled:boolean; at:number };

export type FavoriteMsg = { id: string; role: Role; text: string; at: number; voice?: boolean };
export type Favorite = { id: string; title: string; note: string; source: string; messages: FavoriteMsg[]; createdAt: number };

// ---------- 记忆本（字段对齐 Serein：Scene / Event / 喜好 + 人设；见 docs/MEMORY_GATEWAY.md） ----------
export type RecallHit = { id: string; tab?: string; kind?: MemoryKind; title: string; text: string; score: number };

type TurnPart = Pick<Msg, "text" | "quote" | "kind" | "patSelf" | "patSuffix">;
export type ChatInteractions = { charName: string; allowPat: boolean; patSuffix: string };

export interface ChatMsgInput extends TurnPart {
  id?: string;
  role: Role;
  reaction?: Msg["reaction"];
  sticker?: StickerRef;
  stickerImages?: string[];
  letterIds?: string[];
  usedSticker?: boolean;
  /** 发送时间（毫秒）：后端据此在隔得久的地方标出时间线 */
  at?: number;
  originals?: (Pick<Msg, "id" | "text" | "at" | "kind">)[];
  turnParts?: TurnPart[];
  attachmentMeta?: { text: string; files: Omit<NonNullable<Msg["files"]>[number], "text">[] };
  /** 图片（base64 dataURL）：随消息发给后端，由 Codex/模型看图；不会持久化 */
  images?: string[];
}

/** 流式聊天：onDelta 每次收到增量文本；signal 用于停止生成 */
async function chatStream(
  messages: ChatMsgInput[],
  opts: {
    model?: string; signal?: AbortSignal; onDelta: (text: string) => void; onFinalText?: (text: string) => void; onReasoning?: (text: string) => void; onReasoningTranslated?: (text: string) => void;
    /** 后端的小提示：比如接口不认思考参数、已经去掉参数重试 */
    onSong?: (card: Extract<Card, { type: "song" }>) => void;
    onAlbum?: (data: NonNullable<Msg["album"]>) => void;
    onPlayerCommand?: (card: Extract<Card, { type: "player_command" }>) => void;
    room?: Msg["room"]; storyTitle?: string; musicNow?: object | null;
    onNote?: (text: string) => void;
    onStep?: (step: ChatStep) => void;
    onStepSupport?: () => void;
    onInnerVoiceRequested?: () => void;
    onInnerVoice?: (text: string, content?: string) => void;
    onInteractions?: (interactionOnly: boolean) => void;
    interactions?: ChatInteractions;
    /** 这一轮的 tokens 用量（回复写完时到） */
    onUsage?: (usage: Usage) => void;
    /** 前端自己的消息 id：后端按这个存，之后删除 / 重新生成才对得上 */
    ids?: { user?: string; echo?: string };
    /** 重新生成本轮：用户消息已经在记录里，后端不再存一遍 */
    regenerate?: boolean;
    /** 这次生成的请求 ID：断开连接后端也不取消，回来按它接上；只更新带这个 ID 的消息 */
    genId?: string; skillIds?: string[]; pillIds?: string[]; expressions?: ExpressionContext; modelConnection?: string;
    onLehuiScene?: (state: LehuiSceneState) => void;
    /** 打电话：后端回短句口语、不带小动作、不存进聊天记录 */
    voiceBook?: string;
    onReplyData?: (data: Pick<Msg, "voiceTone" | "offline">) => void;
    call?: boolean; replyOnly?: boolean; windowId?: string; lehui?: LehuiTurn;
  }
): Promise<void> {
  // 这一轮会写聊天记录：开始和结束都作废共用的聊天记录读取，之后读到的一定是新的。
  invalidateReads(HISTORY_PATH);
  try { return await chatStreamInner(messages, opts); }
  finally { invalidateReads(HISTORY_PATH); }
}

async function chatStreamInner(
  messages: ChatMsgInput[],
  opts: Parameters<typeof chatStream>[1],
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(apiUrl(opts.lehui ? "/api/lehui/reply" : "/api/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, model: opts.model, modelConnection: opts.modelConnection, expressions: opts.expressions, streamFormat: "ndjson", chatSteps: true, ids: opts.ids, regenerate: opts.regenerate || undefined, genId: opts.genId, skillIds: opts.skillIds, pillIds: opts.pillIds, call: opts.call || undefined, voiceBook: opts.voiceBook, singleTurn: !opts.room && !opts.lehui, room: opts.room, storyTitle: opts.storyTitle, musicNow: opts.musicNow, replyOnly: opts.replyOnly, windowId: opts.windowId, lehui: opts.lehui, interactions: opts.interactions }),
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw Object.assign(new ApiError("连不上 echo 后端", 0, "offline"), { kind: "network" as const, actions: ["retry"] as ReplyAction[] });
  }
  return readChatStream(res, opts);
}

export async function readChatStream(res: Response, opts: Parameters<typeof chatStream>[1] & {
  onOfflineCue?: (data: unknown) => void;
  onOfflineSession?: (data: unknown) => void;
}) {
  if (!res.ok) throw await requestError(res);
  if (res.headers.get("X-Echo-Chat-Steps") === "1") opts.onStepSupport?.();
  const reader = res.body?.getReader();
  if (!reader) throw new Error("无响应流");
  const dec = new TextDecoder();
  const structured = res.headers.get("content-type")?.includes("application/x-ndjson");
  let buffer = "";
  const dispatch = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "ping") return;
    if (event.type === "reasoning_translated") opts.onReasoningTranslated?.(event.text);
    if (event.type === "reasoning") opts.onReasoning?.(event.text);
    if (event.type === "content") opts.onDelta(event.text);
    if (event.type === "final_text") opts.onFinalText?.(event.text);
    if (event.type === "reply_data") opts.onReplyData?.({ voiceTone: event.voiceTone, offline: event.offline });
    if (event.type === "interactions") opts.onInteractions?.(event.interactionOnly === true);
    if(event.type==="offline_cue")opts.onOfflineCue?.(event.data);
    if (event.type === "offline_session" && event.data) opts.onOfflineSession?.(event.data);
    if (event.type === "lehui_scene" && event.data) opts.onLehuiScene?.(event.data);
    if (event.type === "inner_voice") opts.onInnerVoice?.(event.text, event.content);
    if (event.type === "inner_voice_mode") opts.onInnerVoiceRequested?.();
    if (event.type === "step") opts.onStep?.(event);
    if (event.type === "note") opts.onNote?.(event.text);
    if (event.type === "album" && event.data) opts.onAlbum?.(event.data);
    if (event.type === "song" && event.card?.type === "song") opts.onSong?.(event.card);
    if (event.type === "player_command" && event.card?.type === "player_command") opts.onPlayerCommand?.(event.card);
    if (event.type === "usage" && event.usage) opts.onUsage?.(event.usage as Usage);
    if (event.type === "error") throw Object.assign(new ApiError(event.text || "回复中途出错了", 502, "reply_error"), { kind: event.kind, actions: event.actions });
  };
  while (true) {
    let done: boolean, value: Uint8Array | undefined;
    try { ({ done, value } = await reader.read()); } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      // 流在中途断了（切后台、隧道断开）：后端可能还在写，交给调用方去按 genId 接上
      throw Object.assign(new ApiError("连接断了一下", 0, "stream_lost"), { kind: "network" as const, actions: ["retry"] as ReplyAction[] });
    }
    const chunk = done ? dec.decode() : dec.decode(value, { stream: true });
    if (structured) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(dispatch);
      if (done) dispatch(buffer);
    } else if (chunk) {
      opts.onDelta(chunk);
    }
    if (done) break;
  }
}

export type FavoritePage = { favorites: Favorite[]; nextCursor: string | null; total: number };
export function favoritePagePath(query = "", cursor = "") {
  return "/api/favorites?" + new URLSearchParams({ limit: "24", ...(query ? { q: query } : {}), ...(cursor ? { cursor } : {}) });
}

export const api = {
  getSession: () => jsonFetch<{ authenticated: boolean }>("/api/auth/session", { cache: "no-store" }),
  login: async (password: string) => {
    const result = await jsonFetch("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) });
    resetSessionReads();
    if (typeof window !== "undefined") window.dispatchEvent(new Event("echo-login-success"));
    return result;
  },
  logout: async () => {
    const result = await jsonFetch("/api/auth/logout", { method: "POST" });
    resetSessionReads();
    forgetVerifiedSession();
    return result;
  },
  getKeychain: (signal: AbortSignal) =>
    jsonFetch<{ entries: KeychainRecord[] }>("/api/keychain", { signal, cache: "no-store" }),
  putKeychainEntry: (id: string, entry: KeychainEntry & { apiKey: string; makePreset?: boolean; syncPreset?: boolean }, signal: AbortSignal) =>
    jsonFetch<KeychainRecord & { presetError?: string }>(`/api/keychain/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(entry), signal }),
  deleteKeychainEntry: (entry: KeychainVersion, signal: AbortSignal) =>
    jsonFetch<KeychainRecord>(`/api/keychain/${encodeURIComponent(entry.id)}`, { method: "DELETE", body: JSON.stringify(entry), signal }),
  getKeychainSecret: (entry: KeychainVersion, signal: AbortSignal) =>
    jsonFetch<{ apiKey: string; revision: string }>(`/api/keychain/${encodeURIComponent(entry.id)}/secret?revision=${encodeURIComponent(entry.revision)}`, { signal, cache: "no-store" }),
  getKeychainBalance: (id: string, signal: AbortSignal) =>
    // 代理可能把空 POST 转成分块请求。发送 JSON 正文，让 Fastify 正常解析。
    jsonFetch<KeychainBalance>(`/api/keychain/${encodeURIComponent(id)}/balance`, { method: "POST", body: "{}", signal, cache: "no-store" }),
  makeKeychainPreset: (id: string, signal: AbortSignal) =>
    jsonFetch<KeychainEntry>(`/api/keychain/${encodeURIComponent(id)}/preset`, { method: "POST", signal }),
  importKeychainPreset: (draft: KeychainDraft & { presetId: string }, signal: AbortSignal) =>
    jsonFetch<{ entry: KeychainEntry; imported: boolean }>("/api/keychain/import", { method: "POST", body: JSON.stringify(draft), signal }),

  getPushVapid: () => jsonFetch<{ publicKey: string }>("/api/push/vapid", { cache: "no-store" }),
  pushSubscriptionStatus: (subscription: PushSubscriptionJSON) =>
    jsonFetch<{ registered?: boolean; publicKey?: string }>("/api/push/subscribe", { method: "POST", body: JSON.stringify({ subscription, check: true }) }),
  subscribePush: (subscription: PushSubscriptionJSON) =>
    jsonFetch("/api/push/subscribe", { method: "POST", body: JSON.stringify({ subscription }) }),
  unsubscribePush: (endpoint: string) =>
    jsonFetch("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint }) }),
  pushPresence: (visible: boolean, page?: { clientId: string; revision: number }) => {
    const path = "/api/push/presence";
    const body = JSON.stringify({ visible, ...page });
    // Keep the authenticated same-origin background update queued when iOS suspends the page.
    if (!visible && typeof location !== "undefined" && navigator.sendBeacon &&
        new URL(apiUrl(path), location.href).origin === location.origin &&
        navigator.sendBeacon(apiUrl(path), new Blob([body], { type: "application/json" }))) {
      return Promise.resolve({ ok: true });
    }
    return jsonFetch(path, { method: "POST", keepalive: !visible, body });
  },
  testPush: () =>
    jsonFetch<{ sent: number; failed: number; subscriptions: number }>("/api/push/test", { method: "POST" }),
  getProactive: (signal?: AbortSignal) => readJson<ProactiveStatus>("/api/proactive", { signal }),
  updateProactive: (settings: Omit<Partial<ProactiveSettings>, "deciderCustom"> & { deciderCustom?: ProactiveDeciderInput }) =>
    jsonFetch<ProactiveStatus>("/api/proactive/settings", { method: "PUT", body: JSON.stringify(settings) }),
  listProactiveDeciderModels: (input: ProactiveDeciderInput) =>
    jsonFetch<{ models: string[] }>("/api/proactive/decider/models", { method: "POST", body: JSON.stringify(input) }),
  testProactiveDecider: (input: ProactiveDeciderInput) =>
    jsonFetch<ProactiveDeciderTest>("/api/proactive/decider/test", { method: "POST", body: JSON.stringify(input) }),
  runProactive: () => jsonFetch<{ result: unknown; status: ProactiveStatus }>("/api/proactive/run", { method: "POST" }),

  appendMessage: (message: Msg, windowId?: string) => jsonFetch<{ ok: true }>("/api/chat/messages", {
    method: "POST", body: JSON.stringify({
      id: message.id, windowId, text: message.text, room: message.room, sticker: message.sticker, stickerLabel: message.stickerLabel, letterIds: message.letterIds,
      imageCount: message.images?.length, files: message.files?.map(({ name, bytes, chars }) => ({ name, bytes, chars })),
      quote: message.quote, kind: message.kind, patSelf: message.patSelf, patQuiet: message.patQuiet, patSuffix: message.patSuffix,
    }),
  }),
  setReaction: (id: string, emoji: string | null, windowId?: string) =>
    jsonFetch<{ reaction: NonNullable<Msg["reaction"]> | null }>(`/api/chat/messages/${encodeURIComponent(id)}/reaction`, {
      method: "PATCH", body: JSON.stringify({ emoji, windowId }),
    }),
  // 聊天历史
  /** store、桌面小组件、聊天页共用一份请求。冷启动拉全量，之后按版本拉增量。 */
  getHistory: (signal?: AbortSignal, maxAge?: number) => {
    const shared = readHistory<HistoryMessage>(HISTORY_PATH, path => jsonFetch(path, { cache: "no-store" }), maxAge ?? 0);
    return signal ? detachable(shared, signal) : shared;
  },
  saveCallLog: (log: { id: string; text: string; dur: number; turns: { role: Role; text: string }[]; dir: "in" | "out"; missed?: boolean }) =>
    jsonFetch<{ ok: true; id: string }>("/api/chat/call-log", { method: "POST", body: JSON.stringify(log) }),
  chatStream,
  getPills: (signal?: AbortSignal) => jsonFetch<Pill[]>("/api/pills", { cache: "no-store", signal }),
  /** 进行中 / 刚结束的回复（回到聊天页时接上） */
  chatActive: (signal?: AbortSignal) => jsonFetch<{ generations: GenSnapshot[] }>("/api/chat/active", { cache: "no-store", signal }),
  saveChatActionStep: (genId: string, step: ChatStep) => jsonFetch<{ ok: true }>("/api/chat/action-step", {
    method: "POST",
    body: JSON.stringify({ genId, id: step.id, kind: step.kind, status: step.status, startedAt: step.startedAt,
      endedAt: step.endedAt, name: step.title_args?.name, error: step.detail?.error }),
  }),
  chatGeneration: (genId: string) => jsonFetch<GenSnapshot>(`/api/chat/generations/${encodeURIComponent(genId)}`, { cache: "no-store" }),
  /** 「停止」：真正让后端取消这次生成 */
  chatStop: (genId: string) => jsonFetch<{ ok: true; stopped: boolean }>("/api/chat/stop", { method: "POST", body: JSON.stringify({ genId }) }),
  /** 思考翻译（免费）：展开思考框时才调用；不需要翻 / 失败时 text 为空 */
  translateThought: (text: string) => jsonFetch<{ text?: string; skipped?: string }>("/api/thought/translate", { method: "POST", body: JSON.stringify({ text }) }),
  /** 批量删除聊天记录（多选删除、重新生成前删旧回复） */
  /** 删掉一条消息里的几个气泡：把剩下的原文写回去 */
  editMessageText: (id: string, text: string) =>
    jsonFetch<{ ok: true }>(`/api/chat/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ text }) }),
  deleteMessages: (ids: string[]) =>
    jsonFetch<{ ok: true; deleted: number }>("/api/chat/messages", { method: "DELETE", body: JSON.stringify({ ids }) }),

  // 换窗 / 历史窗口
  getWindows: (signal?: AbortSignal) => jsonFetch<WindowList>("/api/windows", { cache: "no-store", signal }),
  getWindow: (id: string, signal?: AbortSignal) => jsonFetch<{ window: ChatWindow; active: boolean; readOnly: boolean; messages: HistoryMessage[] }>(`/api/windows/${encodeURIComponent(id)}`, { cache: "no-store", signal }),
  latestShadow: () => jsonFetch<{ shadow: LatestShadow }>("/api/windows/shadow/latest", { cache: "no-store" }),
  previewResume: (selection: ResumeSelection) => jsonFetch<ResumePreview>("/api/windows/preview", { method: "POST", body: JSON.stringify({ selection }) }),
  resumeCandidates: (q: string, kind = "") => jsonFetch<{ items: ResumeCandidate[]; total: number }>(`/api/windows/candidates?q=${encodeURIComponent(q)}&kind=${kind}`, { cache: "no-store" }),
  switchWindow: (body: { selection: ResumeSelection; skipShadow?: boolean; skipContinuity?: boolean }) =>
    jsonFetch<SwitchResult>("/api/windows/switch", { method: "POST", body: JSON.stringify(body) }),
  dismissWindowReminder: (windowId: string) =>
    jsonFetch<{ ok: true; remindSwitch: false }>("/api/windows/reminder/dismiss", { method: "POST", body: JSON.stringify({ windowId }) }),

  stickerBackupCatalog: <T>() => jsonFetch<{ entries: T[] }>("/api/stickers/backup", { cache: "no-store", signal: AbortSignal.timeout(12_000) }),
  saveStickerBackup: (id: string, body: unknown) =>
    jsonFetch(`/api/stickers/backup/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body), signal: AbortSignal.timeout(12_000) }),
  deleteStickerBackup: (id: string) => jsonFetch(`/api/stickers/backup/${encodeURIComponent(id)}`, { method: "DELETE", signal: AbortSignal.timeout(12_000) }),
  saveStickerBackupImage: (hash: string, blob: Blob) =>
    jsonFetch(`/api/stickers/backup/image/${encodeURIComponent(hash)}`, {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: blob, signal: AbortSignal.timeout(45_000),
    }),
  readStickerBackupImage: async (hash: string, signal?: AbortSignal) => {
    const deadline = AbortSignal.timeout(12_000);
    const response = await fetch(apiUrl(`/api/stickers/backup/image/${encodeURIComponent(hash)}`), {
      cache: "no-store", signal: signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, deadline]) : signal || deadline,
    });
    if (!response.ok) throw await requestError(response);
    return response.blob();
  },
  recognizeVisionSticker: (connection: string, model: string, image: string, signal?: AbortSignal) =>
    jsonFetch<Recognition>("/api/vision/sticker", { method: "POST", body: JSON.stringify({ connection, model, image }), signal }),
  searchKaomoji: (q: string, signal?: AbortSignal) =>
    jsonFetch<{ faces: string[] }>(`/api/stickers/kaomoji?q=${encodeURIComponent(q)}`, { signal, cache: "no-store" }),

  // 技能库
  getSkills: () => readJson<{ skills: EchoSkill[] }>("/api/skills"),
  saveSkill: (payload: Partial<EchoSkill>) => jsonFetch<{ skills: EchoSkill[] }>("/api/skills", { method: "POST", body: JSON.stringify(payload) }),
  deleteSkill: (id: string) => jsonFetch(`/api/skills/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // 收藏本
  getFavoritePage: (query = "", cursor = "") => readJson<FavoritePage>(favoritePagePath(query, cursor)),
  getFavorites: () => jsonFetch<{ favorites: Favorite[] }>("/api/favorites", { cache: "no-store" }),
  addFavorite: (f: { messages: FavoriteMsg[]; title?: string; note?: string; source?: string }) =>
    jsonFetch<Favorite>("/api/favorites", { method: "POST", body: JSON.stringify(f) }),
  updateFavorite: (id: string, patch: { title?: string; note?: string }) =>
    jsonFetch<Favorite>(`/api/favorites/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(patch) }),
  deleteFavorite: (id: string) => jsonFetch(`/api/favorites/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }),

  // 美化设置云端备份（不含图片）
  getBeauty: (signal?: AbortSignal) => jsonFetch<{ beauty: unknown; savedAt: number }>("/api/beauty", { cache: "no-store", signal }),
  putBeauty: (beauty: unknown, savedAt: number) =>
    jsonFetch<{ ok: true; savedAt: number }>("/api/beauty", { method: "PUT", body: JSON.stringify({ beauty, savedAt }) }),

  // 设置（Key 只走后端，前端拿到的已脱敏）
  getSettings: (signal?: AbortSignal) => readJson<EchoSettings>("/api/settings", { signal }),
  getEventideState: () => readJson<EventideState | null>("/api/eventide/state"),
  saveSettings: (patch: Record<string, unknown>) => jsonFetch<EchoSettings>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),
  createPreset: (p: { name: string; url: string; apiKey?: string; model?: string; activate?: boolean }) =>
    jsonFetch<EchoSettings>("/api/presets", { method: "POST", body: JSON.stringify(p) }),
  updatePreset: (id: string, p: { name?: string; url?: string; apiKey?: string; model?: string; activate?: boolean; thinking?: Partial<ThinkingSettings> }) =>
    jsonFetch<EchoSettings>(`/api/presets/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(p) }),
  deletePreset: (id: string) => jsonFetch<EchoSettings>(`/api/presets/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }),
  /** 思考设置预览：后端算出「最终会加到请求里的参数」，和聊天时同一个函数 */
  previewThinking: (body: { thinking: Partial<ThinkingSettings>; provider: string; model?: string }) =>
    jsonFetch<ThinkingPlan>("/api/settings/thinking-preview", { method: "POST", body: JSON.stringify(body) }),
  testConnection: () => jsonFetch<{ ok: boolean; message: string }>("/api/settings/test", { method: "POST" }),
  listChatModels: (draft: ChatModelDraft) =>
    jsonFetch<{ models: string[] }>("/api/settings/chat-models", { method: "POST", body: JSON.stringify(draft) }),
  // Codex（ChatGPT 订阅）
  codexStatus: () => jsonFetch<CodexStatus>("/api/codex/status", { cache: "no-store" }),
  codexModels: () => jsonFetch<{ models: CodexModel[] }>("/api/codex/models", { cache: "no-store" }),
  codexResetThread: () => jsonFetch<{ ok: true }>("/api/codex/thread/reset", { method: "POST", body: "{}" }),
  codexLogin: () => jsonFetch<{ loggedIn: boolean } & Partial<CodexLogin>>("/api/codex/login", { method: "POST" }),
  codexCancelLogin: () => jsonFetch<{ ok: true }>("/api/codex/login/cancel", { method: "POST" }),

  // 语音（MiniMax）：合成回 mp3，识别收 wav 二进制
  getVoice: () => jsonFetch<VoiceSettings>("/api/voice/status", { cache: "no-store" }),
  saveVoice: (voice: Record<string, unknown>) => jsonFetch<EchoSettings>("/api/settings", { method: "PUT", body: JSON.stringify({ voice }) }),
  speak: (text: string, signal?: AbortSignal) => blobFetch("/api/voice/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal }),
  speakTest: () => blobFetch("/api/voice/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  transcribe: (audio: Blob) => jsonFetch<{ text: string; duration: number }>("/api/voice/asr", {
    method: "POST", headers: { "Content-Type": audio.type || "audio/wav" }, body: audio,
  }),

  // 附件：把文件抽成文字（PDF / Word / 文本）
  extractFile: (name: string, mime: string, data: string) =>
    jsonFetch<{ name: string; chars: number; truncated: boolean; text: string }>("/api/attach/extract", {
      method: "POST", body: JSON.stringify({ name, mime, data }),
    }),

  // 说明书（echo 的 AGENTS.md）
  getManual: () => jsonFetch<ManualFile>("/api/manual", { cache: "no-store" }),
  saveManual: (content: string) => jsonFetch<ManualFile>("/api/manual", { method: "PUT", body: JSON.stringify({ content }) }),
  resetManual: () => jsonFetch<ManualFile>("/api/manual/reset", { method: "POST" }),

  // 记忆
  saveSummary: (id:string,text:string,version:number) => jsonFetch(`/api/memory/${encodeURIComponent(id)}/summary`,{method:"PUT",body:JSON.stringify({text,version})}),
  getProject: () => jsonFetch<{repo:string; branch:string; version:string; text:string; writable:boolean}>("/api/project/instructions", {cache:"no-store"}),
  saveProject: (text:string,version:string) => jsonFetch<{version:string;commit:string}>("/api/project/instructions", {method:"PUT",body:JSON.stringify({text,version})}),
  getMemory: () => readJson<{ shared?: boolean; memory: MemoryItem[]; reminders: Reminder[] }>("/api/memory"),
  addMemory: (m: { tab?: string; title?: string; text: string; pinned?: boolean } & MemoryExtra) =>
    jsonFetch("/api/memory", { method: "POST", body: JSON.stringify(m) }),
  updateMemory: (id: string, patch: Record<string, unknown>, keepalive = false) =>
    jsonFetch(`/api/memory/${id}`, { method: "PUT", keepalive, body: JSON.stringify(patch) }),
  deleteMemory: (id: string, version?: number) => jsonFetch(`/api/memory/${encodeURIComponent(id)}?version=${version ?? ""}`, { method: "DELETE", keepalive: true }),
  /** 记忆召回测试：先向量筛选再重排；没配置模型时后端回 503 memory_recall_unconfigured */
  recallMemory: (query: string, limit = 5) =>
    jsonFetch<{ results: RecallHit[] }>("/api/memory/recall", { method: "POST", body: JSON.stringify({ query, limit }) }),

  // 提醒
  addReminder: (r: { text: string; time: number; pinned?: boolean }) =>
    jsonFetch("/api/reminders", { method: "POST", body: JSON.stringify(r) }),
  updateReminder: (id: string, patch: Record<string, unknown>) =>
    jsonFetch(`/api/reminders/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
  deleteReminder: (id: string) => jsonFetch(`/api/reminders/${id}`, { method: "DELETE", keepalive: true }),

  // 文件
  listFiles: () => readJson<{ files: Omit<FileItem, "content">[] }>("/api/files"),
  getFile: (id: string) => jsonFetch<FileItem>(`/api/files/${encodeURIComponent(id)}`, { cache: "no-store" }),
  addFile: (f: { kind: string; name: string; content: string; via?: string }) =>
    jsonFetch("/api/files", { method: "POST", body: JSON.stringify(f) }),
  deleteFile: (id: string) => jsonFetch(`/api/files/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }),
  updateFile: (id: string, patch: { name?: string; content?: string }) => jsonFetch(`/api/files/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(patch) }),

  // 服务器只读状态
  serverOverview: (signal: AbortSignal) => jsonFetch<ServerOverview>("/api/server/overview", { signal, cache: "no-store" }),
  serverServices: (signal: AbortSignal) => jsonFetch<ServerServices>("/api/server/services", { signal, cache: "no-store" }),
  serverLogs: (id: string, errors: boolean, signal: AbortSignal) => jsonFetch<ServerLogs>(
    `/api/server/services/${encodeURIComponent(id)}/logs${errors ? "?errors=1" : ""}`, { signal, cache: "no-store" }),
  serverCodex: (signal: AbortSignal) => jsonFetch<ServerCodex>("/api/server/codex", { signal, cache: "no-store" }),

  quotaAiStudio: (signal: AbortSignal) =>
    jsonFetch<AiStudioQuota>("/api/quota/aistudio", { signal, cache: "no-store" }),
  quotaAiStudioModel: (model: string, signal: AbortSignal) =>
    jsonFetch<AiStudioModel>(`/api/quota/aistudio/model?name=${encodeURIComponent(model)}`, { signal, cache: "no-store" }),
  quotaCodex: (signal: AbortSignal, fresh: boolean) =>
    jsonFetch<CodexQuota>(`/api/quota/codex${fresh ? "?fresh=1" : ""}`, { signal, cache: "no-store" }),

  // tokens 日志 / Codex 额度
  getUsage: (days = 7) => readJson<{ rows: UsageRow[] }>(`/api/usage?days=${days}`),
  codexLimits: (fresh = false) => jsonFetch<CodexLimits>(`/api/codex/limits${fresh ? "?fresh=1" : ""}`, { cache: "no-store" }),

  getPromptPresets: () => readJson<PromptPresetState>("/api/prompt-presets"),
  savePromptPresets: (state: PromptPresetState) =>
    jsonFetch<PromptPresetState>("/api/prompt-presets", { method: "PUT", body: JSON.stringify(state) }),
  importPromptPreset: (revision: number, text: string) =>
    jsonFetch<PromptPresetState>("/api/prompt-presets/import", { method: "POST", body: JSON.stringify({ revision, text }) }),
  exportPromptPreset: (id: string) =>
    jsonFetch<object>(`/api/prompt-presets/${encodeURIComponent(id)}/export`, { cache: "no-store" }),
  previewPromptPreset: (body: { model?: string; modelConnection?: string; messages: object[]; expressions?: ExpressionContext }) =>
    jsonFetch<PresetPreview>("/api/prompt-presets/preview", {
      method: "POST", body: JSON.stringify({ ...body, streamFormat: "ndjson" }),
    }),

  // 世界书（导入 / 删除走 addFile / deleteFile，kind = worldbook）
  getWorldbooks: () => readJson<{ books: Worldbook[]; active: string[]; tokenLimit?: number; defaultTokenLimit?: number; injection?: WorldbookInjection[] }>("/api/worldbooks"),
  setActiveWorldbooks: (ids: string[]) => jsonFetch<{ ok: true; active: string[] }>("/api/worldbooks/active", { method: "PUT", body: JSON.stringify({ ids }) }),

  // 模型预设
  saveModelPresets: (modelPresets: ModelPreset[]) => jsonFetch<EchoSettings>("/api/settings", { method: "PUT", body: JSON.stringify({ modelPresets }) }),
  saveTemperature: (temperature: number | null) => jsonFetch<EchoSettings>("/api/settings", { method: "PUT", body: JSON.stringify({ temperature }) }),
  useModelPreset: (id: string) => jsonFetch<EchoSettings>("/api/settings", { method: "PUT", body: JSON.stringify({ useModelPreset: id }) }),
  testModelPreset: (id: string) => jsonFetch<SpeedResult>(`/api/model-presets/${encodeURIComponent(id)}/test`, { method: "POST", body: "{}" }),
};

export type AlbumWho = "mine" | "echo";
export type AlbumChatRange = { windowId?: string; firstId: string; lastId: string; count: number; summary?: string };
export type AlbumItem = {
  id: string; who: AlbumWho; title?: string; at: number; size: number; source: string;
  caption?: string; note?: string; favorite?: boolean; chat?: AlbumChatRange; savedBy?: AlbumWho;
};
export type AlbumList = { items: AlbumItem[]; total?: number; limit?: number };
export type AlbumUpload = { who: AlbumWho; dataUrl: string; title?: string; source?: string; chat?: AlbumChatRange; caption?: string; savedBy?: AlbumWho };
export type AlbumDecision = "shared" | "denied";
export type AlbumSettings = { enabled: boolean; reminisce: boolean };

export const albumList = (who: AlbumWho | "all" = "all") => readJson<AlbumList>(`/api/album/list?who=${who}`);
export const albumSave = (v: AlbumUpload) => jsonFetch<AlbumItem>("/api/album/save", { method: "POST", body: JSON.stringify(v) });
export const albumSaveBatch = (items: AlbumUpload[]) => jsonFetch<{ items: AlbumItem[] }>("/api/album/batch", { method: "POST", body: JSON.stringify({ items }) });
export const albumDelete = (id: string, original = false) => jsonFetch(`/api/album/${encodeURIComponent(id)}${original ? "?original=1" : ""}`, { method: "DELETE" });
export const albumUpdate = (id: string, change: { note?: string; favorite?: boolean }) =>
  jsonFetch<AlbumItem>(`/api/album/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(change) });
export const albumFileUrl = (id: string) => apiUrl(`/api/album/file/${encodeURIComponent(id)}`);
export const albumThumbUrl = (id: string) => apiUrl(`/api/album/thumb/${encodeURIComponent(id)}`);
export const albumSettings = () => jsonFetch<AlbumSettings>("/api/album/chat-settings");
export const albumSetSettings = (change: Partial<AlbumSettings>) => jsonFetch<AlbumSettings>("/api/album/chat-settings", { method: "PUT", body: JSON.stringify(change) });
export const albumDecision = (id: string) => jsonFetch<{ status: AlbumDecision | null }>(`/api/album/decision/${encodeURIComponent(id)}`);
export const albumShare = (v: { windowId: string; ids?: string[]; requestId?: string; denied?: boolean }) =>
  jsonFetch<{ status: AlbumDecision }>("/api/album/share", { method: "POST", body: JSON.stringify(v) });
