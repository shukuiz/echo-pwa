import { test } from "node:test";
import assert from "node:assert/strict";
import { planLore, promptCollection, regexText, extensions } from "../src/offline/tavern.js";
import { preview, writeCard } from "../src/offline/imports.js";
import { applyScene, cuesFor } from "../src/offline/scene.js";
import { editPath } from "../src/offline/turns.js";
import { opening } from "../src/offline/prompt.js";
import { check } from "../src/offline/session.js";

const names = { char: "祂", user: "我" };
const file = (v) => preview(Buffer.from(JSON.stringify(v)));

test("段内场记 · 分块与多个切换，非法字段不改变舞台", () => {
  const raw = '雪<scene room="snow" weather="snow" pose="play" gaze="camera" />落<scene pos="seat" pose="sit"/>了';
  assert.equal(cuesFor(raw.slice(0, 5), opening, {}, true).text, "雪");
  const { text, cues, scene } = cuesFor(raw, opening);
  assert.equal(text, "雪落了");
  assert.deepEqual(
    cues.map((c) => c.at),
    [1, 2],
  );
  assert.equal(scene.pose, "sit");
  assert.equal(scene.gaze, "camera");
  for (const tag of [
    'room="bad"',
    'pos="evil"',
    'pos="left" pos="right"',
    'props="fireOn:true"',
    'cam="__proto__"',
    'weather="snow" test="bad"',
  ]) {
    const result = cuesFor("甲<scene " + tag + "/>乙", scene);
    assert.equal(result.invalid, true);
    assert.deepEqual(result.scene, scene);
    assert.equal(result.text, "甲乙");
  }
});
test("道具只对可用的房间生效，回房恢复上次状态", () => {
  const start = applyScene(opening, { act: "open_curtain" });
  assert.equal(start.props.curtainOpen, true);
  assert.equal(applyScene(start, { props: { fountainOn: true } }), null);
  const result = cuesFor('<scene room="dome" act="fountain_on"/><scene room="bed"/>', start, { bed: start.props });
  assert.equal(result.cues[0].scene.props.fountainOn, true);
  assert.deepEqual(result.scene.props, start.props);
});
test("关键词、次键、递归、组内互斥、按意思、延迟和概率", () => {
  const world = {
    entries: [
      { uid: 0, key: ["雪"], keysecondary: ["花"], selective: true, content: "银琴" },
      { uid: 1, key: ["银琴"], group: "琴", groupOverride: true, content: "音色" },
      { uid: 2, key: ["银琴"], group: "琴", content: "造型" },
      { uid: 3, constant: true, probability: 0, content: "不出现" },
      { uid: 4, constant: true, delay: 5, content: "延迟" },
      { uid: 5, vectorized: true, content: "语义" },
    ],
  };
  const first = planLore(world, ["雪"], names);
  assert.deepEqual(first.accepted, []);
  const result = planLore(world, ["雪与花"], names, { semantic: [5] });
  assert.deepEqual(result.accepted.map((x) => x.uid).sort(), [0, 1, 5]);
  assert.match(result.trace.at(-1).reason, /递归/);
  assert.equal(planLore({ ...world, recursive_scanning: false }, ["雪与花"], names, { n: 5 }).accepted.length, 2);
});
test("世界书持续、冷却、冷却结束和重试稳定", () => {
  const book = { entries: [{ uid: 1, key: ["琴"], content: "琴师", sticky: 2, cooldown: 2 }] };
  const run = (n, message, effects) => planLore(book, [message], names, { n, effects, seed: "id" });
  const { effects } = run(1, "琴");
  assert.equal(run(2, "", effects).trace[0].reason, "持续");
  assert.equal(run(3, "琴", effects).trace.length, 0);
  assert.equal(run(4, "琴", effects).trace.length, 0);
  assert.equal(run(5, "琴", effects).trace.length, 1);
});
test("酒馆预设 · 开关、重复引用、顺序、参数限制与宏", () => {
  const { patch, issues } = file({
    temperature: 9,
    prompts: [
      { identifier: "a", content: "{{char}}" },
      { identifier: "b", content: "隐藏" },
      { identifier: "c", content: "{{user}}" },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: ["c", "b", "a", "a"].map((identifier) => ({ identifier, enabled: identifier !== "b" })),
      },
    ],
  });
  assert.equal(patch.preset.temperature, 2);
  assert.ok(issues.some((m) => m.includes("重复")));
  assert.deepEqual([...promptCollection(patch.preset, names).collection.values()], ["我", "祂"]);
  const injected = extensions(
    { world: { entries: [{ constant: true, content: "引文", position: 4, depth: 3 }] } },
    names,
    [],
    1,
  );
  assert.ok(JSON.stringify(injected).includes("引文"));
});
test("酒馆正则 · 区分显示和发送，保留 JavaScript 断言", () => {
  const r = { findRegex: "/(雪)/g", replaceString: "{{char}}看$1", placement: [2], markdownOnly: true };
  assert.equal(regexText("雪", r, 2, names, { isMarkdown: true }), "祂看雪");
  assert.equal(regexText("雪", r, 2, names, { isPrompt: true }), "雪");
  assert.equal(
    regexText("雪", { ...r, markdownOnly: false, promptOnly: true }, 2, names, { isPrompt: true }),
    "祂看雪",
  );
  const { patch } = file({ ...r, findRegex: "/(?<=a)(b)\\1/", replaceString: "$1" });
  assert.equal(patch.rules[0].disabled, false);
  assert.equal(regexText("abb", patch.rules, 2, names, { isMarkdown: true }), "ab");
});
test("角色卡 PNG 双块往返、私密字段过滤、JSONL 多版本", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const card = preview(writeCard(png, { name: "祂", description: "花房", apiKey: "excluded" }));
  assert.equal(card.patch.character, "花房");
  assert.equal(card.patch.card.apiKey, undefined);
  const log = preview(
    Buffer.from(
      [{ character_name: "祂" }, { is_user: true, mes: "你好" }, { mes: "二", swipes: ["一", "二"], swipe_id: 1 }]
        .map((v) => JSON.stringify(v))
        .join("\n"),
    ),
  );
  assert.equal(log.patch.turns[0].version, 1);
});
test("分支保留所选版本并还原道具、源场次不变，旧版本号拒绝覆盖", () => {
  const scene = applyScene(opening, { pose: "sit" });
  const s = {
    sessionId: "a",
    revision: 5,
    turns: [
      { version: 0, versions: [{ scene: opening }, { scene, gift: { name: "花", source: "a" } }] },
      { version: 0, versions: [{ scene: opening }] },
    ],
  };
  const branch = editPath({ sessions: [s] }, s, { operation: "branch", index: 0, selected: 1 });
  assert.equal(branch.turns.length, 1);
  assert.equal(s.turns.length, 2);
  assert.equal(branch.inventory[0].name, "花");
  assert.equal(branch.scene.pose, "sit");
  assert.throws(() => check(s, { sessionId: "a", revision: 4 }), { statusCode: 409 });
});

