export type PresetSection = "opening" | "tail";
export type PresetRole = "system" | "user" | "assistant";
export type BuiltinPresetEntry = { id: string; section: PresetSection; enabled: boolean; name?: never };
export type CustomPresetEntry = { id: string; section: PresetSection; enabled: boolean; name: string; content: string; role: PresetRole };
export type PresetEntry = BuiltinPresetEntry | CustomPresetEntry;
export type PromptPreset = { id: string; name: string; connections: string[]; entries: PresetEntry[] };
export type BuiltinPresetInfo = { id: string; name: string; section: PresetSection; source: string };
export type PromptPresetState = { revision: number; selectedId: string | null; presets: PromptPreset[]; catalog: BuiltinPresetInfo[] };
export type PreviewEntry = { id: string; name?: string; role: PresetRole; content: string; enabled: boolean };
export type PresetPreview = {
  channel: "api" | "codex";
  openingCount: number;
  sections: Record<PresetSection, PreviewEntry[]>;
  builtins: Record<string, string>;
  sources: string[][];
  innerVoice?: { requested: boolean; included: boolean };
  messages: { role: PresetRole; content: string | { type: string; text?: string }[] }[];
};

export const presetCacheKey = "echo-prompt-presets-v1";
export const presetRoleLabels = { system: "系统", user: "她", assistant: "祂" };
export const isCustomEntry = (entry: PresetEntry): entry is CustomPresetEntry => entry.name !== undefined;
export const hasChangingMacro = (entry: PresetEntry) =>
  isCustomEntry(entry) && entry.section === "opening" && /\{\{\s*(time|date|weekday)\s*\}\}/i.test(entry.content);

export function effectivePromptPreset(state: PromptPresetState | null, connection: string) {
  return state?.presets.find(preset => preset.connections.includes(connection))
    ?? state?.presets.find(preset => preset.id === state.selectedId);
}

export function unusedPresetName(name: string, presets: PromptPreset[]) {
  let candidate = name;
  for (let n = 2; presets.some(preset => preset.name === candidate); n++) {
    const suffix = ` (${n})`;
    candidate = name.slice(0, 80 - suffix.length) + suffix;
  }
  return candidate;
}
