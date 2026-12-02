import assert from "node:assert/strict";
import { test } from "node:test";
import { availableSkillsHint, selectedSkillsHint } from "../src/skills.js";

test("skill prompts cap the selection, keep library order, and preserve each listing format", () => {
  const enabled = [
    { id: "zero", name: "零", prompt: "Z", desc: "d0" },
    { id: "one", name: "一", prompt: "A", desc: "d1" },
    { id: "two", name: "二", prompt: "B", desc: "d2" },
    ...Array.from({ length: 10 }, (_, i) => ({ id: String(i + 3), name: String(i + 3), desc: "d" + (i + 3) })),
  ];
  assert.equal(selectedSkillsHint(enabled, ["unknown", 42, "two", "one", "zero"]), "【这次要用到的技能】\n· 一：A\n· 二：B");
  assert.equal(selectedSkillsHint(enabled, null), "");
  const introduction = "她没选技能时，明显合适的话你也可以按某个技能的思路做，但不用说出来。\n【可用技能】\n";
  assert.equal(availableSkillsHint(enabled), introduction + "零：d0\n一：d1\n二：d2\n3：d3\n4：d4\n5：d5\n6：d6\n7：d7");
  assert.equal(availableSkillsHint(enabled, { bullet: "· " }), introduction + "· 零：d0\n· 一：d1\n· 二：d2\n· 3：d3\n· 4：d4\n· 5：d5\n· 6：d6\n· 7：d7");
});