test("预设收进酒馆与 SPreset 正则，重复的只留一份，不带入脚本和连接", () => {
  const prompts = [{ identifier: "main", content: "世界" }];
  const one = { id: "one", scriptName: "改显示", findRegex: "/花/g", replaceString: "雪", markdownOnly: true, placement: [2] };
  const two = { ...one, id: "two", scriptName: "改发送", markdownOnly: false, promptOnly: true };
  const { patch, issues } = file({
    prompts, extensions: { regex_scripts: [one], SPreset: { RegexBinding: { regexes: [one, two] } }, scripts: ["ignored"] },
    custom_url: "https://example.invalid",
  });
  assert.deepEqual(issues, []);
  assert.equal(patch.preset.extensions, undefined);
  assert.equal(patch.preset.custom_url, undefined);
  assert.deepEqual(patch.rules.map((r) => [r.scriptName, r.fromPreset]), [["改显示", true], ["改发送", true]]);
  assert.equal(regexText("花", patch.rules, 2, names, { isMarkdown: true }), "雪");
  assert.equal(regexText("花", patch.rules, 2, names, { isPrompt: true }), "雪");
  assert.equal(file({ ...one, fromPreset: true }).patch.rules[0].fromPreset, false);
  assert.deepEqual(file({ prompts }).patch.rules, []);
});

test("损坏的预设正则不影响提示词和其他规则，只有真问题才提示", () => {
  const prompts = [{ identifier: "main" }];
  const { patch, issues } = file({ prompts, extensions: { regex_scripts: [
    null, { findRegex: "/([/", markdownOnly: true }, { findRegex: "/花/", promptOnly: true },
  ] } });
  assert.deepEqual(patch.preset.prompts, prompts);
  assert.deepEqual(patch.rules.map((r) => r.disabled), [true, false]);
  assert.equal(issues.length, 2);
  assert.match(issues[0], /跳过/);
  assert.match(issues[1], /停用/);
  assert.deepEqual(file({ prompts }).issues, []);
});
