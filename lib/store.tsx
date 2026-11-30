"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { seedFiles, seedMemory, seedMessages, seedReminders } from "./mock";
import { fileCardFromActions, parseEchoActions } from "./echo-actions";
import { api, ECHO_AUTH_ENABLED, type MemoryExtra, type ModelPreset, type ReplyAction, type ReplyErrorKind, type ThinkingSettings, type Usage } from "./api";

export type Role = "user" | "echo";
export type Card =
  | { type: "images"; items: { title: string; from: string; to: string }[] }
  | { type: "music"; tracks: { title: string; artist: string; dur: string }[] }
  | { type: "file"; fileId: string; name: string; kind: FileKind; preview: string; content?: string }
  | { type: "diff"; file: string; lines: { t: "+" | "-" | " "; s: string }[] }
  | { type: "translate"; source: string; target: string };

export type Msg = {
  id: string;
  role: Role;
  text: string;
  status?: "streaming" | "done" | "error" | "stopped";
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
  /** 后端的小提示（比如思考参数被接口拒绝后已去掉重试） */
  note?: string;
  at: number;
  card?: Card;
  /** 用户发的图片（base64 dataURL）：只随这一次请求走，绝不写入 localStorage */
  images?: string[];
  /** 用户发的文件：只留名字、字数和抽出来的文字，同样不落盘 */
  files?: { name: string; chars: number; text: string }[];
  think?: { text: string; tags: { kind: "memory" | "tool" | "hand"; label: string }[] };
  /** 语音条：这条回复带一条可反复播放的语音；音频在内存缓存（不落盘），刷新后需重新生成 */
  voice?: { dur: number; pending?: boolean; part?: number };
  /** 通话记录：聊天里显示「通话 3:12」，点开看文字 */
  call?: { dur: number; turns: { role: "user" | "echo"; text: string }[]; dir?: "in" | "out"; missed?: boolean };
  /** 这一轮花了多少 tokens（后端算好随回复一起回来） */
  usage?: Usage;
};

export type FileKind = "worldbook" | "preset" | "miniapp" | "script";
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
export type ApiPreset = { id: string; name: string; url: string; hasKey: boolean; keyMask: string; model?: string; thinking?: ThinkingSettings };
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
  showStatusBar: boolean;
  splitBubbles: boolean;
  /** 展开思考框时自动把英文思考翻成中文（免费接口，失败就显示原文） */
  thinkTranslate: boolean;
  translateShow: "below" | "tap" | "off";
  mute: boolean;
  /** 让 echo 偶尔主动发语音（暗号 [[echo:voice]]） */
  proactiveVoice: boolean;
  tools: Record<string, boolean>;
  /** 角色名：界面上所有写「echo」的地方都换成它，没填就显示「TA」 */
  charName: string;
  /** 模型预设（连接 + 模型 + 备注 + 测速结果），存在后端 */
  modelPresets: ModelPreset[];
  activeModelPresetId: string;
};

type State = {
  theme: "light" | "dark";
  messages: Msg[];
  memory: MemoryItem[];
  reminders: Reminder[];
  settings: Settings;
  files: FileItem[];
};

const defaultState: State = {
  theme: "light",
  messages: seedMessages,
  memory: seedMemory,
  reminders: seedReminders,
  files: seedFiles,
  settings: {
    avatarMe: "",
    avatarEcho: "",
    apiKey: "",
    apiMode: "official",
    provider: "openai",
    presets: [],
    activePresetId: "",
    officialKeyMasks: {},
    proxyUrl: "https://api.openai.com/v1",
    anthropicWorkspaceId: "",
    codexEnabled: true,
    claudeEnabled: true,
    defaultHand: "claude",
    model: "claude-sonnet-4-5",
    models: ["claude-sonnet-4-5", "gpt-4o", "deepseek-chat"],
    quietThink: true,
    showStatusBar: true,
    splitBubbles: true,
    thinkTranslate: true,
    translateShow: "below",
    mute: false,
    proactiveVoice: true,
    tools: { translate: true, media: true, worldbook: true, miniapp: true, script: true },
    charName: "",
    modelPresets: [],
    activeModelPresetId: "",
  },
};

