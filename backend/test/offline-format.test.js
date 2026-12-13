import test from "node:test";
import assert from "node:assert/strict";
import { stageRule } from "../src/offline/prompt.js";

test("线下提示词约束日语台词、中文旁白与译文标记", () => {
  const prompt = stageRule({ room: "bed", light: "night", act: 1 });
  assert.match(prompt, /祂说出口的台词使用日语/);
  assert.match(prompt, /每句日语台词后紧跟 \[\[tr:中文翻译\]\]/);
  assert.match(prompt, /旁白、动作和环境描写使用中文/);
  assert.match(prompt, /朗读时只读日语台词/);
});
