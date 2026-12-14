import type { StickerRef } from "./sticker-contract";
import type { ChatStep } from "./chat-steps";
// 浏览器状态与传输层共同使用的领域数据。只在边界处读写持久化。
export type Role = "user" | "echo";
export type Card =
  | import("./cloud-music").PlayerCommand
  | ({ type: "song" } & import("./cloud-music").Song)
  | { type: "images"; items: { title: string; from: string; to: string }[] }
  | { type: "music"; tracks: { title: string; artist: string; dur: string }[] }
  | { type: "file"; fileId: string; name: string; kind: FileKind; preview: string; content?: string }
  | { type: "diff"; file: string; lines: { t: "+" | "-" | " "; s: string }[] }
  | { type: "translate"; source: string; target: string };

export type ChatFile = { name: string; chars: number; text: string; bytes?: number };
export type ProactiveThinking = { tags: string[]; summary: string };
export type MessageQuote = { id: string; part?: number; who: "me" | "ai"; text: string };
export type MessageReaction = { emoji: string; at: number };

export type Msg = {
  voiceTone?: string[];
  offline?: {kind:"invite"|"seal"|"memory";id?:string;room:string};
  id: string;
  room?: "music";
  proactive?: boolean;
  proactiveThinking?: ProactiveThinking;
  role: Role;
  text: string;
  quote?: MessageQuote;
  reaction?: MessageReaction;
  kind?: "pat";
  patSelf?: boolean;
  patQuiet?: boolean;
  patSuffix?: string;
  interactionOnly?: boolean;
  status?: ReplyStatus;
  errorMessage?: string;
  /** 出错原因分类和可以做的事（重试 / 去设置 / 重新登录） */
  errorKind?: ReplyErrorKind;
  actions?: ReplyAction[];
  /** 这次生成的请求 ID：只有同一个 ID 的进度能改这条消息 */
  genId?: string;
  /** 生成这条时用的模型 / 连接 */
  model?: string;
  via?: string;
  reasoning?: string;
  steps?: ChatStep[];
  innerVoice?: string;
  innerVoiceRequested?: boolean;
  /** 后端的小提示（比如思考参数被接口拒绝后已去掉重试） */
  note?: string;
  at: number;
  card?: Card;
  album?: { request?: { reason: string; target?: string }; picture?: { id: string; caption?: string } };
  /** 用户发的图片（base64 dataURL）：只随这一次请求走，绝不写入 localStorage */
  images?: string[];
  sticker?: boolean;
  stickerLabel?: StickerRef;
  letterIds?: string[];
  imageCount?: number;
  expression?: string;
  /** 原文件在本机 IndexedDB，聊天历史仅保存附件信息。 */
  files?: ChatFile[];
  think?: { text: string; tags: { kind: "memory" | "tool" | "hand"; label: string }[] };
  /** 语音条：逐段记录生成状态，固定分段供播放、翻译和长按操作使用 */
  voiceParts?: string[];
  voices?: Record<number, { dur?: number; pending?: boolean }>;
  /** 通话记录：聊天里显示「通话 3:12」，点开看文字 */
  call?: { dur: number; turns: { role: Role; text: string }[]; dir?: "in" | "out"; missed?: boolean };
  /** 这一轮花了多少 tokens（后端算好随回复一起回来） */
  usage?: Usage;
};

export type FileKind = "worldbook" | "preset" | "miniapp" | "script";
export const fileKindLabel: Record<FileKind, string> = {
  worldbook: "世界书",
  preset: "预设",
  miniapp: "小应用",
  script: "脚本",
};

export type FileItem = { id: string; kind: FileKind; name: string; content: string; at: number; via: string };

export type MemoryTab = "persona" | "text" | "summary";
export type MemoryItem = {
  id: string;
  tab: MemoryTab;
  title: string;
  text: string;
  pinned: boolean;
  updatedAt: number;
  createdAt?: number;
} & MemoryExtra;

export type Reminder = {
  id: string;
  text: string;
  time: number;
  done: boolean;
  pinned: boolean;
};

