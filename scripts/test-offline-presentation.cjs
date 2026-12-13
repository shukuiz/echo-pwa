const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const out = mkdtempSync(path.join(os.tmpdir(), "echo-offline-presentation-"));
try {
  execFileSync(path.join(process.cwd(), "node_modules/.bin/tsc"), [
    "--target", "ES2022", "--module", "commonjs", "--moduleResolution", "node", "--skipLibCheck", "--outDir", out,
    "app/offline/presentation.ts", "app/offline/model-picker.ts",
  ], { stdio: "inherit" });
  const { proseBlocks, captionPages, firstPageOfLastReply, speakableProse } = require(path.join(out, "presentation.js"));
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
  const models = ["zeta", "Alpha", "beta", "alpha-2"];
  assert.deepEqual(filterSortModels(models, "ALP", "default"), ["Alpha", "alpha-2"]);
  assert.deepEqual(filterSortModels(models, "", "asc"), ["Alpha", "alpha-2", "beta", "zeta"]);
  assert.deepEqual(filterSortModels(models, "", "desc"), ["zeta", "beta", "alpha-2", "Alpha"]);
  console.log("offline presentation and model picker tests passed");
} finally {
  rmSync(out, { recursive: true, force: true });
}
