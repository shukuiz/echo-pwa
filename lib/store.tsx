"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CHAT_CACHE_KEY, STATE_STORAGE_KEY, THEME_COLORS } from "./browser-preferences";
import { hydrateSettings } from "./settings-sync";
import { seedFiles, seedMemory, seedReminders } from "./mock";
import { cachedChatMessages, hydrateHistoryMessage, mergeChatHistory, restoreChatMessages } from "./chat-history";
import { api, ECHO_AUTH_ENABLED, hasVerifiedSession } from "./api";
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
  messages: [],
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

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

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
  useBeforePaint(() => {
    if (ECHO_AUTH_ENABLED) {
      // 先还原同一设备的最后聊天，再去后台同步。
      try {
        const cache = JSON.parse(localStorage.getItem(CHAT_CACHE_KEY) || "{}");
        if (typeof cache.windowId === "string") {
          setState(prev => ({ ...prev, chatWindowId: cache.windowId, messages: restoreChatMessages(cache.messages) }));
        }
      } catch {}
      try {
        const saved = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) || "{}") as Partial<State>;
        const { avatarMe, avatarEcho } = saved.settings || {};
        setState((p) => ({
          ...p, theme: saved.theme === "dark" || saved.theme === "light" ? saved.theme : p.theme,
          settings: {
            ...p.settings,
            ...(typeof saved.settings?.charName === "string" ? { charName: saved.settings.charName } : {}),
            ...(typeof saved.settings?.splitBubbles === "boolean" ? { splitBubbles: saved.settings.splitBubbles } : {}),
            ...(typeof saved.settings?.quietThink === "boolean" ? { quietThink: saved.settings.quietThink } : {}),
            ...(typeof saved.settings?.showStatusBar === "boolean" ? { showStatusBar: saved.settings.showStatusBar } : {}),
            ...(["below", "tap", "off"].includes(saved.settings?.translateShow ?? "") ? { translateShow: saved.settings!.translateShow } : {}),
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
        const messages = restoreChatMessages(saved.messages);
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
          charName: state.settings.charName, splitBubbles: state.settings.splitBubbles,
          quietThink: state.settings.quietThink, showStatusBar: state.settings.showStatusBar, translateShow: state.settings.translateShow,
          showThinkingSummary: state.settings.showThinkingSummary, messageBanner: state.settings.messageBanner,
          messageSound: state.settings.messageSound, messageSoundType: state.settings.messageSoundType } }
        : { ...state, messages: state.messages.map(strip) };
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(persist));
    } catch {}
  }, [state, ready]);

  useEffect(() => {
    if (!ready || !ECHO_AUTH_ENABLED || !state.chatWindowId) return;
    const save = () => {
      if (!hasVerifiedSession()) return;
      try {
        localStorage.setItem(CHAT_CACHE_KEY, JSON.stringify({
          windowId: state.chatWindowId, messages: cachedChatMessages(state.messages),
        }));
      } catch {}
    };
    const timer = window.setTimeout(save, 200);
    window.addEventListener("pagehide", save);
    const onVisibility = () => { if (document.hidden) save(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ready, state.chatWindowId, state.messages]);

  const refreshChatHistory = useCallback(async (signal?: AbortSignal) => {
    const version = messageVersion.current;
    const request = ++historyRequest.current;
    const history = await api.getHistory(signal);
    if (signal?.aborted || request < appliedHistoryRequest.current) return;
    appliedHistoryRequest.current = request;
    const incoming = (history.messages || []).map(hydrateHistoryMessage);
    setState((prev) => {
      if (messageVersion.current !== version) return prev;
      const messages = mergeChatHistory(prev.messages, incoming, prev.chatWindowId === history.windowId);
      return messages === prev.messages && prev.chatWindowId === history.windowId
        ? prev : { ...prev, chatWindowId: history.windowId, messages };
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
  useBeforePaint(() => {
    if (!ready) return;
    document.documentElement.classList.toggle("dark", state.theme === "dark");
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute("content", THEME_COLORS[state.theme === "dark" ? "dark" : "light"]);
  }, [ready, state.theme]);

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
    try { localStorage.removeItem(CHAT_CACHE_KEY); } catch {}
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
