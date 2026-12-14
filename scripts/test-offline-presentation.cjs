const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const out = mkdtempSync(path.join(os.tmpdir(), "echo-offline-presentation-"));
try {
  execFileSync(path.join(process.cwd(), "node_modules/.bin/tsc"), [
    "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node", "--skipLibCheck", "--outDir", out,
    "app/offline/presentation.ts", "app/offline/model-picker.ts", "app/offline/settings.ts", "app/offline/preset-entries.ts", "--resolveJsonModule", "--esModuleInterop",
  ], { stdio: "inherit" });
  const { completeProse, speakableBlock, proseBlocks, captionPages, firstPageOfLastReply, speakableProse } = require(path.join(out, "presentation.js"));
  const { filterSortModels } = require(path.join(out, "model-picker.js"));

  const blocks = proseBlocks("旁白第一段。\n*窗外落雪。*\n〔烛火轻摇〕\n「ずっと待っていましたよ。」[[tr:我一直在等你。]]\n今さえ逃げようなんて思っていませんよ。[[tr:你现在也不打算逃走。]]");
  assert.deepEqual(blocks.map((block) => block.kind), ["narrative", "action", "action", "dialogue", "dialogue"]);
  assert.equal(blocks[3].text, "ずっと待っていましたよ。");
  assert.equal(blocks[3].translation, "我一直在等你。");
  const mixed = proseBlocks("他笑着说：“おはよう、私の最愛。”[[tr:早安。]]");
  assert.deepEqual(mixed.map(({ kind, text, translation }) => ({ kind, text, translation })), [
    { kind: "narrative", text: "他笑着说：", translation: undefined },
    { kind: "dialogue", text: "おはよう、私の最愛。", translation: "早安。" },
  ]);
  const alternating = proseBlocks("“まったく……”他叹了口气。“仕方ないですね。”[[tr:真是的……真拿你没办法。]]");
  assert.deepEqual(alternating.map(({ kind, text, translation }) => ({ kind, text, translation })), [
    { kind: "dialogue", text: "まったく……", translation: undefined },
    { kind: "narrative", text: "他叹了口气。", translation: undefined },
    { kind: "dialogue", text: "仕方ないですね。", translation: "真是的……真拿你没办法。" },
  ]);
  assert.ok(!proseBlocks("台词です。[[tr:译文") [0].text.includes("[[tr:"));
  assert.equal(speakableProse("旁白中文。\n「声に出す。」[[tr:朗读这个。]]", false), "声に出す。");
  assert.deepEqual(captionPages("第一段。" + "这是一段较长的中文旁白。".repeat(9)).length > 1, true);
  const longCaption = captionPages("很长但没有标点".repeat(30), [], 60);
  assert.ok(longCaption.length > 1);
  assert.ok(longCaption.every((page) => page.text.length <= 60));
  assert.equal(firstPageOfLastReply([
    { speaker: "祂", sourceIndex: 0 },
    { speaker: "你" },
    { speaker: "祂", sourceIndex: 2, captionPage: 1 },
    { speaker: "祂", sourceIndex: 2, captionPage: 2 },
    { speaker: "祂", sourceIndex: 2, captionPage: 3 },
  ]), 2);
  assert.equal(firstPageOfLastReply([{ speaker: "祂", sourceIndex: 0, captionPage: 1 }]), 0);
  assert.equal(firstPageOfLastReply([{ speaker: "祂", sourceIndex: 0 }, { speaker: "你" }]), 0);
  const greeting = "「おはよう。」[[tr:早安。]]";
  for (const tail of ["[", "[[", "[[t", "[[tr:", "[[tr:半句]", "「こ", "*雪", "（门", "“あ", "**半截", "<sce"]) {
    assert.equal(completeProse(greeting + "\n" + tail), greeting);
    assert.equal(completeProse(tail), "");
  }
  assert.equal(completeProse("「おはよう。」[[tr:早"), "");
  assert.equal(completeProse("「おはよう。」\n"), "「おはよう。」");
  assert.deepEqual(proseBlocks("*抬头*" + greeting).map((b) => b.kind), ["action", "dialogue"]);
  const incoming = "窗外下着雪。\n" + greeting + "\n*轻声笑了*\n「来て。」[[tr:过来。]]";
  let previous = [];
  for (let i = 1; i <= incoming.length; i++) {
    const visible = completeProse(incoming.slice(0, i));
    const texts = proseBlocks(visible).map((b) => b.text);
    assert.deepEqual(texts.slice(0, previous.length), previous);
    assert.ok(texts.every((t) => !/[「*\[]/.test(t)));
    previous = texts;
  }
  assert.deepEqual(previous, ["窗外下着雪。", "おはよう。", "轻声笑了", "来て。"]);
  assert.equal(speakableBlock(blocks[3]), "ずっと待っていましたよ。");
  assert.equal(speakableBlock(blocks[0]), "");
  assert.equal(speakableBlock({ kind: "action", text: "笑った" }), "");
  assert.equal(speakableBlock({ kind: "dialogue", text: greeting }), "おはよう。");
  assert.equal(speakableBlock({ kind: "dialogue", text: "早安。" }), "");
  assert.deepEqual(captionPages(greeting + "「来て。」[[tr:过来。]]").map(speakableBlock), ["おはよう。", "来て。"]);

  assert.equal(speakableProse(greeting + "「来て。」[[tr:过来。]]", true), "おはよう。来て。");
  assert.equal(speakableProse("「はい」\n「いいえ」", true), "はい。いいえ");
  const { defaults, mergePresetRules } = require(path.join(out, "settings.js"));
  const manual = { ...defaults.regex, findRegex: "手写" };
  const bundled = { ...defaults.regex, findRegex: "旧规则", fromPreset: true };
  const updated = { ...bundled, findRegex: "新规则" };
  const initial = mergePresetRules(defaults, [bundled]);
  assert.deepEqual(initial, { regex: bundled, rules: [] });
  const merged = mergePresetRules({ ...initial, rules: [manual] }, [updated]);
  assert.deepEqual(merged, { regex: manual, rules: [updated] });
  assert.deepEqual(mergePresetRules(merged, [updated]), merged);
  assert.deepEqual(mergePresetRules(merged, []), { regex: manual, rules: [] });
  assert.throws(() => mergePresetRules(merged, Array(64).fill(updated)), /64/);

  const { entries, saveEntries, importEntries, changedIds } = require(path.join(out, "preset-entries.js"));
  const original = entries(defaults.preset);
  const custom = { identifier: "new", role: "assistant", name: "新条目", content: "内容", enabled: true };
  const updatedRows = [custom, ...original.filter(p => p.identifier !== "nsfw").map(p => p.identifier === "main"
    ? { ...p, name: "修改", injection_depth: 6, injection_position: 1 } : p)];
  const changed = saveEntries(defaults, updatedRows);
  assert.equal(changedIds(changed.presetHistory, entries(changed.preset)).size, 3);
  assert.equal(changed.presetHistory.originals.find(p => p.identifier === "main").name, "Main Prompt");
  assert.throws(() => saveEntries(defaults, original.filter(p => !p.marker)), /动态/);
  const kept = importEntries(changed, defaults.preset, n => { assert.equal(n, 3); return true; });
  assert.deepEqual(entries(kept.preset), updatedRows);
  assert.deepEqual(entries(importEntries(changed, defaults.preset, () => false).preset), original);
  assert.equal(entries(saveEntries(changed, original).preset).length, original.length);

  const models = ["zeta", "Alpha", "beta", "alpha-2"];
  assert.deepEqual(filterSortModels(models, "ALP", "default"), ["Alpha", "alpha-2"]);
  assert.deepEqual(filterSortModels(models, "", "asc"), ["Alpha", "alpha-2", "beta", "zeta"]);
  assert.deepEqual(filterSortModels(models, "", "desc"), ["zeta", "beta", "alpha-2", "Alpha"]);
  console.log("offline presentation and model picker tests passed");
} finally {
  rmSync(out, { recursive: true, force: true });
}
