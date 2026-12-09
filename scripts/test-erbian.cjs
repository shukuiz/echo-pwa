const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

function load(file) {
  const fullPath = path.resolve(__dirname, "../lib", file);
  if (fullPath.endsWith(".json")) return require(fullPath);
  const { outputText } = ts.transpileModule(readFileSync(fullPath + ".ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext, esModuleInterop: true },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, (specifier) => load(path.join(path.dirname(file), specifier)));
  return exports;
}

test("文字导入优先严格 UTF-8，随后可解 GBK 和 GB18030", () => {
  const { decodeText } = load("erbian/text");
  assert.equal(decodeText(new TextEncoder().encode("渡轮")), "渡轮");
  assert.equal(decodeText(Uint8Array.of(0xb6, 0xc9, 0xc2, 0xd6)), "渡轮");
  assert.equal(decodeText(Uint8Array.of(0x95, 0x34, 0xb2, 0x35)), "𠮷");
});

test("干净稿去掉语气标签、停顿和多余空格，保留原来的空行与中文括号", () => {
  const { cleanVoiceText } = load("voice-worldbook");
  assert.equal(cleanVoiceText("(laughs) 纸船 <#0.50#> 靠岸了。（停住）\n\n(sighs)回家吧。"), "纸船 靠岸了。（停住）\n\n回家吧。");
});

test("MiniMax 朗读稿只发白名单标签，每段至多两处语气，清掉段缘与相邻停顿", () => {
  const { sanitizeVoiceText } = load("voice-worldbook");
  const input = "<#0.5#>(lafs)(laughs)你看。<#1#> <#0.5#>(sighs)船！(sniffs)<#1#>\n\n<#2#>啊！(inhale)<#0.5#>";
  assert.equal(sanitizeVoiceText(input), "(laughs)你看。<#1#>(sighs)船！\n\n啊！(inhale)");
});

test("只加语气会拒绝改动正文或无法配对的生成结果", () => {
  const { toneOnly } = load("voice-worldbook");
  assert.deepEqual(toneOnly("纸船靠岸了。", "纸船<#0.5#>靠岸了。(breath)"), {
    clean: "纸船靠岸了。", spoken: "纸船<#0.5#>靠岸了。(breath)",
  });
  assert.deepEqual(toneOnly("纸船  靠岸了。", "纸船  靠岸了。(breath)"), {
    clean: "纸船  靠岸了。", spoken: "纸船  靠岸了。(breath)",
  });
  assert.deepEqual(toneOnly("纸船靠岸了。", "小船靠岸了。(breath)"), {
    clean: "纸船靠岸了。", spoken: "纸船靠岸了。",
  });
});

test("编辑插入与替换段落后，只标记新段落并保留未改段落的朗读稿", () => {
  const { editParagraphs } = load("erbian/text");
  const before = [{ clean: "甲", spoken: "甲(laughs)" }, { clean: "乙", spoken: "乙(breath)" }, { clean: "丙", spoken: "(inhale)丙" }];
  const edited = editParagraphs(before, "插入\n\n甲\n\n丁\n\n丙");
  assert.deepEqual(edited.changed, [0, 2]);
  assert.deepEqual(edited.paragraphs.map((row) => row.spoken), ["插入", "甲(laughs)", "丁", "(inhale)丙"]);
});

test("整段与逐项重抽都遵守锁定，逐项重抽避开当前词", () => {
  const { randomMix, rerollMix } = load("erbian/random");
  const rows = randomMix("温馨童话", () => 0);
  rows[0] = { ...rows[0], locked: true };
  assert.deepEqual(rows.slice(0, 3).map((row) => row.value), ["治愈", "海边小镇", "恋人"]);
  assert.deepEqual(rerollMix("温馨童话", rows, 0, () => 0), rows);
  const one = rerollMix("温馨童话", rows, 1, () => 0);
  assert.equal(one[1].value, "雨夜");
  assert.deepEqual(one.slice(2), rows.slice(2));
  const all = rerollMix("温馨童话", rows, undefined, () => 0);
  assert.deepEqual(all[0], rows[0]);
  assert.notEqual(all[2].value, rows[2].value);
  const tomato = randomMix("番茄", () => 0);
  assert.equal(tomato.find((row) => row.label === "金手指/开局").value, "没有金手指");
  assert.equal(tomato.find((row) => row.label === "爽点").value, "打脸");
});

test("长段按句切开且不切坏语气标签、停顿或补充平面字符", () => {
  const { paragraphsFromText, readingSegments } = load("erbian/text");
  const first = "渡".repeat(300) + "。";
  const second = "岸".repeat(300) + "。";
  const pieces = readingSegments(paragraphsFromText(first + "(breath)在<#1.5#>看" + second));
  assert.deepEqual(pieces.map((piece) => piece.clean), [first, "在看" + second]);
  assert.equal(pieces[1].spoken, "(breath)在<#1.5#>看" + second);
  const longWord = "𠮷".repeat(1550);
  const uninterrupted = readingSegments(paragraphsFromText(longWord));
  assert.ok(uninterrupted.every((piece) => piece.spoken.length <= 3000));
  assert.equal(uninterrupted.map((piece) => piece.clean).join(""), longWord);
});

test("解析故事标题和干净版，为约定的套话提供本机回炉提示", () => {
  const { parseStory, needsRework } = load("erbian/text");
  const result = parseStory("《海边》\n\n(laughs)渡轮靠岸了。\n\n灯一直亮着。");
  assert.equal(result.title, "海边");
  assert.deepEqual(result.paragraphs[0], { clean: "渡轮靠岸了。", spoken: "(laughs)渡轮靠岸了。" });
  assert.equal(needsRework("船靠岸了。"), false);
  for (const line of ["不是风而是浪", "总之", "原来一切", "终于明白", "晚安", "今晚", "睡"]) {
    assert.equal(needsRework(line), true);
  }
});

test("扩写保留 v2 的边界并单独给语音世界书规则，回炉只发干净稿", () => {
  const { storyPrompt, reworkPrompt } = load("erbian/prompts");
  const request = storyPrompt({
    char: "祂", card: "卡片内容", user: "你", tags: "保留 {{style}} 字样", style: "温馨童话",
    length: "五分钟", bookend: false, worldbook: "遇到风声才加呼吸",
  });
  assert.match(request.system, /^你是祂。[^\n]+\n卡片内容/);
  assert.match(request.system, /你抽到的词：保留 \{\{style\}\} 字样/);
  assert.match(request.system, /【开场和收尾】（关 开着才写）/);
  assert.match(request.system, /遇到风声才加呼吸/);
  assert.equal(request.user, "素材：保留 {{style}} 字样\n风格：温馨童话\n长度：约五分钟（五分钟≈1000字，十分钟≈2000字，二十分钟≈4000字）\n开场收尾：关");
  const rework = reworkPrompt("海边\n\n(laughs)船靠<#1#>岸了。");
  assert.equal(rework.user, "海边\n\n船靠岸了。");
});

test("给已导入的故事写开场收尾时，只送干净的端点文字", () => {
  const { bookendPrompt } = load("erbian/prompts");
  const request = bookendPrompt({
    char: "祂", card: "角色卡", user: "你", first: "(breath)第一段。", last: "最后<#1#>一句。",
    worldbook: "语气要轻",
  });
  assert.match(request.system, /只输出两行/);
  assert.match(request.system, /语气要轻/);
  assert.equal(request.user, "开头：第一段。\n\n结尾：最后一句。");
});

test("语音世界书用本机编码解码器读取纯文本，拒绝其他格式", async () => {
  const { readWorldbook } = load("erbian/text");
  const file = new File([Uint8Array.of(0xb6, 0xc9, 0xc2, 0xd6)], "语气.txt");
  assert.equal(await readWorldbook(file), "渡轮");
  await assert.rejects(readWorldbook(new File(["渡轮"], "语气.pdf")), /docx、txt 或 md/);
});

test("语音条和电话单独授权，关闭时不发送文字，打开时只把语气稿给合成接口", async () => {
  const source = readFileSync(path.resolve(__dirname, "../lib/erbian/chat-tone.ts"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext } }).outputText;
  const calls = [];
  const settings = { chatTone: false, callTone: false, connection: { mode: "chat" } };
  let response = "纸船(laughs)靠岸。";
  const modules = {
    "../api": { api: { speak: async text => { calls.push(["tts", text]); return text; } } },
    "../voice-worldbook": load("voice-worldbook"),
    "./api": { askErbian: async (connection, prompt) => { calls.push(["text", connection, prompt]); return response; } },
    "./db": { getErbianSettings: async () => settings, getWorldbook: async () => ({ text: "适当轻笑" }) },
  };
  const exports = {};
  new Function("exports", "require", js)(exports, id => modules[id]);
  const model = { connection: "custom:window", model: "reader" };
  for (const mode of ["chatTone", "callTone"]) {
    calls.length = 0;
    assert.equal(await exports.speakWithWorldbook("纸船靠岸。", mode, model), "纸船靠岸。");
    assert.deepEqual(calls, [["tts", "纸船靠岸。"]]);
  }
  settings.callTone = true;
  calls.length = 0;
  assert.equal(await exports.speakWithWorldbook("纸船靠岸。", "callTone", model), response);
  assert.deepEqual(calls[0][1], { mode: "chat", chatConnection: model.connection, chatModel: model.model });
  assert.match(calls[0][2].system, /适当轻笑/);
  assert.equal(calls[0][2].user, "纸船靠岸。");
  response = "改过的台词";
  assert.equal(await exports.speakWithWorldbook("纸船靠岸。", "callTone"), "纸船靠岸。");
  calls.length = 0;
  await assert.rejects(exports.speakWithWorldbook("纸船靠岸。", "callTone", model, AbortSignal.abort()), { name: "AbortError" });
  assert.deepEqual(calls, []);
});
