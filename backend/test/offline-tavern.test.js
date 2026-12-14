import { test } from "node:test";
import assert from "node:assert/strict";
import { preview } from "../src/offline/imports.js";
import { buildOfflinePrompt, lateStageRule, opening, stageRule } from "../src/offline/prompt.js";
import { runTavern } from "../src/offline/prompt-worker.js";

const names = { user: "Player", char: "Role" };
function fixture(prompts) {
  return {
    prompts,
    prompt_order: [{ character_id: 100001, order: prompts.map(p => ({ identifier: p.identifier, enabled: p.enabled !== false })) }],
  };
}
const file = (data, filename) => preview(Buffer.from(JSON.stringify(data)), filename);

test("导入名称、原有条目标识和正则阶段在场景备份中保留", async () => {
  const preset = { ...fixture([{ identifier: "main", name: "Main Prompt", content: "hello" }]), new_chat_prompt: "", names_behavior: 2, stream_openai: false };
  assert.equal(file(preset, "My preset.json").patch.preset.name, "My preset");
  assert.equal(file(preset, "My preset.json").patch.preset.stream_openai, false);
  assert.equal(file({ ...preset, name: "Original" }, "other.json").patch.preset.name, "Original");
  const rule = { fromPreset: true, findRegex: "(?<=A)B", replaceString: "C", placement: [1, 6] };
  const { patch, issues } = file({ preset, regex: rule, world: { entries: { 42: { uid: 42, content: "lore" } } } }, "Backup.json");
  assert.deepEqual(issues, []);
  assert.equal(patch.world.entries[0].uid, 42);
  assert.deepEqual(patch.rules[0].placement, [1, 6]);
  assert.equal(patch.rules[0].fromPreset, true);
  assert.equal(await runTavern("regex", "AB", patch.rules, 1, names), "AC");
});

test("酒馆相对顺序、历史角色、世界书预算和同深度优先级", () => {
  const preset = {
    ...fixture([
      { identifier: "main", content: "{{//internal}}{{setvar::key::value}}Before {{user}}" },
      { identifier: "worldInfoBefore", marker: true },
      { identifier: "chatHistory", marker: true },
      { identifier: "systemAtDepth", role: "system", content: "{{getvar::key}}", injection_position: 1, injection_depth: 0, injection_order: 100 },
      { identifier: "userAtDepth", role: "user", content: "{{lastUserMessage}}!", injection_position: 1, injection_depth: 0, injection_order: 10 },
      { identifier: "jailbreak", content: "After" },
    ]),
    new_chat_prompt: "[Start]",
    wi_format: "<lore>{0}</lore>",
    names_behavior: 1,
  };
  const { patch } = file(preset);
  const messages = buildOfflinePrompt({
    names,
    history: [{ role: "char", text: "<draft>old</draft> response" }],
    userText: "go",
    settings: {
      ...patch,
      regex: [{ placement: [2], promptOnly: true, minDepth: 1, findRegex: "/<draft>.*?<\\/draft> /", replaceString: "" }],
      world: { entries: { 0: { constant: true, content: "a", order: 100 }, 1: { constant: true, content: "b", order: 100 } } },
    },
  });
  assert.deepEqual(messages, [
    { role: "system", content: "Before Player" },
    { role: "system", content: "<lore>b\na</lore>" },
    { role: "system", content: stageRule(opening) },
    { role: "system", content: "[Start]" },
    { role: "assistant", name: "Role", content: "response" },
    { role: "user", name: "Player", content: "go" },
    { role: "user", content: "go!" },
    { role: "system", content: "value" },
    { role: "system", content: lateStageRule("Role") },
    { role: "system", content: "After" },
  ]);
});

test("原文、编辑和显示正则分阶段执行，并保留命名组与捕获中的宏", async () => {
  const { patch } = file([
    { findRegex: "/(?<item>AB)\\k<item>/g", placement: [2], replaceString: "$<item>", runOnEdit: true },
    { findRegex: "/(AB) ({{user}})/", placement: [2], replaceString: "$1: $2", markdownOnly: true, minDepth: 1 },
  ]);
  assert.equal(await runTavern("regex", "ABAB {{user}}", patch.rules, 2, names, { isEdit: true }), "AB {{user}}");
  assert.equal(await runTavern("regex", "AB {{user}}", patch.rules, 2, names, { isMarkdown: true, depth: 1 }), "AB: Player");
  assert.equal(await runTavern("regex", "AB {{user}}", patch.rules, 2, names, { isMarkdown: true, depth: 0 }), "AB {{user}}");
});
