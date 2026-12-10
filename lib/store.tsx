"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CHAT_CACHE_KEY, STATE_STORAGE_KEY, applyBrowserTheme, preferenceSignature } from "./browser-preferences";
import { hydrateSettings } from "./settings-sync";
import { hydrateHistoryMessage, mergeChatHistory } from "./chat-history";
import { migrateVoiceMarks, restoreVoiceBars, savedVoiceKeys } from "./chat-voice";
import { api, ECHO_AUTH_ENABLED } from "./api";
import type { FileItem, MemoryItem, Msg, Reminder, Settings } from "./model";

type State = {
  theme: "light" | "dark";
  messages: Msg[];
  chatWindowId?: string;
  remindSwitch: boolean;
  memory: MemoryItem[];
  reminders: Reminder[];
  settings: Settings;
  files: FileItem[];
};

const defaultState: State = {
  theme: "light",
  messages: [],
  remindSwitch: false,
  memory: [],
  reminders: [],
  files: [],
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
    patMySuffix: "的脑袋",
    patEchoSuffix: "的小脸",
    patEchoEnabled: true,
    hapticFeedback: true,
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
  settingsReady: boolean;
  refreshChatHistory: (signal?: AbortSignal) => Promise<string | undefined>;
  startChatWindow: (id: string) => void;
  dismissWindowReminder: (id: string) => Promise<void>;
  set: <K extends keyof State>(key: K, value: State[K] | ((prev: State[K]) => State[K])) => void;
  toast: (text: string) => void;
  resetAll: () => void;
};

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

