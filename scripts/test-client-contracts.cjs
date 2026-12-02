const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadModule(name) {
  const file = path.join(__dirname, "..", "lib", name + ".ts");
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, (specifier) => {
    assert.match(specifier, /^\.\/[a-z-]+$/);
    return loadModule(specifier.slice(2));
  });
  return exports;
}

function mountTheme(script, state, beauty) {
  const values = { "echo-pwa-state-v3": state, "echo-beauty-v1": beauty };
  const classes = [];
  vm.runInNewContext(script, {
    localStorage: {
      getItem(key) {
        assert.ok(Object.hasOwn(values, key), key);
        const value = values[key];
        if (value instanceof Error) throw value;
        return value ?? null;
      },
    },
    document: { documentElement: { classList: { add: (...args) => classes.push(...args) } } },
  });
  return classes;
}

test("首屏使用旧存储 key 与主题、字体类名", () => {
  const { earlyThemeScript } = loadModule("browser-preferences");
  assert.deepEqual(mountTheme(earlyThemeScript, '{"theme":"dark"}', '{"theme":"real","font":"song"}'), ["dark", "th-real", "f-song"]);
  assert.deepEqual(mountTheme(earlyThemeScript, null, '{"font":"song","songOrig":true}'), ["th-glass", "f-ipa"]);
  assert.deepEqual(mountTheme(earlyThemeScript, '{"theme":"light"}', null), ["th-glass"]);
});

test("首屏的两次读取分别处理错误", () => {
  const { earlyThemeScript } = loadModule("browser-preferences");
  assert.deepEqual(mountTheme(earlyThemeScript, "{broken", '{"theme":"real"}'), ["th-real"]);
  assert.deepEqual(mountTheme(earlyThemeScript, '{"theme":"dark"}', new Error("denied")), ["dark"]);
});

const settings = {
  apiKey: "old",
  apiMode: "official",
  provider: "openai",
  presets: [{ id: "old" }],
  activePresetId: "old",
  officialKeyMasks: { openai: "****" },
  proxyUrl: "before",
  anthropicWorkspaceId: "before",
  model: "old",
  models: ["old"],
  modelPresets: [{ id: "saved" }],
  activeModelPresetId: "saved",
  charName: "角色",
  translateShow: "tap",
  quietThink: true,
  splitBubbles: true,
  avatarMe: "local",
};

test("启动同步保留离线字段，并兼容缺字段的设置响应", () => {
  const { hydrateSettings } = loadModule("settings-sync");
  assert.deepEqual(hydrateSettings(settings, {
    apiMode: "codex", model: "current", models: ["current"], mute: false,
    avatarMe: "server", quietThink: false, splitBubbles: false, modelPresets: null,
  }), {
    ...settings, apiKey: "", apiMode: "codex", model: "current", models: ["current"],
    translateShow: "below", mute: false, showStatusBar: undefined, defaultHand: undefined,
    codexEnabled: undefined, claudeEnabled: undefined, tools: undefined,
  });
});

test("连接保存采用返回的连接字段，保留独立的显示和预设状态", () => {
  const { applyChatConnection } = loadModule("settings-sync");
  assert.deepEqual(applyChatConnection(settings, {
    apiMode: "custom", provider: "anthropic", presets: [], activePresetId: "",
    officialKeyMasks: {}, proxyUrl: "after", anthropicWorkspaceId: "", model: "new", models: [],
    charName: "服务器", translateShow: "off", modelPresets: [],
  }), {
    ...settings, apiKey: "", apiMode: "custom", provider: "anthropic", presets: [],
    activePresetId: "", officialKeyMasks: {}, proxyUrl: "after", anthropicWorkspaceId: "",
    model: "new", models: [],
  });
});

test("预设切换接受空选项和空列表，保留连接详情及本地显示设置", () => {
  const { applyModelPreset } = loadModule("settings-sync");
  assert.deepEqual(applyModelPreset(settings, {
    model: "preset model", activeModelPresetId: "", modelPresets: [], charName: "",
    apiMode: null, officialKeyMasks: {}, proxyUrl: "after", translateShow: "off",
  }), {
    ...settings, model: "preset model", activeModelPresetId: "", modelPresets: [], charName: "",
  });
});

test("聊天分气泡按已有规则保护翻译、数字与省略号", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  assert.deepEqual(splitTextIntoBubbles("先等……再走。晚安！"), ["先等……再走。", "晚安！"]);
  assert.deepEqual(splitTextIntoBubbles("English.[[tr:中文！]] Next."), ["English.", "[[tr:中文！]] Next."]);
  assert.deepEqual(splitTextIntoBubbles("值是 3.14。下一句"), ["值是 3.14。", "下一句"]);
});

test("超过五段或 120 个 Unicode 字符的回复仍是一个气泡", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  for (const text of ["一。二。三。四。五。六。", "🌸".repeat(120) + "。", "  "]) {
    assert.deepEqual(splitTextIntoBubbles(text), [text]);
  }
});

test("旧聊天记录恢复停止状态和文件卡片，保留原始字段默认值", () => {
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const message = hydrateHistoryMessage({
    id: "legacy", role: "echo", status: "streaming", at: 1234,
    text: "文件在这里\n[[echo:file:test.md]]\n```md\n正文\n```",
  });
  assert.deepEqual({
    id: message.id, status: message.status, at: message.at, text: message.text, card: message.card,
  }, {
    id: "legacy", status: "stopped", at: 1234, text: "文件在这里",
    card: { type: "file", fileId: "h-legacy", kind: "preset", name: "test.md", preview: "正文", content: "正文" },
  });
  const user = hydrateHistoryMessage({ role: "user", text: "[[echo:call]]" });
  assert.ok(user.id);
  assert.equal(user.status, "done");
  assert.equal(user.text, "[[echo:call]]");
});

test("历史消息优先使用落盘卡片并按原有规则读取通话与用量", () => {
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const card = { type: "translate", source: "hello", target: "你好" };
  const turns = [{ role: "user", text: "你好" }];
  const usage = { in: 8, out: 12 };
  const message = hydrateHistoryMessage({
    role: "echo", text: null, card, usage,
    call: { turns, dur: "12", dir: "unknown", missed: 1 },
  });
  assert.equal(message.text, "");
  assert.equal(message.card, card);
  assert.equal(message.usage, usage);
  assert.deepEqual(message.call, { turns, dur: 12, dir: "out", missed: true });
  assert.equal(hydrateHistoryMessage({ role: "echo", usage: { in: "8" }, call: { turns: null } }).usage, undefined);
  assert.equal(hydrateHistoryMessage({ role: "echo", call: { turns: null } }).call, undefined);
});
