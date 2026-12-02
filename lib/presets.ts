// 模型预设：模型来源与测速的界面文案。
import type { ModelPreset, Settings } from "./model";

export const OFFICIAL_LABEL: Record<string, string> = { openai: "OpenAI", anthropic: "Claude", deepseek: "DeepSeek" };

/** 预设用的是哪个连接，给人看的名字 */
export function sourceLabel(p: ModelPreset, s: Pick<Settings, "presets">) {
  if (p.mode === "codex") return "Codex（ChatGPT 订阅）";
  if (p.mode === "custom") return `自定义 · ${s.presets.find((x) => x.id === p.presetId)?.name || "已删除的连接"}`;
  return `官方 · ${OFFICIAL_LABEL[p.provider || "openai"] || p.provider}`;
}

export const speedText = (p: ModelPreset) => (p.speed?.firstMs ? (p.speed.firstMs >= 1000 ? `${(p.speed.firstMs / 1000).toFixed(1)} s` : `${p.speed.firstMs} ms`) : "");