export type Hand = "codex" | "claude";
export type ApiPreset = { id: string; name: string; url: string; hasKey: boolean; keyMask: string; model?: string; thinking?: ThinkingSettings; keychainId?: string };
export type Settings = {
  avatarMe: string;
  avatarEcho: string;
  apiKey: string;
  apiMode: "official" | "custom" | "codex";
  provider: string;
  presets: ApiPreset[];
  activePresetId: string;
  officialKeyMasks: Record<string, string>;
  proxyUrl: string;
  anthropicWorkspaceId: string;
  codexEnabled: boolean;
  claudeEnabled: boolean;
  defaultHand: Hand;
  model: string;
  models: string[];
  quietThink: boolean;
  officialThinking?: Record<string, ThinkingSettings>;
  codexThinking?: ThinkingSettings;
  showThinkingSummary: boolean;
  messageBanner: boolean;
  messageSound: boolean;
  messageSoundType: "soft" | "bell" | "tap";
  showStatusBar: boolean;
  splitBubbles: boolean;
  patMySuffix?: string;
  patEchoSuffix?: string;
  patEchoEnabled?: boolean;
  hapticFeedback?: boolean;
  /** 展开思考框时自动把英文思考翻成中文（免费接口，失败就显示原文） */
  thinkTranslate: boolean;
  translateShow: "below" | "tap" | "off";
  mute: boolean;
  /** 让 echo 偶尔主动发语音（暗号 [[echo:voice]]） */
  proactiveVoice: boolean;
  tools: Record<string, boolean>;
  /** 角色名：界面显示当前设置里的名字，没填就显示「祂」 */
  charName: string;
  /** 模型预设（连接 + 模型 + 备注 + 测速结果），存在后端 */
  modelPresets: ModelPreset[];
  activeModelPresetId: string;
  /** 全局温度：null = 跟随模型默认；0~2 = 所有模型都用这个（存在后端） */
  temperature: number | null;
};

export type ThinkMode = "off" | "native" | "cot" | "innerVoice";
export type ThinkFormat = "auto" | "openai" | "anthropic" | "gemini" | "deepseek";
export type ThinkEffort = "minimal" | "low" | "medium" | "high";
export type ThinkingSettings = {
  nativeStyle?: string; mode: ThinkMode; format: ThinkFormat; effort: ThinkEffort; budget: number; extra: string; cotPrompt: string;
  innerVoicePrompt?: string; innerVoiceAddress?: string; innerVoiceNative?: boolean; requestThinking?: boolean;
};

export type ReplyStatus = "streaming" | "done" | "error" | "stopped";
export type ReplyErrorKind = "login" | "quota" | "network" | "param" | "timeout" | "busy" | "other";
export type ReplyAction = "retry" | "settings" | "relogin" | "continue";

export type UsageParts = { system: number; memory: number; worldbook: number; history: number; output: number };
export type WorldbookInjection = {
  id: string;
  title: string;
  status: "all" | "partial" | "over_limit" | "no_match";
  injectedTokens: number;
  totalTokens: number;
};
export type Usage = { in: number; out: number; cached?: number; real: boolean; parts: UsageParts; model?: string; via?: string; firstMs?: number; ms?: number; worldbooks?: WorldbookInjection[]; estimateReason?: "input_underreported" };

export type ModelPreset = {
  id: string; name: string; note: string; mode: "official" | "custom" | "codex"; provider?: string; presetId?: string; model: string;
  speed?: { firstMs: number; totalMs: number; cps: number; at: number };
};

export type MemoryKind = "scene" | "event" | "preference" | "persona";
export type MemoryStatus = "active" | "archived";
export type PreferenceInfo = { subject: "user" | "ai" | "both"; polarity: "like" | "dislike"; keywords: string[]; reason: string };
export type MemorySource = { type: "chat" | "manual" | "import"; messageIds: string[] };
/** 记忆条目上可选的扩展字段（旧后端不认识也不会坏，只是不保存） */
export type MemoryExtra = {
  version?: number; shared?: boolean; readonly?: boolean; summaryEditable?: boolean; origin?: string;
  kind?: MemoryKind;
  cues?: string[];          // 召回线索，1–8 条，每条 ≤80 字（Serein write_scene 的 cues）
  domain?: string;          // 主域 / 分类
  status?: MemoryStatus;    // 归档后不进提示词、不参加召回
  favorite?: boolean;
  importance?: number;      // 1–5
  date?: string;            // YYYY-MM-DD，记忆发生的日子
  preference?: PreferenceInfo;
  source?: MemorySource;
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
