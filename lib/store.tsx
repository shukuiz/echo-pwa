"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { STATE_STORAGE_KEY, THEME_COLORS } from "./browser-preferences";
import { hydrateSettings } from "./settings-sync";
import { seedFiles, seedMemory, seedMessages, seedReminders } from "./mock";
import { hydrateHistoryMessage } from "./chat-history";
import { api, ECHO_AUTH_ENABLED } from "./api";
import type { FileItem, MemoryItem, Msg, Reminder, Settings } from "./model";

type State = {
  theme: "light" | "dark";
  messages: Msg[];
  chatWindowId?: string;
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
    showThinkingSummary: true,
    messageBanner: true,
    messageSound: true,
    messageSoundType: "soft",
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
    temperature: null,
  },
};

type Ctx = State & {
  ready: boolean;
  historyReady: boolean;
  refreshChatHistory: (signal?: AbortSignal) => Promise<string | undefined>;
  startChatWindow: (id: string) => void;
  set: <K extends keyof State>(key: K, value: State[K] | ((prev: State[K]) => State[K])) => void;
  toast: (text: string) => void;
  resetAll: () => void;
};

const StoreCtx = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(defaultState);
  const [ready, setReady] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const messageVersion = useRef(0);
  const historyRequest = useRef(0);
  const appliedHistoryRequest = useRef(0);
  const settingsVersion = useRef(0);

  // 读取本地存储
  useEffect(() => {
    if (ECHO_AUTH_ENABLED) {
      // 登录模式下保留主题和头像供首屏使用，聊天及记忆由后端同步
      try {
        const saved = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) || "{}") as Partial<State>;
        const { avatarMe, avatarEcho } = saved.settings || {};
        setState((p) => ({
          ...p, theme: saved.theme === "dark" || saved.theme === "light" ? saved.theme : p.theme,
          settings: {
            ...p.settings,
            ...(typeof saved.settings?.showThinkingSummary === "boolean" ? { showThinkingSummary: saved.settings.showThinkingSummary } : {}),
            ...(typeof saved.settings?.messageBanner === "boolean" ? { messageBanner: saved.settings.messageBanner } : {}),
            ...(typeof saved.settings?.messageSound === "boolean" ? { messageSound: saved.settings.messageSound } : {}),
            ...(saved.settings?.messageSoundType === "soft" || saved.settings?.messageSoundType === "bell" || saved.settings?.messageSoundType === "tap" ? { messageSoundType: saved.settings.messageSoundType } : {}),
            ...(typeof avatarMe === "string" ? { avatarMe } : {}),
            ...(typeof avatarEcho === "string" ? { avatarEcho } : {}),
          },
        }));
      } catch {}
      setReady(true);
      return;
    }
    try {
      const raw = localStorage.getItem(STATE_STORAGE_KEY);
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
        if (!m.images?.length && !m.files?.length && !m.expression) return m;
        return { ...m, images: undefined, expression: undefined, files: m.files?.map((f) => ({ ...f, text: "" })) };
      };
      const persist = ECHO_AUTH_ENABLED
        ? { theme: state.theme, settings: { avatarMe: state.settings.avatarMe, avatarEcho: state.settings.avatarEcho,
          showThinkingSummary: state.settings.showThinkingSummary, messageBanner: state.settings.messageBanner,
          messageSound: state.settings.messageSound, messageSoundType: state.settings.messageSoundType } }
        : { ...state, messages: state.messages.map(strip) };
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(persist));
    } catch {}
  }, [state, ready]);

  const refreshChatHistory = useCallback(async (signal?: AbortSignal) => {
    const version = messageVersion.current;
    const request = ++historyRequest.current;
    const history = await api.getHistory(signal);
    if (signal?.aborted || request < appliedHistoryRequest.current) return;
    appliedHistoryRequest.current = request;
    const messages = (history.messages || []).map(hydrateHistoryMessage);
    setState((prev) => {
      if (messageVersion.current !== version) return prev;
      // 在同一窗口重新读取时保留这台设备的临时附件和语音。
      const local = (!prev.chatWindowId || prev.chatWindowId === history.windowId)
        ? new Map(prev.messages.map((message) => [message.id, message])) : null;
      const serverIds = new Set(messages.map(message => message.id));
      const inProgress = prev.chatWindowId === history.windowId
        ? prev.messages.filter(message => message.status === "streaming" && !serverIds.has(message.id)) : [];
      return {
        ...prev, chatWindowId: history.windowId,
        messages: messages.map((message) => {
          const saved = local?.get(message.id);
          return saved ? { ...message, images: saved.images, files: saved.files ?? message.files, voice: saved.voice } : message;
        }).concat(inProgress),
      };
    });
    return history.windowId;
  }, []);

  // 启动时从后端拉取最新数据，单个请求失败时保留对应的本地缓存。
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void refreshChatHistory(controller.signal).catch(() => {}).finally(() => {
      if (!controller.signal.aborted) setHistoryReady(true);
    });
    api.getMemory().then((mem) => {
      if (!controller.signal.aborted) setState((prev) => ({ ...prev, memory: mem.memory || [], reminders: mem.reminders || [] }));
    }).catch(() => {});
    return () => controller.abort();
  }, [ready, refreshChatHistory]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const initialSettingsVersion = settingsVersion.current;
    api.getSettings().then((cfg) => {
      if (cancelled) return;
      setState((prev) => settingsVersion.current !== initialSettingsVersion ? prev : {
        ...prev,
        settings: hydrateSettings(prev.settings, cfg),
      });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [ready]);

  // 主题
  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.theme === "dark");
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute("content", THEME_COLORS[state.theme === "dark" ? "dark" : "light"]);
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

  const startChatWindow = useCallback((id: string) => {
    messageVersion.current++;
    setState((prev) => ({ ...prev, chatWindowId: id, messages: [] }));
  }, []);

  return (
    <StoreCtx.Provider value={{ ...state, ready, historyReady, set, toast, resetAll, refreshChatHistory, startChatWindow }}>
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
