import type { EchoSettings } from "@/lib/api";

export const CODEX_NAME = "Codex（ChatGPT 订阅）";

export const OFFICIAL = {
  openai: { name: "OpenAI", url: "https://api.openai.com/v1", suggestedModel: "gpt-4o-mini" },
  anthropic: { name: "Claude", url: "https://api.anthropic.com/v1", suggestedModel: "claude-sonnet-4-5" },
  deepseek: { name: "DeepSeek", url: "https://api.deepseek.com/v1", suggestedModel: "deepseek-chat" },
};
type Provider = keyof typeof OFFICIAL;

export type Connection =
  | { kind: "official"; provider: Provider; name: string; url: string; keyMask: string; model: string; workspaceId: string }
  | { kind: "custom"; id: string; name: string; url: string; keyMask: string; model: string }
  | { kind: "codex"; name: string; url: string; keyMask: string; model: string };

export function connectionId(connection: Connection) {
  if (connection.kind === "codex") return "codex";
  return connection.kind === "official" ? `official-${connection.provider}` : `custom-${connection.id}`;
}

export function connectionIsCurrent(connection: Connection, config: EchoSettings) {
  if (connection.kind === "codex") return config.apiMode === "codex";
  return connection.kind === "official"
    ? config.apiMode === "official" && config.provider === connection.provider
    : config.apiMode === "custom" && config.activePresetId === connection.id;
}

export function connectionChoices(config: EchoSettings): Connection[] {
  return [
    ...(Object.keys(OFFICIAL) as Provider[]).map((provider): Connection => ({
      kind: "official", provider, ...OFFICIAL[provider],
      keyMask: config.officialKeyMasks?.[provider] || "",
      model: config.apiMode === "official" && config.provider === provider ? config.model : config.officialModels?.[provider] || "",
      workspaceId: provider === "anthropic" ? config.anthropicWorkspaceId : "",
    })),
    { kind: "codex", name: CODEX_NAME, url: "", keyMask: "", model: config.codex?.model || "跟随 Codex 默认模型" },
    ...config.presets.map((preset): Connection => ({
      kind: "custom", id: preset.id, name: preset.name, url: preset.url, keyMask: preset.keyMask,
      model: config.apiMode === "custom" && config.activePresetId === preset.id ? config.model : preset.model || "",
    })),
  ];
}
