"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { STATE_STORAGE_KEY, THEME_COLORS } from "./browser-preferences";
import { seedFiles, seedMemory, seedMessages, seedReminders } from "./mock";
import { fileCardFromActions, parseEchoActions } from "./echo-actions";
import { api, ECHO_AUTH_ENABLED } from "./api";
import { uid, type Card, type FileItem, type MemoryItem, type Msg, type Reminder, type Settings } from "./model";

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

type Ctx = State & {
  ready: boolean;
  set: <K extends keyof State>(key: K, value: State[K] | ((prev: State[K]) => State[K])) => void;
  toast: (text: string) => void;
  resetAll: () => void;
};

const StoreCtx = createContext<Ctx | null>(null);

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
        const saved = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) || "{}") as Partial<State>;
        if (saved.theme === "dark" || saved.theme === "light") setState((p) => ({ ...p, theme: saved.theme as State["theme"] }));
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
        if ((!m.images?.length && !m.files?.length)) return m;
        return { ...m, images: undefined, files: m.files?.map((f) => ({ name: f.name, chars: f.chars, text: "" })) };
      };
      const persist = ECHO_AUTH_ENABLED
        ? { theme: state.theme }
        : { ...state, messages: state.messages.map(strip) };
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(persist));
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