const KEY = "echo-pwa-state-v3";

type Ctx = State & {
  ready: boolean;
  set: <K extends keyof State>(key: K, value: State[K] | ((prev: State[K]) => State[K])) => void;
  toast: (text: string) => void;
  resetAll: () => void;
};

const StoreCtx = createContext<Ctx | null>(null);

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(defaultState);
  const [ready, setReady] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const messageVersion = useRef(0);
  const settingsVersion = useRef(0);

  // 读取本地存储
  useEffect(() => {
    if (ECHO_AUTH_ENABLED) {
      // 登录模式下聊天/记忆以后端为准，本地只记浅色 / 深色（以前连它也不存，刷新就回到浅色）
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<State>;
        if (saved.theme === "dark" || saved.theme === "light") setState((p) => ({ ...p, theme: saved.theme as State["theme"] }));
      } catch {}
      setReady(true);
      return;
    }
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<State>;
        // 正在生成中的消息刷新后标记为已停止
        const messages = (saved.messages ?? defaultState.messages).map((m) =>
          m.status === "streaming" ? { ...m, status: "stopped" as const } : m
        );
        setState({ ...defaultState, ...saved, messages, settings: { ...defaultState.settings, ...saved.settings, tools: { ...defaultState.settings.tools, ...saved.settings?.tools } } });
      }
    } catch {}
    setReady(true);
  }, []);

  // 写入本地存储
  useEffect(() => {
    if (!ready) return;
    try {
      // 图片和文件正文不持久化：写盘前剥掉，避免几 MB base64 / 整本书撑爆 localStorage
      const strip = (m: Msg) => {
        if ((!m.images?.length && !m.files?.length)) return m;
        return { ...m, images: undefined, files: m.files?.map((f) => ({ name: f.name, chars: f.chars, text: "" })) };
      };
      const persist = ECHO_AUTH_ENABLED
        ? { theme: state.theme }
        : { ...state, messages: state.messages.map(strip) };
      localStorage.setItem(KEY, JSON.stringify(persist));
    } catch {}
  }, [state, ready]);

  // 启动时从后端拉取最新数据（后端为准），失败则保留本地缓存作为离线兜底
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const initialMessageVersion = messageVersion.current;
    (async () => {
      try {
        const [hist, mem] = await Promise.all([api.getHistory(), api.getMemory()]);
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          messages: messageVersion.current !== initialMessageVersion ? prev.messages : (hist.messages || []).map((m) => {
            const id = m.id ?? uid();
            const rawText = m.text ?? "";
            const parsed = m.role === "echo" ? parseEchoActions(rawText) : undefined;
            // 兼容 getHistory 类型中尚未声明 card 的后端响应。
            const backendCard = (m as typeof m & { card?: Card | null }).card;
            const card = backendCard ?? (parsed && fileCardFromActions(parsed.actions, id));

            return {
              id,
              role: m.role,
              text: parsed?.text ?? rawText,
              ...(card ? { card } : {}),
              reasoning: typeof m.reasoning === "string" ? m.reasoning : undefined,
              note: typeof m.note === "string" ? m.note : undefined,
              genId: typeof m.genId === "string" ? m.genId : undefined,
              model: typeof m.model === "string" ? m.model : undefined,
              via: typeof m.via === "string" ? m.via : undefined,
              errorKind: typeof m.errorKind === "string" ? m.errorKind : undefined,
              errorMessage: typeof m.errorMessage === "string" ? m.errorMessage : undefined,
              status: (m.status === "streaming" ? "stopped" : m.status ?? "done") as Msg["status"],
              usage: m.usage && typeof m.usage === "object" && typeof m.usage.in === "number" ? m.usage : undefined,
              call: m.call && typeof m.call === "object" && Array.isArray(m.call.turns) ? { dur: Number(m.call.dur) || 0, turns: m.call.turns, dir: m.call.dir === "in" ? "in" : "out", missed: !!m.call.missed } : undefined,
              at: m.at ?? Date.now(),
            };
          }),
          memory: mem.memory || [],
          reminders: mem.reminders || [],
        }));
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const initialSettingsVersion = settingsVersion.current;
    api.getSettings().then((cfg) => {
      if (cancelled) return;
      setState((prev) => settingsVersion.current !== initialSettingsVersion ? prev : {
        ...prev,
        settings: {
          ...prev.settings,
          apiKey: "", // Key 不落前端
          apiMode: cfg.apiMode ?? prev.settings.apiMode,
          provider: cfg.provider ?? prev.settings.provider,
          presets: cfg.presets ?? prev.settings.presets,
          activePresetId: cfg.activePresetId ?? prev.settings.activePresetId,
          officialKeyMasks: cfg.officialKeyMasks ?? prev.settings.officialKeyMasks,
          proxyUrl: cfg.proxyUrl ?? prev.settings.proxyUrl,
          anthropicWorkspaceId: cfg.anthropicWorkspaceId ?? prev.settings.anthropicWorkspaceId,
          model: cfg.model ?? prev.settings.model,
          models: cfg.models ?? prev.settings.models,
          codexEnabled: cfg.codexEnabled ?? prev.settings.codexEnabled,
          claudeEnabled: cfg.claudeEnabled ?? prev.settings.claudeEnabled,
          defaultHand: cfg.defaultHand ?? prev.settings.defaultHand,
          quietThink: prev.settings.quietThink,
          showStatusBar: cfg.showStatusBar ?? prev.settings.showStatusBar,
          splitBubbles: prev.settings.splitBubbles,
          translateShow: cfg.translateShow === "tap" || cfg.translateShow === "off" ? cfg.translateShow : "below",
          mute: cfg.mute ?? prev.settings.mute,
          tools: cfg.tools ?? prev.settings.tools,
          charName: typeof cfg.charName === "string" ? cfg.charName : prev.settings.charName,
          modelPresets: Array.isArray(cfg.modelPresets) ? cfg.modelPresets : prev.settings.modelPresets,
          activeModelPresetId: typeof cfg.activeModelPresetId === "string" ? cfg.activeModelPresetId : prev.settings.activeModelPresetId,
        },
      });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [ready]);

  // 主题
  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.theme === "dark");
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute("content", state.theme === "dark" ? "#1c1b1e" : "#e2e0df");
  }, [state.theme]);

  const set: Ctx["set"] = useCallback((key, value) => {
    if (key === "messages") messageVersion.current++;
    if (key === "settings") settingsVersion.current++;
    setState((prev) => ({
      ...prev,
      [key]: typeof value === "function" ? (value as (p: unknown) => unknown)(prev[key]) : value,
    }));
  }, []);

  const toast = useCallback((text: string) => {
    setToastText(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToastText(null), 1600);
  }, []);

  const resetAll = useCallback(() => {
    messageVersion.current++;
    settingsVersion.current++;
    setState(defaultState);
  }, []);

  return (
    <StoreCtx.Provider value={{ ...state, ready, set, toast, resetAll }}>
      {children}
      {toastText && (
        <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+64px)] z-[70] flex justify-center">
          <div className="animate-pop rounded-capsule bg-ink/85 px-4 py-2 text-[15px] text-cream shadow-soft">{toastText}</div>
        </div>
      )}
    </StoreCtx.Provider>
  );
}

/** 角色名：设置里填了就用它，没填显示「TA」 */
export function charNameOf(s: Pick<Settings, "charName">) {
  return (s.charName || "").trim() || "TA";
}

/** 在 JSX 文字里显示角色名 */
export function CharName() {
  const { settings } = useStore();
  return <>{charNameOf(settings)}</>;
}

export function useStore() {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error("useStore must be used inside StoreProvider");
  return ctx;
}

export function exportBackup(state: Pick<State, "memory" | "reminders" | "messages" | "files">) {
  const data = { app: "echo", version: 1, exportedAt: new Date().toISOString(), ...state };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const d = new Date();
  a.href = url;
  a.download = `echo-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
