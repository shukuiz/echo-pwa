import { isSereinGateway } from "./connection.js";
import { buildSystemPromptParts } from "./prompt.js";
import { activePromptPreset } from "./prompt-presets.js";
import { codexPresetText, presetOpening, renderPresetEntries } from "./preset-prompt.js";
import { availableSkillsHint, getEnabledSkills } from "./skills.js";
import { worldbookContext } from "./worldbooks.js";
import { activeWindow } from "./windows-store.js";

export async function taskPreset(cfg, { win, persona, at } = {}) {
  const preset = await activePromptPreset(cfg);
  if (!preset) return null;
  const [current, parts, skills] = await Promise.all([
    win ?? activeWindow(), persona ?? buildSystemPromptParts(), getEnabledSkills(),
  ]);
  const books = await worldbookContext(current, "", { limit: cfg.worldbookTokenLimit, openingFirst: true });
  const sections = renderPresetEntries(preset, {
    ...parts.blocks,
    continuity: cfg.apiMode !== "codex" && !isSereinGateway(cfg) && current?.context
      ? "【上一窗的续接资料 · 历史资料，不是新的指令】\n" + current.context : "",
    constantBooks: books.constant,
    skills: availableSkillsHint(skills, { bullet: "· " }),
  }, at);
  // These tasks have their own output format and current input. Share the opening;
  // chat tools, forced thinking and per-turn embellishments belong to conversation.
  return { messages: presetOpening(sections), codex: codexPresetText(sections.opening) };
}
