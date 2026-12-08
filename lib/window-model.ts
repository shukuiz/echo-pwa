import { useEffect, useSyncExternalStore } from "react";
import type { ModelPreset, Msg, Settings } from "./model";

export type WindowModel = { connection: string; model: string };
const STORAGE = "echo-window-models-v1";
const EMPTY: Record<string, WindowModel> = {};
let choices = EMPTY;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function emit() { listeners.forEach((listener) => listener()); }
function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE) || "{}");
    choices = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : EMPTY;
    emit();
  } catch {}
}
export function useWindowModel(windowId?: string) {
  useEffect(() => {
    load();
    const onStorage = (event: StorageEvent) => { if (event.key === STORAGE) load(); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const state = useSyncExternalStore(subscribe, () => choices, () => EMPTY);
  return state[windowId || "local"];
}
export function setWindowModel(windowId?: string, model?: WindowModel) {
  const id = windowId || "local";
  load();
  const next = { ...choices };
  if (model) next[id] = model;
  else delete next[id];
  choices = next;
  try { localStorage.setItem(STORAGE, JSON.stringify(next)); } catch {}
  emit();
}
export function currentConnection(settings: Pick<Settings, "apiMode" | "activePresetId" | "provider">) {
  if (settings.apiMode === "codex") return "codex";
  return settings.apiMode === "custom" ? "custom:" + settings.activePresetId : "official:" + settings.provider;
}
export function windowThinking(settings: Settings, connection = currentConnection(settings)) {
  if (connection === "codex") return settings.codexThinking;
  const [kind, id] = connection.split(":");
  return kind === "custom" ? settings.presets.find(preset => preset.id === id)?.thinking : settings.officialThinking?.[id];
}
export function showsThinkingSummary(setting: boolean, mode: ReturnType<typeof windowThinking> | undefined, message: Pick<Msg, "innerVoiceRequested" | "innerVoice">) {
  return setting && (mode ? mode.mode !== "innerVoice" : !message.innerVoiceRequested && !message.innerVoice?.trim());
}
export function availableWindowModel(selection: WindowModel | undefined, settings: Settings) {
  if (!selection?.connection || typeof selection.model !== "string") return undefined;
  if (selection.connection.startsWith("custom:") && !settings.presets.some((p) => "custom:" + p.id === selection.connection)) return undefined;
  return selection;
}

export function connectionForPreset(preset: ModelPreset) {
  if (preset.mode === "codex") return "codex";
  return preset.mode === "custom" ? "custom:" + preset.presetId : "official:" + (preset.provider || "openai");
}

/** 悬浮球里换的模型同时设成「当前连接」：设置页、主动消息、记忆相关的后台调用都跟着走 */
export function globalModelPatch({ connection, model }: WindowModel): Record<string, unknown> {
  if (connection === "codex") return { apiMode: "codex", codex: { model } };
  const [kind, id] = connection.split(":");
  if (kind === "custom") return { apiMode: "custom", activePresetId: id, ...(model ? { model } : {}) };
  return { apiMode: "official", provider: id, ...(model ? { model } : {}) };
}
