// 模型预设：把后端回来的设置合进前端 store（换预设 = 换连接 + 换模型）
import type { EchoSettings, ModelPreset } from "./api";
import type { Settings } from "./store";

export function mergeCfg(s: Settings, cfg: EchoSettings): Settings {
  return {
    ...s,
    apiMode: cfg.apiMode ?? s.apiMode,
    provider: cfg.provider ?? s.provider,
    presets: cfg.presets ?? s.presets,
    activePresetId: cfg.activePresetId ?? s.activePresetId,
    model: cfg.model ?? s.model,
    models: cfg.models ?? s.models,
    modelPresets: Array.isArray(cfg.modelPresets) ? cfg.modelPresets : s.modelPresets,
    activeModelPresetId: typeof cfg.activeModelPresetId === "string" ? cfg.activeModelPresetId : s.activeModelPresetId,
    charName: typeof cfg.charName === "string" ? cfg.charName : s.charName,
  };
}

export const OFFICIAL_LABEL: Record<string, string> = { openai: "OpenAI", anthropic: "Claude", deepseek: "DeepSeek" };

/** 预设用的是哪个连接，给人看的名字 */
export function sourceLabel(p: ModelPreset, s: Pick<Settings, "presets">) {
  if (p.mode === "codex") return "Codex（ChatGPT 订阅）";
  if (p.mode === "custom") return `自定义 · ${s.presets.find((x) => x.id === p.presetId)?.name || "已删除的连接"}`;
  return `官方 · ${OFFICIAL_LABEL[p.provider || "openai"] || p.provider}`;
}

export const speedText = (p: ModelPreset) => (p.speed?.firstMs ? (p.speed.firstMs >= 1000 ? `${(p.speed.firstMs / 1000).toFixed(1)} s` : `${p.speed.firstMs} ms`) : "");
