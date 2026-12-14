// SillyTavern 82b64a4 (AGPL-3.0), default/content/presets/openai/Default.json.
// Keep both orders intact. 100001 is the global Chat Completion order.
import preset from "./preset.json";
// Generated from public/scripts/world-info.js newWorldInfoEntryTemplate at the same revision.
import entry from "./world-entry.json";
import type { DisplayRule } from "./presentation";

export type Entry = {
  identifier: string;
  name?: string;
  role?: string;
  content?: string;
  marker?: boolean;
  enabled?: boolean;
  system_prompt?: boolean;
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
  injection_trigger?: string[];
};
export type Row = Entry & { enabled: boolean };

// Only keep original text for changed or removed entries. The order also identifies local additions.
export type History = {
  order: { identifier: string; enabled: boolean }[];
  originals: Entry[];
  moved: string[];
};

function place(uid: number, comment: string, key: string[], content: string, disable = false) {
  return { uid, ...entry, comment, key, content, disable };
}

export const defaults = {
  presetHistory: undefined as History | undefined,
  preset: { ...preset, name: undefined as string | undefined, tavern: false, stream_openai: true, prompts: preset.prompts as Entry[], openai_max_context: 65536, openai_max_tokens: 2048 },
  customPreset: false,
  personality: "",
  card: {} as Record<string, unknown>,
  showThought: false,
  rules: [] as Rule[],
  displayRules: [
    { name: "隐藏舞台控制标签", enabled: true, find: "<scene\\b[^>]*\\/?>(?:<\\/scene>)?", replace: "", flags: "gi" },
    { name: "隐藏未完成译文标记", enabled: true, find: "\\[\\[tr:\\s*$", replace: "", flags: "g" },
    { name: "显示粗体文字", enabled: true, find: "\\*\\*([^*]+)\\*\\*", replace: "$1", flags: "g" },
  ] as DisplayRule[],

  invite: true,
  greetings: [] as string[],
  personas: [] as string[],
  character: "",
  charName: "",
  portrait: { kind: "", id: "", happy: "", sad: "", motion: "" },

  userName: "",
  slots: {
    Greeting: "",
    OutputSetting: "",
    StyleSamples: "",
    PlotSetting: "",
    ItemSystem: "",
    AdversityHandling: "",
    UserInfo: "",
  },
  world: {
    recursive_scanning: true,
    entries: {
      0: place(
        0,
        "雪庭花房",
        ["花房", "玻璃亭", "雪庭", "竖琴"],
        "宫殿东翼尽头，越过一座六角小玻璃亭。终年白玫瑰，夜里能看见雪落在穹顶上。祂曾在这里弹竖琴。",
      ),
      1: place(1, "祂", ["祂", "主人"], "住在宫殿里，习惯在下雪的日子生起壁炉。"),
      2: place(2, "卧室", ["卧室", "四柱床", "壁炉"], "灰石墙、黑色帷幔，还有一架古老的铁圈吊灯。"),
      3: place(3, "穹顶厅", ["穹顶", "大厅"], "晨光从高窗斜斜落入，脚步在拱顶下回响。"),
      4: place(4, "酒红烛室", ["烛室"], "窗外雨雪，烛光映在酒红帷幔上。"),
      5: place(5, "银镀镜", ["镜子"], "银镜映着长廊尽头的门。"),
    },
  },
  // authors-note.js metadata_keys + loadSettings
  note: { note_prompt: "", note_interval: 1, note_depth: 4, note_position: 1, note_role: 0 },
  // extensions/regex/index.js newRegexScript, initial editor selections
  regex: {
    fromPreset: false,
    scriptName: "",
    findRegex: "",
    replaceString: "",
    trimStrings: [] as string[],
    placement: [1],
    disabled: false,
    markdownOnly: true,
    promptOnly: false,
    runOnEdit: true,
    substituteRegex: 0,
    minDepth: null as number | null,
    maxDepth: null as number | null,
  },
  audio: {
    music: true,
    ambient: false,
    auto: false,
    dialogue: true,
    muted: false,
    master: 80,
    environment: 35,
    voice: 80,
    bgm: 35,
    lists: {} as Record<string, string>,
  },
  stage: {
    font: 17,
    leading: 1.9,
    gap: 14,
    height: 32,
    vibrate: true,
    clock: false,
    speed: 22,
    typing: true,
    auto: true,
  },
};
type Rule = {
  fromPreset: boolean;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: number[];
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  substituteRegex: number;
  minDepth: number | null;
  maxDepth: number | null;
};
// Survives edits in the book but stays out of JSON (including turn requests).
export const imported = Symbol("imported");
export type Settings = Omit<typeof defaults, "world"> & {
  [imported]?: boolean;
  world: { entries: Record<number, ReturnType<typeof place>>; recursive_scanning?: boolean; world_info_recursive?: boolean; tavern?: boolean };
  displayRules: DisplayRule[];
};
export const prompts: Record<string, string> = {
  main: "主提示",
  worldInfoBefore: "世界书 · 前",
  personaDescription: "你的人设",
  charDescription: "角色描述",
  charPersonality: "性格",
  scenario: "场景",
  enhanceDefinitions: "增强定义",
  nsfw: "辅助提示",
  worldInfoAfter: "世界书 · 后",
  dialogueExamples: "示例对话",
  chatHistory: "聊天记录",
  jailbreak: "历史记录后指令",
};

export function hydrate(profile?: Partial<Settings>): Settings {
  if (!profile)
    try {
      profile = JSON.parse(localStorage.getItem("echo-offline-settings-v1") || "{}");
    } catch {}
  if (profile?.preset && !profile.customPreset && profile.preset.openai_max_context === 4095)
    profile.preset.openai_max_context = 65536;
  return {
    ...defaults,
    ...profile,
    preset: { ...defaults.preset, ...profile?.preset },
    audio: { ...defaults.audio, ...profile?.audio },
    displayRules: profile?.displayRules || defaults.displayRules,
    portrait: { ...defaults.portrait, ...profile?.portrait },
    stage: { ...defaults.stage, ...profile?.stage },
    slots: { ...defaults.slots, ...profile?.slots },
  };
}

// The rule currently open in the editor is stored separately from the rest.
export function mergePresetRules(data: Settings, incoming: Rule[]) {
  const manual = [data.regex, ...data.rules].filter((rule) => !rule.fromPreset &&
    (rule.findRegex || rule.scriptName || rule.replaceString || rule.trimStrings.length));
  const combined = [...manual, ...incoming.map((rule) => ({ ...defaults.regex, ...rule, fromPreset: true }))];
  if (combined.length > 64) throw Error("加上手写的正则会超过 64 条，请先精简再导入");
  return { regex: combined[0] || { ...defaults.regex }, rules: combined.slice(1) };
}