const StoreCtx = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(defaultState);
  const [ready, setReady] = useState(false);
  const [settingsReady, setSettingsReady] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const messageVersion = useRef(0);
  const voiceMigration = useRef<Promise<void>>();
  const historyRequest = useRef(0);
  const appliedHistoryRequest = useRef(0);
  const settingsVersion = useRef(0);

  // 读取本地存储
  useBeforePaint(() => {
    if (ECHO_AUTH_ENABLED) {
      try {
        const saved = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) || "{}") as Partial<State>;
        const { avatarMe, avatarEcho } = saved.settings || {};
        try {
          const old = localStorage.getItem(CHAT_CACHE_KEY);
          if (old) voiceMigration.current = migrateVoiceMarks(JSON.parse(old).messages, saved.settings?.splitBubbles !== false)
            .then(() => localStorage.removeItem(CHAT_CACHE_KEY)).catch(() => {});
        } catch {}
        setState((p) => ({
          ...p, theme: saved.theme === "dark" || saved.theme === "light" ? saved.theme : p.theme,
          settings: {
            ...p.settings,
            charName: typeof saved.settings?.charName === "string" ? saved.settings.charName : "",
            ...(typeof saved.settings?.splitBubbles === "boolean" ? { splitBubbles: saved.settings.splitBubbles } : {}),
            ...(typeof saved.settings?.patMySuffix === "string" ? { patMySuffix: saved.settings.patMySuffix } : {}),
            ...(typeof saved.settings?.patEchoSuffix === "string" ? { patEchoSuffix: saved.settings.patEchoSuffix } : {}),
            ...(typeof saved.settings?.patEchoEnabled === "boolean" ? { patEchoEnabled: saved.settings.patEchoEnabled } : {}),
            ...(typeof saved.settings?.hapticFeedback === "boolean" ? { hapticFeedback: saved.settings.hapticFeedback } : {}),
            ...(typeof saved.settings?.quietThink === "boolean" ? { quietThink: saved.settings.quietThink } : {}),
            ...(typeof saved.settings?.showStatusBar === "boolean" ? { showStatusBar: saved.settings.showStatusBar } : {}),
            ...(typeof saved.settings?.thinkTranslate === "boolean" ? { thinkTranslate: saved.settings.thinkTranslate } : {}),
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
        voiceMigration.current = migrateVoiceMarks(saved.messages, saved.settings?.splitBubbles !== false).catch(() => {});
        setState({ ...defaultState, theme: saved.theme === "dark" ? "dark" : "light", settings: { ...defaultState.settings, ...saved.settings, tools: { ...defaultState.settings.tools, ...saved.settings?.tools } } });
      }
    } catch {}
    setReady(true);
  }, []);

  // 写入本地存储
  useEffect(() => {
    if (!ready) return;
    try {
      const persist = ECHO_AUTH_ENABLED
        ? { theme: state.theme, settings: { charName: state.settings.charName, avatarMe: state.settings.avatarMe, avatarEcho: state.settings.avatarEcho,
          splitBubbles: state.settings.splitBubbles,
          patMySuffix: state.settings.patMySuffix, patEchoSuffix: state.settings.patEchoSuffix,
          patEchoEnabled: state.settings.patEchoEnabled, hapticFeedback: state.settings.hapticFeedback,
          quietThink: state.settings.quietThink, showStatusBar: state.settings.showStatusBar, translateShow: state.settings.translateShow,
          thinkTranslate: state.settings.thinkTranslate,
          showThinkingSummary: state.settings.showThinkingSummary, messageBanner: state.settings.messageBanner,
          messageSound: state.settings.messageSound, messageSoundType: state.settings.messageSoundType } }
        : { theme: state.theme, settings: state.settings };
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(persist));
    } catch {}
  }, [state, ready]);

  const refreshChatHistory = useCallback(async (signal?: AbortSignal) => {
    const version = messageVersion.current;
    const request = ++historyRequest.current;
    const history = await api.getHistory(signal);
    if (signal?.aborted || request < appliedHistoryRequest.current) return;
    appliedHistoryRequest.current = request;
    const incoming = (history.messages || []).map(hydrateHistoryMessage);
    const remindSwitch = history.remindSwitch === true;
    setState((prev) => {
      if (messageVersion.current !== version) return prev;
      const messages = mergeChatHistory(prev.messages, incoming, prev.chatWindowId === history.windowId);
      return messages === prev.messages && prev.chatWindowId === history.windowId && prev.remindSwitch === remindSwitch
        ? prev : { ...prev, chatWindowId: history.windowId, messages, remindSwitch };
    });
    // 音频索引只补已确认的消息，读盘不挡聊天首屏。
    void Promise.resolve(voiceMigration.current).then(savedVoiceKeys).then(keys => {
      if (signal?.aborted || !keys.size || request !== appliedHistoryRequest.current) return;
      setState(prev => {
        if (prev.chatWindowId !== history.windowId) return prev;
        const messages = prev.messages.map(row => row.status === "streaming" ? row : restoreVoiceBars(row, keys));
        return messages.every((row, i) => row === prev.messages[i]) ? prev : { ...prev, messages };
      });
    });
    return history.windowId;
  }, []);

  // 启动时从后端读取最新记录。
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
    let request = 0;
    let initial = true;
    const initialSettingsVersion = settingsVersion.current;
    const deadline = window.setTimeout(() => setSettingsReady(true), 3500);
    const refresh = () => {
      const ticket = ++request;
      if (document.hidden) return;
      void api.getSettings().then(cfg => {
        if (ticket !== request) return;
        const hydrate = initial && settingsVersion.current === initialSettingsVersion;
        initial = false;
        setState(prev => {
          const settings = hydrate ? hydrateSettings(prev.settings, cfg)
            : { ...prev.settings, charName: cfg.charName ?? prev.settings.charName };
          return preferenceSignature(settings) === preferenceSignature(prev.settings) ? prev : { ...prev, settings };
        });
      }).catch(() => {}).finally(() => {
        if (ticket !== request) return;
        window.clearTimeout(deadline);
        setSettingsReady(true);
      });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      request++;
      window.clearTimeout(deadline);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [ready]);

  // 主题
  useBeforePaint(() => {
    if (!ready) return;
    applyBrowserTheme(state.theme);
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
    setState((prev) => ({ ...prev, chatWindowId: id, messages: [], remindSwitch: false }));
  }, []);

  const dismissWindowReminder = useCallback(async (id: string) => {
    await api.dismissWindowReminder(id);
    appliedHistoryRequest.current = ++historyRequest.current;
    setState(prev => prev.chatWindowId === id && prev.remindSwitch ? { ...prev, remindSwitch: false } : prev);
  }, []);

  return (
    <StoreCtx.Provider value={{ ...state, ready, settingsReady, historyReady, set, toast, resetAll, refreshChatHistory, startChatWindow, dismissWindowReminder }}>
      <label aria-hidden="true" className="opacity-0 pointer-events-none fixed left-0 top-0 h-px w-px overflow-hidden"
        data-echo-haptic={state.settings.hapticFeedback === false ? "off" : "on"}>
        <input type="checkbox" tabIndex={-1} {...{ switch: "" }} />
      </label>
      {children}
      {toastText && (
        <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+64px)] z-[70] flex justify-center">
          <div className="animate-pop rounded-capsule bg-ink/85 px-4 py-2 text-[15px] text-cream shadow-soft">{toastText}</div>
        </div>
      )}
    </StoreCtx.Provider>
  );
}

/** 角色名：设置里填了就用它，没填显示「祂」 */
export function charNameOf(s: Pick<Settings, "charName">) {
  return (s.charName || "").trim() || "祂";
}

/** 在 JSX 文字里显示角色名 */
export function useCharName() {
  return charNameOf(useStore().settings);
}

export function CharName() {
  return <>{useCharName()}</>;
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
