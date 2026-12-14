const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
require("./test-character-names.cjs");
require("./test-erbian.cjs");

function loadTypeScript(file, globals, requireModule) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  new Function("exports", "require", ...Object.keys(globals), outputText)(exports, requireModule, ...Object.values(globals));
  return exports;
}

function loadModule(name, globals = {}) {
  return loadTypeScript(path.join(__dirname, "..", "lib", name + ".ts"), globals, (specifier) => {
    if (specifier === "postcss" || specifier === "postcss-selector-parser") return require(specifier);
    assert.match(specifier, /^\.\/[a-z-]+$/);
    return loadModule(specifier.slice(2));
  });
}

function mountTheme(script, state, beauty) {
  const values = { "echo-pwa-state-v3": state, "echo-beauty-v1": beauty };
  const classes = new Set();
  const root = { classList: {
    add: (...args) => args.forEach(name => classes.add(name)),
    contains: name => classes.has(name),
    toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
  }, style: {} };
  const document = Object.assign(new EventTarget(), {
    documentElement: root, hidden: false, querySelector: () => meta,
  });
  const window = new EventTarget();
  const meta = { setAttribute(name, value) { this[name] = value; } };
  vm.runInNewContext(script, {
    localStorage: {
      getItem(key) {
        assert.ok(Object.hasOwn(values, key), key);
        const value = values[key];
        if (value instanceof Error) throw value;
        return value ?? null;
      },
    },
    document, window,
  });
  return { classes: [...classes], document, window, root, meta };
}

test("触感走 iOS 原生开关或 8 ms 震动，尊重用户开关和手势", () => {
  const calls = [];
  const label = { dataset: { echoHaptic: "on" }, click: () => calls.push("switch") };
  const navigator = {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Version/18.6",
    userActivation: { isActive: true },
    vibrate: duration => { calls.push(duration); return true; },
  };
  const { haptic, usesSwitchHaptics } = loadModule("haptic", {
    document: { querySelector: () => label }, navigator,
  });
  assert.equal(usesSwitchHaptics(), true);
  assert.equal(haptic(), true);
  navigator.userActivation.isActive = false;
  assert.equal(haptic(), false);
  navigator.userActivation.isActive = true;
  label.dataset.echoHaptic = "off";
  assert.equal(haptic(), false);
  navigator.userAgent = "Mozilla/5.0 (Linux; Android 15) Chrome/141.0";
  assert.equal(haptic(), false);
  label.dataset.echoHaptic = "on";
  assert.equal(usesSwitchHaptics(), false);
  assert.equal(haptic(), true);
  assert.deepEqual(calls, ["switch", 8]);
});

test("弱网兜底后，相同设置即使字段顺序不同仍相等，角色名和桌面顺序有改动时能识别", () => {
  const { preferenceSignature } = loadModule("browser-preferences");
  const local = { charName: "小舟", desktop: { items: ["聊天", "收藏"], blur: 2 } };
  const remote = { desktop: { blur: 2, items: ["聊天", "收藏"] }, charName: "小舟" };
  assert.equal(preferenceSignature(local), preferenceSignature(remote));
  assert.notEqual(preferenceSignature(local), preferenceSignature({ ...remote, charName: "舟舟" }));
  remote.desktop.items.reverse();
  assert.notEqual(preferenceSignature(local), preferenceSignature(remote));
});

test("心声纸条直接静态编译并渲染自定义纸条，展开不等待异步", () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const style = { css: ".iv-note { color: black }", html: "" };
  const compiled = { css: style.css };
  const examined = [];
  const { default: InnerVoiceNote } = loadTypeScript(
    path.join(__dirname, "../components/chat/InnerVoiceNote.tsx"), {}, name => {
      if (name === "@/lib/beauty") return { useBeauty: () => ({ b: { innerVoiceStyle: style } }) };
      if (name === "@/lib/inner-voice-template") return {
        compileInnerVoiceStyle: input => { examined.push(input); return compiled; },
      };
      if (name === "@/components/Icons") return { IconChevron: () => null };
      if (name === "./StyledInnerVoicePaper") return ({ text, compiled: input }) => {
        assert.equal(input, compiled);
        return React.createElement("em", null, text);
      };
      return require(name);
    },
  );
  const note = expanded => renderToStaticMarkup(React.createElement(InnerVoiceNote, { text: "纸条", expanded }));
  assert.match(note(false), /<details class="ec-inner-voice">.*<em>纸条<\/em><\/details>/);
  assert.match(note(true), /<details class="ec-inner-voice" open="">.*<em>纸条<\/em><\/details>/);
  assert.deepEqual(examined, [style, style]);
  const { compileInnerVoiceStyle } = loadModule("inner-voice-template");
  assert.equal(compileInnerVoiceStyle(style), compileInnerVoiceStyle(style));
});

test("聊天小组件的四种样式只接受各自尺寸，并清理无效绑定和已读游标", () => {
  const { newWidget, cleanHomeItems } = loadModule("beauty-data");
  const { cleanChatWidget } = loadModule("chat-widget");
  for (const [style, size] of [["a", "m"], ["b", "m"], ["c", "s"], ["d", "s"]]) {
    const chat = { style, windowId: "w2", showMessages: false, lastSeen: { id: "echo-5", at: 500, windowId: "w2" } };
    const widget = newWidget("chat", "l", chat);
    assert.equal(widget.size, size);
    assert.deepEqual(widget.chat, chat);
    const [restored] = cleanHomeItems([{ ...widget, size: "l", bg: "solid", page: 2 }]);
    assert.equal(restored.size, size);
    assert.equal(restored.bg, "glass");
    assert.equal(restored.page, 2);
    assert.deepEqual(restored.chat, chat);
  }
  assert.deepEqual(cleanChatWidget({ style: "analog", windowId: "/chat", showMessages: "false", lastSeen: { id: "", at: -1, windowId: "w1" } }),
    { style: "a", windowId: null, showMessages: true });
  assert.equal(cleanChatWidget({ windowId: "w2", lastSeen: { id: "echo-5", at: 500, windowId: "w1" } }).lastSeen, undefined);
});

test("加上聊天小组件后旧桌面、文件夹、预设及 TA 状态组件继续可读", () => {
  const { defaultBeauty, migrateBeauty, newWidget } = loadModule("beauty-data");
  const legacy = defaultBeauty();
  legacy.items.push({ id: "w-old-echo", kind: "w", type: "echo", size: "s", bg: "solid", color: "#ffe3ea" });
  legacy.desktop.presets.push({ id: "preset-old", name: "旧桌面", tint: legacy.desktop.tint, folders: legacy.desktop.folders, icons: {},
    items: legacy.items, removed: legacy.removed });
  const before = migrateBeauty(legacy);
  assert.equal(before.items.find((item) => item.id === "w-old-echo").type, "echo");
  assert.ok(!before.items.some((item) => item.type === "chat"));
  const widget = newWidget("chat", "s", { style: "d", windowId: null, showMessages: false });
  const after = migrateBeauty({ ...legacy, items: [...legacy.items, widget] });
  assert.deepEqual(after.items.slice(0, -1), before.items);
  assert.deepEqual(after.items.at(-1).chat, widget.chat);
  assert.deepEqual(after.desktop, before.desktop);
});

test("聊天小组件只累计绑定窗口中游标后的 TA 消息", () => {
  const { chatWidgetUnread, seenChatMessage, chatWidgetTime } = loadModule("chat-widget");
  const messages = [
    { id: "old", role: "echo", at: 9 },
    { id: "seen", role: "echo", at: 10 },
    { id: "mine", role: "user", at: 11 },
    { id: "same-time", role: "echo", at: 10, status: "done" },
    { id: "stream", role: "echo", at: 12, status: "streaming" },
    { id: "error", role: "echo", at: 13, status: "error" },
    { id: "last", role: "echo", at: 14, status: "stopped" },
  ];
  const cursor = { id: "seen", at: 10, windowId: "w1" };
  assert.equal(chatWidgetUnread(messages, "w1", cursor), 2);
  assert.equal(chatWidgetUnread(messages.filter(({ id }) => id !== cursor.id), "w1", cursor), 1);
  assert.equal(chatWidgetUnread(messages, "w2", cursor), 4);
  assert.equal(chatWidgetUnread(messages, "w1", seenChatMessage(messages, "w1")), 0);
  assert.equal(seenChatMessage(messages.filter(({ role }) => role === "user"), "w1"), undefined);
  const now = new Date(2026, 11, 2, 9, 8, 30);
  assert.equal(chatWidgetTime(now.getTime() - 59_999, now), "now");
  assert.equal(chatWidgetTime(now.getTime() - 60_000, now), "09:07");
  assert.equal(chatWidgetTime(+new Date(2026, 11, 1, 23, 59), now), "Yesterday");
  assert.equal(chatWidgetTime(+new Date(2026, 10, 30, 23, 59), now), "11/30");
});

test("主动消息按读过的正文或发送详情消角标，重开后只计剩余消息", () => {
  const storage = new Map();
  const localStorage = {
    get length() { return storage.size; }, key: i => [...storage.keys()][i],
    setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
  };
  const open = () => loadModule("proactive-read", { localStorage });
  const receipts = open(), { unreadProactive, markProactiveRead } = receipts;
  const sent = at => ({ at, kind: "sent", message: "同一段文字" });
  const log = [sent(300), { at: 200, kind: "skipped", message: "" }, sent(100)];
  assert.equal(unreadProactive(log), 2);
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const message = hydrateHistoryMessage({ id: "sent", at: 123, role: "echo", via: "codex", proactive: true });
  assert.equal(message.proactive, true);
  assert.equal(hydrateHistoryMessage({ id: "ordinary", role: "echo", via: "codex" }).proactive, undefined);
  const row = {}, document = { hidden: false };
  let notify, cleanup;
  class Observer {
    constructor(callback) { notify = callback; }
    observe(target) { assert.equal(target, row); }
    disconnect() {}
  }
  const { ProactiveReadMarker } = loadTypeScript(path.join(__dirname, "../components/ProactiveReadMarker.tsx"),
    { document, IntersectionObserver: Observer }, name => {
      if (name === "react") return { useRef: () => ({ current: { parentElement: row } }), useEffect: effect => { cleanup = effect(); } };
      if (name === "@/lib/page-visibility") return { whilePageVisible: start => start() };
      if (name === "@/lib/proactive-read") return receipts;
      return require(name);
    });
  ProactiveReadMarker({ source: "chat", at: message.at });
  notify([{ isIntersecting: false }]);
  document.hidden = true;
  notify([{ isIntersecting: true }]);
  assert.equal(unreadProactive(log), 2);
  document.hidden = false;
  notify([{ isIntersecting: true }]);
  cleanup();
  assert.equal(unreadProactive(log), 1);
  markProactiveRead("log", 300);
  assert.equal(open().unreadProactive(log), 0);
  assert.equal(open().unreadProactive([sent(500), ...log]), 1);
});

test("推送和主动消息请求都带 JSON 请求头，没正文的发 {}", async (t) => {
  const { api } = loadModule("api");
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const subscription = { endpoint: "https://push.example/sub", keys: { p256dh: "a", auth: "b" } };
  for (const [send, route, method, body] of [
    [() => api.subscribePush(subscription), "/api/push/subscribe", "POST", { subscription }],
    [() => api.unsubscribePush(subscription.endpoint), "/api/push/unsubscribe", "POST", { endpoint: subscription.endpoint }],
    [() => api.pushPresence(false), "/api/push/presence", "POST", { visible: false }],
    [() => api.updateProactive({ enabled: true }), "/api/proactive/settings", "PUT", { enabled: true }],
    [api.testPush, "/api/push/test", "POST", undefined],
    [api.runProactive, "/api/proactive/run", "POST", undefined],
  ]) {
    await send();
    const [url, options] = fetch.mock.calls.at(-1).arguments;
    assert.ok(url.endsWith(route));
    assert.equal(options.method, method);
    // 没正文的也带 {}：空 POST 经 Vercel/隧道后没有 Content-Type，后端会回 415
    assert.equal(options.headers.get("content-type"), "application/json");
    assert.equal(options.body, body ? JSON.stringify(body) : "{}");
  }
});

test("DOCX 导入识别 Word 标题、加粗标题与括号标题，作者说明默认关闭", async () => {
  // Node 没有 DOMParser，用与下方实际 DOCX 对应的 Word XML 节点测试浏览器读取逻辑。
  const node = (localName, children = [], textContent = children.map((n) => n.textContent).join(""), val = null) => ({
    localName, textContent,
    getAttributeNS: () => val,
    getElementsByTagNameNS: (ns, name) => children.flatMap((child) => [
      ...(name === "*" || child.localName === name ? [child] : []), ...child.getElementsByTagNameNS(ns, name),
    ]),
  });
  const paragraph = (text, { style, bold } = {}) => node("p", [
    ...(style ? [node("pPr", [node("pStyle", [], "", style)])] : []),
    node("r", [...(bold ? [node("rPr", [node("b")])] : []), node("t", [], text)]),
  ]);
  const long = "人物原文".repeat(3000);
  const paragraphs = [
    paragraph("小森林", { style: "Heading1" }),
    paragraph("食用指南", { style: "Heading2" }), paragraph("阅读前请注意。"),
    paragraph("角色设定", { bold: true }), paragraph(long),
    paragraph("【场景】"), paragraph("深秋。"),
    paragraph("【禁】二改二传"), paragraph("她走进森林。"),
  ];
  const { markdownToDocx } = loadModule("docx");
  const { parseWorldbookFile } = loadModule("worldbook", { DOMParser: class {
    parseFromString(xml, type) {
      assert.equal(type, "application/xml");
      assert.match(xml, /w:pStyle w:val="Heading2"/);
      assert.match(xml, /<w:b\/><\/w:rPr><w:t[^>]*>角色设定<\/w:t>/);
      assert.ok(xml.includes(long));
      return node("document", paragraphs);
    }
  } });
  const docx = markdownToDocx([
    "# 小森林", "## 食用指南", "阅读前请注意。", "**角色设定**", long, "【场景】", "深秋。", "【禁】二改二传", "她走进森林。",
  ].join("\n"));
  const book = await parseWorldbookFile(new File([docx], "原名.docx", { type: docx.type }));
  assert.equal(book.title, "小森林");
  assert.equal(book.format, "DOCX");
  assert.ok(book.sectioned);
  assert.deepEqual(book.entries.map((e) => [e.title, e.enabled, e.authorNote]), [
    ["食用指南", false, true], ["角色设定", true, undefined], ["场景", true, undefined],
    ["【禁】二改二传", false, true], ["", true, undefined],
  ]);
  assert.ok(book.entries.every((e) => e.constant && !e.keys.length));
  assert.equal(book.entries[1].content, long);
  assert.equal(book.entries.at(-1).content, "她走进森林。");
});

test("TXT 和 Markdown 共用标题拆分，说明保留且标为默认关闭", async () => {
  const { parseWorldbookFile } = loadModule("worldbook");
  const content = "# 书名\r\n## **免责声明**\r\n一行声明。\r\n### 补充\r\n另一行。\r\n## 角色\r\n主角是她。\r\n【更新日志】\r\n更新了设定。\r\n__地点__\r\n森林。";
  for (const [extension, format] of [["txt", "TXT"], ["md", "MD"]]) {
    const book = await parseWorldbookFile(new File([content], `测试.${extension}`));
    assert.equal(book.format, format);
    assert.equal(book.title, "书名");
    assert.deepEqual(book.entries.map((e) => [e.title, e.enabled]), [
      ["免责声明", false], ["补充", false], ["角色", true], ["更新日志", false], ["地点", true],
    ]);
    assert.ok(book.entries.every((e) => e.constant && !e.keys.length));
  }
});

test("世界书使用量标签展示全部、截断和超限未注入", () => {
  const { worldbookInjectionLabel } = loadModule("tokens");
  assert.equal(worldbookInjectionLabel({ status: "all", injectedTokens: 108 }), "全部（108 token）");
  assert.equal(worldbookInjectionLabel({ status: "partial", injectedTokens: 42, totalTokens: 90 }), "截断（42/90 token）");
  assert.equal(worldbookInjectionLabel({ status: "over_limit" }), "未注入（超上限）");
});

test("首屏使用旧存储 key 与主题、字体类名", () => {
  const { earlyThemeScript } = loadModule("browser-preferences");
  assert.deepEqual(mountTheme(earlyThemeScript, '{"theme":"dark"}', '{"theme":"real","font":"song"}').classes, ["dark", "th-real", "f-song"]);
  assert.deepEqual(mountTheme(earlyThemeScript, null, '{"font":"song","songOrig":true}').classes, ["th-glass", "f-ipa"]);
  assert.deepEqual(mountTheme(earlyThemeScript, '{"theme":"light"}', null).classes, ["th-glass"]);
});

test("首屏的两次读取分别处理错误", () => {
  const { earlyThemeScript } = loadModule("browser-preferences");
  assert.deepEqual(mountTheme(earlyThemeScript, "{broken", '{"theme":"real"}').classes, ["th-real"]);
  assert.deepEqual(mountTheme(earlyThemeScript, '{"theme":"dark"}', new Error("denied")).classes, ["dark"]);
});

test("主题在 React 和样式加载前就设置画布颜色，恢复页面时沿用当前选择", () => {
  const { earlyThemeScript, THEME_COLORS } = loadModule("browser-preferences");
  for (const theme of ["light", "dark"]) {
    const { document, window, root, meta } = mountTheme(earlyThemeScript, JSON.stringify({ theme }), null);
    assert.equal(root.style.colorScheme, theme);
    assert.equal(root.style.backgroundColor, THEME_COLORS[theme]);
    assert.equal(meta.content, THEME_COLORS[theme]);
    for (const [target, type] of [[window, "pageshow"], [document, "visibilitychange"]]) {
      root.style.colorScheme = "";
      root.classList.toggle("dark", theme === "light");
      target.dispatchEvent(new Event(type));
      assert.equal(root.style.colorScheme, theme);
      assert.equal(root.classList.contains("dark"), theme === "dark");
    }
  }
  assert.equal(mountTheme(earlyThemeScript, new Error("denied"), null).root.style.colorScheme, "light");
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
  temperature: null,
};

test("启动同步读取头像并保留缺省字段的本地值", () => {
  const { hydrateSettings } = loadModule("settings-sync");
  assert.deepEqual(hydrateSettings(settings, {
    apiMode: "codex", model: "current", models: ["current"], mute: false,
    avatarMe: "server", quietThink: false, splitBubbles: false, modelPresets: null,
  }), {
    ...settings, apiKey: "", apiMode: "codex", model: "current", models: ["current"],
    mute: false, avatarMe: "server", avatarEcho: undefined, showStatusBar: undefined, defaultHand: undefined,
    codexEnabled: undefined, claudeEnabled: undefined, tools: undefined,
  });
  assert.equal(hydrateSettings(settings, { translateShow: "below" }).translateShow, "below");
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
  assert.deepEqual(splitTextIntoBubbles("English.[[tr:中文！]] Next.[[tr:下一句。]]"), ["English.[[tr:中文！]]", "Next.[[tr:下一句。]]"]);
  assert.deepEqual(splitTextIntoBubbles("值是 3.14。下一句"), ["值是 3.14。", "下一句"]);
});

test("同一行共用译文的外语保留原文区间，已有语音继续使用存下的下标", () => {
  const { splitTextIntoBubbles, messageBubbleParts, removeBubbleParts } = loadModule("chat-presentation");
  const first = "怯えないで、私の可愛いlilith。";
  const second = "痛くはしませんから……ただ、少しだけ熱くて、気持ちよくなるかもしれませんよ。";
  const tr = "[[tr:别害怕，我可爱的lilith。不会弄痛你的……只是，可能会有一点点发热、变得很舒服哦。]]";
  const pair = first + second + tr;
  assert.deepEqual(splitTextIntoBubbles(pair), [pair]);
  const mixed = "看这里。再听听！" + pair + "好了。";
  assert.deepEqual(splitTextIntoBubbles(mixed), ["看这里。", "再听听！", pair, "好了。"]);
  assert.equal(removeBubbleParts(mixed, [2]), "看这里。再听听！好了。");
  const own = first + "[[tr:别怕。]]";
  assert.deepEqual(splitTextIntoBubbles(own + second + tr), [own, second + tr]);
  assert.deepEqual(splitTextIntoBubbles(first + "\n" + second + tr), [first, second + tr]);
  const legacy = { role: "echo", text: pair, voiceParts: [first, second + tr], voices: { 1: {} } };
  assert.deepEqual(messageBubbleParts(legacy, true), legacy.voiceParts);
  assert.equal(removeBubbleParts(pair, [0], messageBubbleParts(legacy, false)), second + tr);
  const spaced = "Wait.  Please! [[tr:等一等！]]";
  assert.deepEqual(splitTextIntoBubbles(spaced + " 好。"), [spaced, "好。"]);
});

test("流式外语先成组，译文补全时气泡保持原位，未翻译的外语收尾后分句", () => {
  const { messageBubbleParts } = loadModule("chat-presentation");
  const { splitTr } = loadModule("echo-actions");
  const english = "Wait. Stay!";
  for (const text of [english, "大丈夫だよ。待っていて。"]) {
    const pair = text + "[[tr:等一等。]]";
    for (let end = 1; end <= pair.length; end++) {
      const prefix = pair.slice(0, end);
      const parts = messageBubbleParts({ role: "echo", text: "听听。" + prefix, status: "streaming" }, true);
      assert.deepEqual(parts, ["听听。", prefix.trimEnd()]);
      if (prefix.includes("[[tr:")) assert.equal(splitTr(parts[1]).text, text);
    }
    assert.deepEqual(messageBubbleParts({ role: "echo", text: pair, status: "done" }, true), [pair]);
  }
  assert.deepEqual(messageBubbleParts({ role: "echo", text: english, status: "done" }, true), ["Wait.", "Stay!"]);
});

for (const pair of [
  "「大丈夫だよ。」[[tr:「没关系哦。」]]",
  '"大丈夫だよ。"[[tr:没关系哦。]]',
  '"Wait!"[[tr:等等！]]',
  "本当に！？[[tr:真的吗！？]]",
  "Wait?! Stay![[tr:等等？！别走！]]",
  "Miss you! ❤️[[tr:想你！❤️]]",
]) {
  test("译文与整句同组，逐字输出也保持同一气泡：" + pair, () => {
    const { splitTextIntoBubbles } = loadModule("chat-presentation");
    for (let end = 1; end <= pair.length; end++) {
      const prefix = pair.slice(0, end);
      assert.deepEqual(splitTextIntoBubbles("听听。" + prefix, true), ["听听。", prefix.trimEnd()]);
    }
    assert.deepEqual(splitTextIntoBubbles(pair), [pair]);
  });
}

test("句末收进闭合符号，句间表情也能与前后外语共用译文", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  assert.deepEqual(splitTextIntoBubbles('("Wait?!") Stay!'), ['("Wait?!")', "Stay!"]);
  assert.deepEqual(splitTextIntoBubbles('(Wait?!") Stay!'), ['(Wait?!', '") Stay!']);
  const pair = "Wait! ❤️！ Stay![[tr:等等！别走！]]";
  assert.deepEqual(splitTextIntoBubbles("先听。" + pair), ["先听。", pair]);
  assert.deepEqual(splitTextIntoBubbles("真好！？下一句。"), ["真好！？", "下一句。"]);
});

test("句末直引号按本句配对，词内撇号保留", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  assert.deepEqual(splitTextIntoBubbles('她说。"Wait!"[[tr:等等！]]'), ["她说。", '"Wait!"[[tr:等等！]]']);
  assert.deepEqual(splitTextIntoBubbles('别怕。"大丈夫だよ。"[[tr:没关系哦。]]'), ["别怕。", '"大丈夫だよ。"[[tr:没关系哦。]]']);
  assert.deepEqual(splitTextIntoBubbles('你好！"哈哈"下一句。'), ["你好！", '"哈哈"下一句。']);
  assert.deepEqual(splitTextIntoBubbles("好的。'真的吗？'"), ["好的。", "'真的吗？'"]);
  assert.deepEqual(splitTextIntoBubbles('"Wait!" 她说。'), ['"Wait!"', "她说。"]);
  assert.deepEqual(splitTextIntoBubbles("I don't.'It's fine!'"), ["I don't.", "'It's fine!'"]);
});

test("流式外语后暂收未写完的中文，中文句末到达后分开", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  assert.deepEqual(splitTextIntoBubbles("Wait! 等我", true), ["Wait! 等我"]);
  assert.deepEqual(splitTextIntoBubbles("Wait! 等我。", true), ["Wait!", "等我。"]);
  assert.deepEqual(splitTextIntoBubbles("Wait! 等我"), ["Wait!", "等我"]);
});

test("句子再多也拆开，只有超长整段和代码保持一个气泡", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  assert.deepEqual(splitTextIntoBubbles("一。二。三。四。五。六。"), ["一。", "二。", "三。", "四。", "五。", "六。"]);
  assert.deepEqual(splitTextIntoBubbles("真气着了?\n\n不写报告了\n快四点了都"), ["真气着了?", "不写报告了", "快四点了都"]);
  const long = "🌸".repeat(120) + "。";
  assert.deepEqual(splitTextIntoBubbles("短的一句\n" + long), ["短的一句", long]);
  for (const text of [long, "  ", "```js\nx()\n```"]) {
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

test("心声 CSS 的选择器逐项限定在纸条内，过滤危险声明和全局规则", () => {
  const { scopeInnerVoiceCss } = loadModule("inner-voice-template");
  const css = scopeInnerVoiceCss(String.raw`
    @import url("other.css");
    @font-face { font-family: other; src: url("other.woff2"); }
    :root, .letter > p, .iv-note > strong {
      color: #543;
      background-image: url("j\61vascript:alert(1)");
      width: expre\73 sion(alert(1));
      b\65havior: url("other.htc");
      user-select: none;
    }
    .iv-note + .outside, :scope ~ body, :root || td { display: none; }
    @media (min-width: 320px) {
      @supports (display: grid) {
        p, a:is(.first, .second) { display: grid; }
      }
    }
  `);
  assert.equal(css, [
    ".iv-note,.iv-note .letter>p,.iv-note>strong{color:#543;}",
    "@media (min-width: 320px){@supports (display: grid){.iv-note p,.iv-note a:is(.first,.second){display:grid;}}}",
  ].join("\n"));
  assert.equal(scopeInnerVoiceCss(css), css);
  assert.equal(scopeInnerVoiceCss("p { broken"), "");
});

test("心声 HTML 只保留安全节点、属性与链接，内嵌样式也限定作用域", () => {
  const { compileInnerVoiceTemplate } = loadModule("inner-voice-template");
  // 这些节点对应浏览器解析后的 template.content，链接实体在此时已解码。
  const text = (textContent) => ({ nodeType: 3, textContent });
  const tag = (localName, attrs = {}, childNodes = [], namespaceURI = "http://www.w3.org/1999/xhtml") => ({
    nodeType: 1, localName, namespaceURI, childNodes,
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    textContent: childNodes.map((node) => node.textContent).join(""),
  });
  const template = compileInnerVoiceTemplate({ childNodes: [
    tag("style", { onload: "bad()" }, [text('@import "other.css"; p { color: #678; }')]),
    ...["script", "iframe", "object", "embed", "form", "template"].map((name) => tag(name, {}, [text("不显示")])),
    tag("svg", {}, [tag("script", {}, [text("不显示")])], "http://www.w3.org/2000/svg"),
    tag("article", { class: 'letter" x="1', onclick: "bad()", onmouseover: "bad()", id: "app" }, [
      tag("header", { title: "{{name}}" }, [text("{{name}} · {{time}}")]),
      tag("a", { href: "JaVaScript:bad()" }, [text("链接一")]),
      tag("a", { href: "java\tscript:bad()" }, [text("链接二")]),
      tag("a", { href: "https://example.invalid/?x=1&y=2", target: "app" }, [text("链接三")]),
      tag("img", { src: "javascript:bad()", onerror: "bad()", srcset: "other.jpg", alt: "插图" }),
      tag("div", { style: 'color:#654;background-image:url("javascript:bad()");' }, [text("{{content}}")]),
    ]),
  ] });
  assert.equal(template.css, ".iv-note p{color:#678;}");
  assert.equal(template.source, '<style>\n.iv-note p{color:#678;}\n</style>\n' +
    '<article class="letter&quot; x=&quot;1"><header title="{{name}}">{{name}} · {{time}}</header>' +
    '<a>链接一</a><a>链接二</a><a href="https://example.invalid/?x=1&amp;y=2">链接三</a>' +
    '<img alt="插图"><div style="color:#654;">{{content}}</div></article>');
  assert.equal(compileInnerVoiceTemplate({ childNodes: [tag("script", {}, [text("{{content}}")])] }), undefined);
});

test("心声占位符只填文字位置，正文转义后按段落排版", () => {
  const { compileInnerVoiceTemplate } = loadModule("inner-voice-template");
  const template = compileInnerVoiceTemplate({ childNodes: [{ nodeType: 3, textContent: "{{name}} {{time}}\n{{content}}" }] });
  assert.equal(template.render({
    text: '<img src=x onerror=bad()> & "引号"\r\n换行\r\n \r\n</style><script>bad()</script> {{time}}',
    name: '<b>角色</b>', time: "'21:08'",
  }), "&lt;b&gt;角色&lt;/b&gt; &#39;21:08&#39;\n" +
    "<p>&lt;img src=x onerror=bad()&gt; &amp; &quot;引号&quot;<br>换行</p>" +
    "<p>&lt;/style&gt;&lt;script&gt;bad()&lt;/script&gt; {{time}}</p>");
});

test("旧美化备份可以省略纸条样式，恢复默认与保存源代码使用同一设置形状", () => {
  const { DEFAULT_INNER_VOICE_STYLE, readInnerVoiceStyle } = loadModule("inner-voice-style");
  assert.equal(readInnerVoiceStyle(undefined), undefined);
  assert.deepEqual(readInnerVoiceStyle({ ...DEFAULT_INNER_VOICE_STYLE }), { css: "", html: "" });
  const custom = { css: ".iv-note{color:teal}", html: "<div>{{content}}</div>" };
  assert.deepEqual(readInnerVoiceStyle(JSON.parse(JSON.stringify(custom))), custom);
  assert.equal(readInnerVoiceStyle({ css: "\0".repeat(40_000) }), undefined);
});

function loadWorker(overrides = {}) {
  const handlers = new Map();
  const origin = "https://echo.example";
  const context = vm.createContext({
    URL,
    location: { origin },
    ...overrides,
    self: {
      location: { origin },
      addEventListener(type, handler) { handlers.set(type, handler); },
      ...overrides.self,
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "sw.js"), "utf8"), context);
  return {
    cache: vm.runInContext("CACHE", context),
    dispatch(type, event = {}) {
      const promises = [];
      handlers.get(type)({ waitUntil: (promise) => promises.push(promise), ...event });
      return Promise.all(promises);
    },
  };
}

test("Worker 保持离线壳、缓存更新和私有 API 绕过规则", async () => {
  const keysRemoved = [];
  const forwarded = [];
  const response = new Response(null, { status: 204 });
  let current;
  const stored = new Map();
  const fetched = [];
  let claimed = 0;
  let skipped = 0;
  const html = '<script src="/_next/static/chunks/main-abc.js"></script>';
  const worker = loadWorker({
    async fetch(input, init) {
      const url = typeof input === "string" ? input : input.href || input.url;
      if (url.startsWith("https://echo.example/eapi/")) {
        forwarded.push({ url, method: init.method, body: init.body && new TextDecoder().decode(init.body) });
        return response;
      }
      fetched.push(url);
      if (url === "/tokens") throw new TypeError("offline"); // 单个页面失败不影响安装
      if (url.startsWith("/_next/static/")) return new Response("js", { headers: { "content-type": "text/javascript" } });
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
    caches: {
      async open(key) {
        current = key;
        return {
          async put(req, res) { stored.set(typeof req === "string" ? req : new URL(req.url).pathname, res); },
          async match(req) { return stored.get(typeof req === "string" ? req : new URL(req.url).pathname); },
          async add(pathname) { stored.set(pathname, new Response("asset")); },
        };
      },
      async keys() { return ["echo-v1", "echo-v41", current, current + "-music-covers"]; },
      async delete(key) { keysRemoved.push(key); },
    },
    Request: class { constructor(url) { this.url = url; } },
    self: { async skipWaiting() { skipped++; }, clients: { async claim() { claimed++; } } },
  });
  await worker.dispatch("install");
  await worker.dispatch("activate");
  assert.match(worker.cache, /^echo-v[1-9]\d*$/);
  assert.equal(current, worker.cache);
  for (const page of ["/", "/chat", "/music", "/mail", "/keychain", "/server", "/lehui", "/settings"]) assert.ok(stored.has(page), page);
  assert.ok(!stored.has("/tokens"));
  assert.ok(stored.has("/_next/static/chunks/main-abc.js"), "页面引用的代码一起存");
  for (const asset of ["/manifest.webmanifest", "/wallpapers/desktop.jpg", "/fonts/oswald-digits.woff2"]) assert.ok(stored.has(asset), asset);
  assert.deepEqual(keysRemoved, ["echo-v1", "echo-v41"]);
  assert.equal(skipped, 1);
  assert.equal(claimed, 1);
  for (const [method, pathname] of [
    ["GET", "/api/chat/history?since=w1.e.2"], ["GET", "/api/lehui/worlds"], ["GET", "/api/prompt-presets"], ["GET", "/api/keychain"], ["POST", "/api/keychain/relay/balance"],
    ["GET", "/eapi/chat/history"], ["GET", "/eapi/mail?summary=1"], ["GET", "/eapi/music/user/playlist"],
  ]) {
    let responded;
    const url = "https://echo.example" + pathname;
    const body = method === "POST" ? '{"fixture":true}' : undefined;
    await worker.dispatch("fetch", {
      request: new Request(url, { method, mode: "cors", body }),
      respondWith(promise) { responded = promise; },
    });
    if (pathname.startsWith("/eapi/")) {
      assert.equal(responded, undefined, pathname);
    } else {
      assert.equal(await responded, response, pathname);
      assert.deepEqual(forwarded.pop(), { url: url.replace("/api/", "/eapi/"), method, body });
    }
  }
  assert.ok(![...stored.keys()].some(key => /^\/(?:e)?api\//.test(key)), "接口响应不进缓存");
});

test("Worker 遇到部署期间的字体 404 时，下次仍能取回字体", async () => {
  const cached = new Map();
  let status = 404;
  let requests = 0;
  const worker = loadWorker({
    async fetch() { requests++; return new Response(null, { status }); },
    caches: {
      async match(req) { return cached.get(req.url); },
      async open() { return { async put(req, response) { cached.set(req.url, response); } }; },
    },
  });
  const request = { url: "https://echo.example/fonts/oswald-digits.woff2", method: "GET", mode: "cors" };
  async function loadFont() {
    let response;
    const writes = [];
    await worker.dispatch("fetch", {
      request,
      respondWith(promise) { response = promise; },
      waitUntil(promise) { writes.push(promise); },
    });
    const result = await response;
    await Promise.all(writes);
    return result.status;
  }

  assert.equal(await loadFont(), 404);
  status = 200;
  assert.equal(await loadFont(), 200);
  assert.equal(await loadFont(), 200);
  assert.equal(requests, 2);
});

test("Worker 推送沿用锁屏通知、角标和当前窗口导航", async () => {
  let notice;
  let badge;
  const navigation = [];
  const worker = loadWorker({
    self: {
      registration: { async showNotification(title, options) { notice = { title, ...options }; } },
      navigator: { async setAppBadge(value) { badge = value; } },
      clients: {
        async matchAll() {
          return [{
            url: "https://echo.example/settings",
            async navigate(url) { navigation.push(url); return { async focus() { navigation.push("focus"); } }; },
          }];
        },
      },
    },
  });
  await worker.dispatch("push", { data: { json: () => ({
    notification: { title: "Echo", body: "写完了", app_badge: 2, navigate: "/chat?from_push=1" },
    echo: { url: "https://external.example/ignore" },
  }) } });
  assert.equal(notice.title, "Echo");
  assert.equal(notice.body, "写完了");
  assert.equal(notice.data.url, "/chat?from_push=1");
  assert.equal(badge, 2);
  await worker.dispatch("push", { data: { json: () => ({
    app_badge: 0, notification: { title: "Echo", app_badge: 3, navigate: "/chat?from_push=1" },
  }) } });
  assert.equal(badge, 0);
  await worker.dispatch("notificationclick", { notification: { data: notice.data, close() {} } });
  assert.deepEqual(navigation, ["https://echo.example/chat?from_push=1", "focus"]);
  await worker.dispatch("push", { data: { json() { throw new SyntaxError("bad JSON"); } } });
  assert.equal(notice.title, "有新消息");
  assert.equal(notice.data.url, "/chat");
});

test("发布记录与界面公告共享当前版本的文案", () => {
  const { APP_VERSION, CHANGELOG } = loadModule("version");
  const { release } = loadModule("release");
  const [latest] = CHANGELOG;
  assert.equal(latest.version, APP_VERSION);
  assert.equal(release.title, latest.title);
  assert.deepEqual(release.changes, latest.items.map((item) => item.d));
  assert.ok(release.version.startsWith(latest.date.replaceAll("-", ".") + "."));
});

test("旧美化数据保留主题、移除记录、图标顺序与本地媒体", () => {
  const { migrateBeauty } = loadModule("beauty-data");
  const before = {
    v: 1, theme: "real", mat: "solid", accent: "#123456", icon: "#FAEFEF", iconA: 23, wA: 35,
    wp: "user", font: "song", savedAt: 1234, removed: ["settings", "beauty"],
    items: [
      { id: "photo-old", kind: "w", type: "photo", size: "s", bg: "image", img: "bg:old", photos: ["ph:old"], op: 33 },
      { id: "fav-old", kind: "app", app: "favorites" },
    ],
  };
  const after = migrateBeauty(before);
  const { items, ...fields } = before;
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(after[key], value, key);
  assert.deepEqual(after.items.slice(0, items.length), items);
  assert.equal(after.desktop.tint.color, "#FAEFEF");
  assert.equal(after.desktop.tint.opacity, 23);
  assert.equal(after.items.some((it) => it.app === "settings" || it.app === "album"), false);
  assert.deepEqual(migrateBeauty(after), after);
});

test("桌面染色字段逐个迁移并限制数值", () => {
  const { migrateBeauty } = loadModule("beauty-data");
  const d = migrateBeauty({ desktop: { tint: {
    color: "#8e9fb8", strength: 220, opacity: -2, solid: true, highlights: false, photos: false,
    wallpaperBlur: false, wallpaperBlurPx: 36, wallpaperTint: false, reduceTransparency: true,
  } } }).desktop.tint;
  assert.deepEqual(d, {
    color: "#8E9FB8", strength: 100, opacity: 0, solid: true, highlights: false, photos: false,
    wallpaperBlur: false, wallpaperBlurPx: 30, wallpaperTint: false, reduceTransparency: true,
  });
  const { cleanTint } = loadModule("desktop");
  assert.equal(cleanTint({ color: "url(x)", opacity: "10" }).opacity, 62);
  assert.equal(cleanTint({ color: "url(x)" }).color, "#A8899A");
  assert.equal(cleanTint({ wallpaperBlurPx: -4 }).wallpaperBlurPx, 0);
  assert.equal(cleanTint({ wallpaperBlurPx: "10" }).wallpaperBlurPx, 7);
});

test("Dock 保留雾玫瑰的灰度，随主色和玻璃染色调节饱和度", () => {
  const { defaultTint } = loadModule("desktop");
  const { desktopColors } = loadModule("desktop-color");
  const { hsl2rgb } = loadModule("color");
  const tint = defaultTint();
  const readDock = (value) => {
    const match = value.match(/^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%(?: \/ ([\d.]+))?\)$/);
    assert.ok(match, value);
    return { hsl: match.slice(1, 4).map(Number), alpha: Number(match[4] ?? 1) };
  };
  const colors = desktopColors(tint);
  for (const [key, rgb, alpha] of [
    ["--ds-dock", [64, 60, 63], 0.34], ["--ds-dock-light", [104, 98, 102], 0.36],
    ["--ds-dock-solid", [64, 60, 63], 1],
  ]) {
    const dock = readDock(colors[key]);
    assert.equal(dock.alpha, alpha);
    hsl2rgb(dock.hsl).forEach((channel, index) => assert.ok(Math.abs(channel - rgb[index]) < 1));
  }
  const dock = (color, strength) => readDock(desktopColors({ ...tint, color, strength })["--ds-dock"]).hsl;
  assert.deepEqual(dock("#0000FF", 70), [240, 21, 24.3]);
  assert.deepEqual(dock("#00FF00", 0), [120, 0, 24.3]);
  assert.deepEqual(dock("#00FF00", 100), [120, 30, 24.3]);
  assert.equal(colors["--ds-wall-blur"], "7px");
  assert.equal(desktopColors({ ...tint, wallpaperBlurPx: 0 })["--ds-wall-blur"], "0px");
});

test("文件夹按顺序显示最多九个实际图标，含自定义图片和染色选项", () => {
  const React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
  const { APPS, APPIDS } = loadModule("beauty-data");
  const { FolderFace } = loadTypeScript(path.join(__dirname, "../components/home/DesktopIcons.tsx"), {}, name => {
    if (name === "@/lib/beauty") return { APPS };
    if (name === "@/lib/idb") return { useBlobUrl: key => key && "blob:" + key };
    if (name === "@/components/glass/Wall") return { GIcon: ({ n }) => React.createElement("svg", { "data-glyph": n }) };
    if (name === "@/components/server/ServerVisuals" || name === "@/lib/desktop-images") return {};
    if (name === "@/lib/desktop") return loadModule("desktop");
    return require(name);
  });
  const apps = APPIDS.map(app => ({ id: app, app }));
  const icons = { chat: { image: "chat", followTint: false }, files: { image: "files" } };
  const render = apps => renderToStaticMarkup(React.createElement(FolderFace, { apps, icons }));
  const markup = render(apps);
  assert.equal((markup.match(/desk-mini-icon/g) || []).length, 9);
  assert.match(markup, /class="desk-mini-icon "><img src="blob:chat"/);
  assert.match(markup, /class="desk-mini-icon desk-image-tinted"><img src="blob:files"/);
  assert.deepEqual([...markup.matchAll(/(?:src="blob:|data-glyph=")([^"]+)/g)].map(m => m[1]),
    apps.slice(0, 9).map(({ app }) => icons[app]?.image || APPS[app].i));
  assert.doesNotMatch(render([]), /desk-mini-icon|<img|<svg/);
});

test("拖入文件夹保留应用身份、占用一个格子，移出后自动解散", () => {
  const { desktopTiles, expandTiles, groupTiles, ungroupTile, cleanFolders } = loadModule("desktop");
  const items = [
    { id: "one", kind: "app", app: "chat" },
    { id: "two", kind: "app", app: "beauty" },
    { id: "three", kind: "app", app: "favorites" },
  ];
  const tiles = groupTiles(items, "three", "one", "fold");
  assert.deepEqual(tiles.map((tile) => tile.id), ["fold", "two"]);
  assert.deepEqual(tiles[0].folder.members, ["one", "three"]);
  assert.deepEqual(desktopTiles(expandTiles(tiles), [tiles[0].folder]), tiles);
  assert.deepEqual(ungroupTile(tiles, "fold", "three").map((tile) => tile.id), ["one", "three", "two"]);
  assert.deepEqual(cleanFolders([{ id: "fold", name: "", members: ["one", "one", "missing"] }], items), []);
});

function mountHomeGrid(items, dockItems = []) {
  let now = 1_000;
  const engine = { invalidate() {}, requestFrame() {} };
  const { HomeGrid } = loadTypeScript(path.join(__dirname, "../components/home/grid.ts"), {
    performance: { now: () => now },
    window: { matchMedia: () => ({ matches: false }) },
    CSS: { escape: (id) => id },
    setTimeout: () => 1,
    clearTimeout() {},
  }, (specifier) => {
    if (specifier === "@/components/glass/engine") return { engine };
    if (specifier === "@/lib/page-visibility") return { watchPageVisibility: () => () => {} };
    assert.match(specifier, /^@\/lib\/(?:glassclock|desktop|haptic)$/);
    return loadModule(specifier.split("/").at(-1));
  });
  const elements = new Map([...items, ...dockItems].map(({ id }) => {
    const classes = new Set();
    const el = {
      dataset: { id },
      style: {},
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
      closest: (selector) => selector === ".it, .dock-item" ? el : null,
      cloneNode: () => ({ style: {}, setAttribute() {}, remove() {} }),
      querySelector: () => null,
      getBoundingClientRect: () => {
        const slot = dockItems.findIndex(item => item.id === id);
        if (slot >= 0) return { left: 24 + slot * 85, top: 780, width: 60, height: 60 };
        const box = grid.itemBox(id);
        return { left: grid.G.px + grid.PG.xNow + box.x, top: grid.G.py + box.y, width: box.w, height: box.h };
      },
    };
    return [id, el];
  }));
  const pager = { clientWidth: 390, clientHeight: 660, getBoundingClientRect: () => ({ left: 13, top: 96, bottom: 756 }), closest: () => null };
  const pages = {
    style: {},
    querySelectorAll: () => items.map(item => elements.get(item.id)),
    querySelector: (selector) => elements.get(selector.match(/data-id="([^"]+)"/)[1]),
  };
  const { groupTiles } = loadModule("desktop");
  const drops = [];
  const dock = {
    children: dockItems.map(item => elements.get(item.id)),
    contains: el => dockItems.some(item => elements.get(item.id) === el),
    getBoundingClientRect: () => ({ left: 13, right: 403, top: 760, bottom: 860 }),
    querySelector: () => null,
  };
  let dockOrder, savedPages;
  const grid = new HomeGrid(pager, pages, { dataset: {}, replaceChildren() {} }, dock, {
    commit: (layout, dock, pages) => { drops.push({ layout }); dockOrder = dock; savedPages = pages; },
    group: (layout, source, target) => drops.push({ source, target, layout: groupTiles(layout, source, target, "new-folder") }),
  });
  grid.items = items;
  grid.dockItems = dockItems;
  grid.editing = true;
  grid.layout(true);
  return {
    grid, drops, saved: () => ({ dockOrder, savedPages }),
    pageControl: value => grid.pageControl({ target: { closest: () => ({ dataset: { page: value } }) } }),
    dockAt: index => ({ clientX: 54 + index * 85, clientY: 810 }),
    highlighted: (id) => elements.get(id).classList.contains("folder-target"),
    at: (id, fx = .5, fy = .5) => {
      const { x, y, w, h } = grid.itemBox(id);
      return { clientX: grid.G.px + grid.PG.xNow + x + w * fx, clientY: grid.G.py + y + h * fy };
    },
    down: (id, point) => grid.onDown({ ...point, target: elements.get(id), button: 0, isPrimary: true }),
    move: (point) => grid.onMove(point),
    up: (point) => grid.onUp(point),
    wait: (ms) => { now += ms; grid.tick(); },
  };
}

const gridApp = (id) => ({ id, kind: "app", app: "chat" });
const tileIds = (tiles) => tiles.map(({ id }) => id);

test("从玻璃时钟中间抓住拖到首排，重新打包后依然由时钟占满首排", () => {
  const { DEFAULT_GLASS_CLOCK, glassClockInkHeight, glassClockLayout } = loadModule("glassclock");
  const settings = { ...DEFAULT_GLASS_CLOCK, size: 140, stretch: 1.9 };
  const clock = { id: "clock", kind: "w", type: "glassclock", size: "m", bg: "glass", glassClock: settings };
  const apps = ["one", "two", "three", "four"].map(gridApp);
  const home = mountHomeGrid([...apps, clock]);
  const { grid } = home;
  assert.equal(grid.G.pos.clock.r, 1);
  const grab = home.at("clock", .77, .55);
  const drop = { ...grab, clientY: grab.clientY - grid.G.rp };
  assert.ok(drop.clientY > grid.G.py + grid.G.top + grid.G.rp, "手指在首排下面时，组件左上角已到首排");
  home.down("clock", grab);
  home.move(drop);
  assert.ok(apps.every(({ id }) => !home.highlighted(id)));
  home.up(drop);
  assert.deepEqual(tileIds(home.drops[0].layout), ["clock", "one", "two", "three", "four"]);
  const packed = grid.pack(home.drops[0].layout);
  assert.deepEqual(packed.occ[0].slice(0, 4), Array(4).fill("clock"));
  assert.equal(packed.pos.clock.r, 0);
  for (const { id } of apps) assert.ok(packed.pos[id].r >= packed.pos.clock.h);
  const { w, h } = grid.itemBox("clock");
  const oversized = { ...settings, size: 160, stretch: 2.6 };
  const height = glassClockInkHeight(w, h, oversized);
  const metrics = Array(10).fill({ width: 51, actualBoundingBoxLeft: -4, actualBoundingBoxRight: 47 });
  const { dateTop, top } = glassClockLayout("1:42", w, h, height, metrics, 76, 4, oversized);
  assert.ok(dateTop >= 0 && dateTop + 22 <= top && top + height <= h);
});

test("大组件贴边翻页后可落到新页面的首排", () => {
  const clock = { id: "clock", kind: "w", type: "glassclock", size: "m", bg: "glass" };
  const home = mountHomeGrid([clock, gridApp("one")]);
  const grab = home.at("clock");
  const { grid } = home;
  const edge = { ...grab, clientX: grid.G.px + grid.G.W - 10 };
  home.down("clock", grab);
  home.move(edge);
  grid.edgeFlip();
  assert.equal(grid.PG.cur, 1);
  assert.equal(grid.G.pos.clock.p, 0);
  home.wait(280);
  home.up(edge);
  const packed = grid.pack(home.drops[0].layout);
  assert.equal(packed.pos.clock.p, 1);
  assert.equal(packed.pos.clock.r, 0);
});

test("第二页的时钟移到本页首排时不会回填到上一页", () => {
  const { DEFAULT_GLASS_CLOCK } = loadModule("glassclock");
  const photo = { id: "photo", kind: "w", type: "photo", size: "l", bg: "glass" };
  const music = { id: "music", kind: "w", type: "music", size: "m", bg: "glass", page: 1 };
  const clock = { id: "clock", kind: "w", type: "glassclock", size: "m", bg: "glass",
    glassClock: { ...DEFAULT_GLASS_CLOCK, size: 60, stretch: 1, date: false } };
  const apps = Array.from({ length: 8 }, (_, i) => gridApp(`app-${i}`));
  const home = mountHomeGrid([photo, music, ...apps, clock]);
  const { grid } = home;
  grid.goPage(1, true);
  home.wait(0);
  assert.equal(grid.G.pos.clock.p, 1);
  assert.equal(grid.G.pos.clock.r, 2);
  const grab = home.at("clock");
  const top = { ...grab, clientY: grab.clientY - 2 * grid.G.rp };
  home.down("clock", grab);
  home.move(top);
  home.up(top);
  const packed = grid.pack(home.drops[0].layout);
  assert.equal(packed.pos.clock.p, 1);
  assert.equal(packed.pos.clock.r, 0);
});

test("应用经过格子边缘再悬停中央，保持顺序直到松手合并", () => {
  const items = ["one", "two", "three"].map(gridApp);
  const home = mountHomeGrid(items);
  home.down("one", home.at("one"));
  home.move(home.at("two", .5, .1));
  home.wait(100);
  const center = home.at("two", .5, .8);
  home.move(center);
  assert.ok(home.highlighted("two"));
  home.wait(450);
  assert.strictEqual(home.grid.items, items);
  assert.deepEqual(home.drops, []);
  home.up(center);
  assert.equal(home.drops[0].target, "two");
  assert.deepEqual(home.drops[0].layout[0].folder.members, ["two", "one"]);
  assert.ok(!home.highlighted("two"));

  const add = mountHomeGrid(home.drops[0].layout);
  const folder = add.at("new-folder");
  add.down("three", add.at("three"));
  add.move(folder);
  add.wait(400);
  add.up(folder);
  assert.equal(add.drops[0].target, "new-folder");
  assert.deepEqual(add.drops[0].layout[0].folder.members, ["two", "one", "three"]);
});

test("应用悬停未到合并时间即松手时保持顺序，停满 700ms 则重排", () => {
  const items = ["one", "two", "three"].map(gridApp);
  const quick = mountHomeGrid(items);
  const center = quick.at("two");
  quick.down("one", quick.at("one"));
  quick.move(center);
  quick.wait(399);
  quick.up(center);
  assert.deepEqual(quick.drops, [{ layout: items }]);

  const slow = mountHomeGrid(items);
  slow.down("one", slow.at("one"));
  slow.move(center);
  slow.wait(699);
  assert.strictEqual(slow.grid.items, items);
  slow.wait(1);
  assert.deepEqual(tileIds(slow.grid.items), ["two", "one", "three"]);
  assert.ok(!slow.highlighted("two"));
});

test("停在格子边缘会重排，刚移走的图标在冷却期内不高亮", () => {
  const home = mountHomeGrid(["one", "two", "three"].map(gridApp));
  home.down("one", home.at("one"));
  home.move(home.at("two", .1, .5));
  assert.ok(!home.highlighted("two"));
  home.wait(199);
  assert.deepEqual(tileIds(home.grid.items), ["one", "two", "three"]);
  home.wait(1);
  assert.deepEqual(tileIds(home.grid.items), ["two", "one", "three"]);
  const movedIcon = home.at("two");
  home.move(movedIcon);
  home.wait(199);
  assert.ok(!home.highlighted("two"));
  home.wait(1);
  assert.ok(home.highlighted("two"));
});

test("图标预设 JSON 带图标图片、名字、文件夹、布局和染色，可重新导入", () => {
  const { defaultTint, encodeIconPreset, decodeIconPreset } = loadModule("desktop");
  const { APPIDS, cleanHomeItems } = loadModule("beauty-data");
  const inline = "data:image/png;base64,aW1hZ2U=";
  const preset = {
    id: "blue", name: "冷雾蓝", pageCount: 3, dock: [{ id: "dock-1", kind: "app", app: "workbench" }], tint: { ...defaultTint(), color: "#8E9FB8", strength: 42, wallpaperBlurPx: 16 },
    icons: { chat: { name: "信箱", image: "desk-icon:blue", followTint: false } },
    folders: [{ id: "fold", name: "小抽屉", members: ["chat", "fav"] }],
    items: [{ id: "chat", kind: "app", app: "chat" }, { id: "fav", kind: "app", app: "favorites" }],
    removed: ["memory"],
  };
  const text = encodeIconPreset(preset, new Map([["desk-icon:blue", inline]]));
  assert.deepEqual(decodeIconPreset(text, APPIDS, cleanHomeItems), {
    ...preset, icons: { chat: { name: "信箱", image: inline, followTint: false } },
  });
  assert.throws(() => encodeIconPreset(preset, new Map()), /找不到/);
  assert.throws(() => decodeIconPreset(text.replace("image/png", "image/svg+xml"), APPIDS, cleanHomeItems), /格式/);
});

test("旧图标预设缺少滑杆数值时使用默认值，保留壁纸模糊开关", () => {
  const { decodeIconPreset } = loadModule("desktop");
  const { APPIDS, cleanHomeItems, migrateBeauty } = loadModule("beauty-data");
  const preset = { id: "legacy", name: "旧预设", items: [], tint: { color: "#8E9FB8", wallpaperBlur: false } };
  const imported = decodeIconPreset(JSON.stringify({ format: "echo-desktop-preset", version: 1, preset }), APPIDS, cleanHomeItems);
  const saved = migrateBeauty({ desktop: { tint: preset.tint, presets: [preset] } }).desktop;
  for (const tint of [imported.tint, saved.tint, saved.presets[0].tint]) {
    assert.equal(tint.strength, 70);
    assert.equal(tint.wallpaperBlurPx, 7);
    assert.equal(tint.wallpaperBlur, false);
  }
});

test("世界书导入保留可选作者，未署名的旧格式仍然可读", () => {
  const { parseJSONBook, parseText } = loadModule("worldbook");
  const json = JSON.stringify({ name: "雾中山寺", author: "真理", entries: [{ content: "正文" }] });
  assert.equal(parseJSONBook(json, "book.json").author, "真理");
  assert.equal(parseText("作者：真理\n\n正文", "book.txt").author, "真理");
  assert.equal(parseText("无署名正文", "legacy.txt").author, undefined);
});

test("图标预设可选内嵌壁纸，旧的自选壁纸引用仍兼容", () => {
  const { defaultTint, encodeIconPreset, decodeIconPreset } = loadModule("desktop");
  const { APPIDS, cleanHomeItems, migrateBeauty } = loadModule("beauty-data");
  const inline = "data:image/jpeg;base64,d2FsbA==";
  const preset = { id: "wall", name: "备用", tint: defaultTint(), icons: {}, folders: [], items: [], removed: [], wallpaper: "wp:user" };
  const text = encodeIconPreset(preset, new Map([["wp:user", inline]]));
  assert.equal(decodeIconPreset(text, APPIDS, cleanHomeItems).wallpaper, inline);
  assert.throws(() => decodeIconPreset(text.replace(inline, "wp:not-portable"), APPIDS, cleanHomeItems), /壁纸/);
  assert.equal(migrateBeauty({ wp: "user" }).wallpaperKey, undefined);
  assert.equal(migrateBeauty({ wp: "user", wallpaperKey: "wp:version-1" }).wallpaperKey, "wp:version-1");
});

test("玻璃时钟设置、页码和旧桌面预设都能来回保存", () => {
  const { APPIDS, cleanHomeItems, defaultBeauty, migrateBeauty, newWidget } = loadModule("beauty-data");
  const { cleanGlassClock, DEFAULT_GLASS_CLOCK, glassClockRows, glassClockTime, glassClockDate } = loadModule("glassclock");
  const old = {
    ...defaultBeauty(),
    items: [{ id: "old", kind: "w", type: "clock", size: "s", style: "flip", bg: "image", img: "bg:old", op: 23 }],
    removed: APPIDS,
  };
  const previous = migrateBeauty(old);
  assert.deepEqual(previous.items, old.items);
  assert.ok(!defaultBeauty().items.some((item) => item.type === "glassclock"));
  assert.deepEqual(newWidget("glassclock", "l").glassClock, DEFAULT_GLASS_CLOCK);
  const glassClock = cleanGlassClock({ size: 170, stretch: .8, width: 1.4, weight: "regular", spacing: -15,
    align: "right", hours: 24, date: false, decoration: "✿", refract: 70, tint: 0, shine: NaN, dispersion: true, frost: 101 });
  assert.deepEqual(glassClock, { size: 160, stretch: 1, width: 1.2, weight: "regular", spacing: -10,
    align: "right", hours: 24, date: false, decoration: "✿", refract: 70, tint: 0, shine: 70, dispersion: true, frost: 100 });
  const clock = { ...newWidget("glassclock", "m"), glassClock, page: 3, op: null };
  const items = [...old.items, clock];
  const raw = { ...old, items, desktop: { presets: [{ id: "clock", name: "时钟", items }] } };
  const after = migrateBeauty(JSON.parse(JSON.stringify(raw)));
  assert.deepEqual(after.items, items);
  assert.deepEqual(after.desktop.presets[0].items, items);
  assert.deepEqual(cleanHomeItems([{ ...clock, glassClock: null, page: -1 }]), [{ ...clock, page: undefined, glassClock: DEFAULT_GLASS_CLOCK }].map(({ page, ...item }) => item));
  assert.equal(glassClockRows(358, 93.5, 16, 7, DEFAULT_GLASS_CLOCK), 3);
  assert.equal(glassClockRows(358, 93.5, 16, 2, DEFAULT_GLASS_CLOCK), 2);
  assert.equal(glassClockRows(358, 93.5, 16, 7, { ...DEFAULT_GLASS_CLOCK, date: false, size: 60, stretch: 1 }), 2);
  const time = new Date(2026, 11, 3, 1, 46);
  assert.equal(glassClockTime(time, 12), "1:46");
  assert.equal(glassClockTime(time, 24), "01:46");
  assert.equal(glassClockTime(new Date(2026, 11, 3, 0, 9), 12), "12:09");
  assert.equal(glassClockDate(time), "周四 3日");
});

test("旧玻璃时钟自动采用新外观，保留时间偏好并兼容预设", () => {
  const { APPIDS, migrateBeauty, newWidget } = loadModule("beauty-data");
  const { DEFAULT_GLASS_CLOCK, cleanGlassClock } = loadModule("glassclock");
  const preferences = { size: 110, weight: "thin", align: "right", hours: 24, date: false, decoration: "✿" };
  const glassClock = { ...preferences, stretch: 2.5, width: 1.1, spacing: 15, tint: 0, refract: 91, shine: 100, dispersion: true };
  const expected = { ...DEFAULT_GLASS_CLOCK, ...preferences };
  const items = [{ ...newWidget("glassclock", "m"), glassClock }];
  const migrated = migrateBeauty({ items, removed: APPIDS, desktop: { presets: [{ id: "saved", name: "旧时钟", items }] } });
  assert.deepEqual(migrated.items[0].glassClock, expected);
  assert.deepEqual(migrated.desktop.presets[0].items[0].glassClock, expected);
  assert.deepEqual(cleanGlassClock(expected), expected);
  const turnedOff = { ...expected, frost: 0, dispersion: true, tint: 100, stretch: 2.2, width: .5, spacing: 0 };
  assert.deepEqual(cleanGlassClock(turnedOff), turnedOff);
});

test("四位时间太宽时只收字距和字宽，拉长后的字高保持", () => {
  const { DEFAULT_GLASS_CLOCK, glassClockInkHeight, glassClockLayout } = loadModule("glassclock");
  const metrics = Array.from({ length: 10 }, () => ({ width: 51, actualBoundingBoxLeft: -4, actualBoundingBoxRight: 47 }));
  const settings = { ...DEFAULT_GLASS_CLOCK, stretch: 2, width: .7 };
  const height = glassClockInkHeight(300, 320, settings);
  const layout = (w) => glassClockLayout("12:43", w, 320, height, metrics, 76, 4, settings);
  const wide = layout(520), tight = layout(360), narrow = layout(190);
  assert.equal(height, 240);
  assert.equal(tight.height, wide.height);
  assert.equal(narrow.height, wide.height);
  assert.equal(narrow.sy, wide.sy);
  assert.equal(narrow.baseline, wide.baseline);
  assert.ok(tight.width <= 360);
  assert.ok(tight.sx < wide.sx);
  assert.equal(narrow.sx / narrow.sy, .5);
  assert.equal(narrow.dot * 2, height * .06);
  assert.deepEqual(narrow.colonY, [narrow.top + height * .36, narrow.top + height * .70]);
  assert.ok(Math.abs(narrow.top - (narrow.dateTop + 22) - height * .06) < .001);
});

test("升级后保留旧桌面与美化备份，并保留两种音乐卡片尺寸", () => {
  const { APPIDS, migrateBeauty, newWidget, defaultBeauty } = loadModule("beauty-data");
  const old = {
    ...defaultBeauty(),
    items: [{ id: "clock", kind: "w", type: "clock", size: "s", bg: "glass", style: "flip", op: null }],
    removed: APPIDS,
  };
  assert.deepEqual(migrateBeauty(old).items, old.items);
  assert.ok(!defaultBeauty().items.some((item) => item.type === "music"));
  const mini = { ...newWidget("music", "s", undefined, "e"), page: 2, op: null };
  const main = { ...newWidget("music", "l"), op: null };
  assert.equal(mini.size, "s");
  assert.equal(main.size, "m");
  const items = [...old.items, main, mini];
  const saved = migrateBeauty({ ...old, items, desktop: { presets: [{ id: "desk", name: "桌面", items }] } });
  assert.deepEqual(saved.items, items);
  assert.deepEqual(saved.desktop.presets[0].items, items);
  assert.equal(saved.v, old.v);
  const idb = fs.readFileSync(path.join(__dirname, "../lib/idb.ts"), "utf8");
  assert.match(idb, /const DB = "echo-media";/);
  assert.match(idb, /const STORE = "blobs";/);
  assert.match(idb, /indexedDB\.open\(DB, 1\)/);
});

test("歌单数据忽略失效引用，保留顺序、收藏、封面与曲目 Blob", () => {
  const { readMusicLibrary, musicPlaylist, moveMusicTrack, adjacentMusicTrack } = loadModule("music-data");
  const audio = new Blob(["audio"], { type: "audio/mpeg" });
  const cover = new Blob(["image"], { type: "image/png" });
  const records = [
    { id: "a", title: "  歌曲甲  ", artist: "甲", audio, cover, favorite: true },
    { id: "b", title: "歌曲乙", audio, favorite: false },
    { id: "c", audio, cover: new Blob(["svg"], { type: "image/svg+xml" }) },
    { id: "bad", title: "坏数据", audio: "path.mp3" },
  ];
  const library = readMusicLibrary(records, { order: ["b", "missing", "a", "b"], mode: "shuffle" });
  assert.deepEqual(musicPlaylist(library), { order: ["b", "a", "c"], mode: "shuffle" });
  assert.deepEqual(library.tracks[1], { ...records[0], title: "歌曲甲" });
  assert.deepEqual(library.tracks[2], { id: "c", title: "未命名歌曲", artist: "", audio, favorite: false });
  assert.deepEqual(readMusicLibrary([], undefined), { tracks: [], mode: "sequence" });
  const reordered = moveMusicTrack(library.tracks, "a", "c", true);
  assert.deepEqual(musicPlaylist({ ...library, tracks: reordered }).order, ["b", "c", "a"]);
  assert.equal(moveMusicTrack(reordered, "a", "missing", false), reordered);
  assert.equal(adjacentMusicTrack(reordered, "c", "sequence", 1, true).id, "a");
  assert.equal(adjacentMusicTrack(reordered, "a", "sequence", 1, true), undefined);
  assert.equal(adjacentMusicTrack(reordered, "a", "repeat", 1, true).id, "a");
  assert.equal(adjacentMusicTrack(reordered, "a", "repeat", -1).id, "c");
  assert.equal(adjacentMusicTrack(reordered, "b", "shuffle", 1, false, () => .9).id, "a");
});

test("独立的 IndexedDB 歌单事务保存导入、编辑、收藏、排序、模式和删除", async () => {
  const values = new Map();
  const indexedDB = { open(name, version) {
    assert.equal(name, "echo-music");
    assert.equal(version, 1);
    const request = {
      result: {
        createObjectStore(name) { assert.equal(name, "library"); },
        transaction(name, mode) {
          assert.equal(name, "library");
          const staged = new Map(values);
          const transaction = {
            abort() { this.aborted = true; this.onabort?.(); },
            objectStore() {
              return {
                get: (key) => ({ result: staged.get(key) }),
                getAll: () => {
                  const result = { result: [...staged.entries()].filter(([key]) => key.startsWith("track:")).map(([, value]) => value) };
                  queueMicrotask(() => {
                    result.onsuccess();
                    if (!transaction.aborted) {
                      if (mode === "readwrite") for (const key of new Set([...values.keys(), ...staged.keys()])) {
                        if (staged.has(key)) values.set(key, staged.get(key));
                        else values.delete(key);
                      }
                      transaction.oncomplete();
                    }
                  });
                  return result;
                },
                add: (track, key) => { assert.ok(!staged.has(key)); staged.set(key, track); },
                put: (value, key) => staged.set(key, value),
                delete: (key) => staged.delete(key),
              };
            },
          };
          return transaction;
        },
      },
    };
    queueMicrotask(() => { request.onupgradeneeded(); request.onsuccess(); });
    return request;
  } };
  const IDBKeyRange = { bound: (low, high) => assert.deepEqual([low, high], ["track:", "track:\uffff"]) };
  const { readMusic } = loadModule("music-db", { indexedDB, IDBKeyRange });
  const audio = new Blob(["audio"], { type: "audio/mpeg" });
  const tracks = ["1", "2", "3"].map((id) => ({ id, title: id, artist: "", audio, favorite: false }));
  assert.deepEqual(await readMusic(), { tracks: [], mode: "sequence" });
  await readMusic({ kind: "import", tracks });
  const cover = new Blob(["cover"], { type: "image/jpeg" });
  await readMusic({ kind: "edit", id: "2", patch: { title: "新歌名", artist: "歌手", cover } });
  await readMusic({ kind: "favorite", id: "2" });
  await readMusic({ kind: "move", id: "2", target: "1", after: false });
  await readMusic({ kind: "mode", mode: "repeat" });
  await readMusic({ kind: "delete", id: "3" });
  const library = await readMusic();
  assert.deepEqual(library, { mode: "repeat", tracks: [
    { ...tracks[1], title: "新歌名", artist: "歌手", favorite: true, cover },
    tracks[0],
  ] });
  assert.equal(values.has("track:3"), false);
  assert.deepEqual(values.get("playlist"), { order: ["2", "1"], mode: "repeat" });
});

test("音频导入识别 ID3 和 MP4 标题、歌手、封面，并跳过不支持的容器", async () => {
  const { musicFileType, readMusicTags } = loadModule("music-tags");
  const be32 = (value) => { const buffer = Buffer.alloc(4); buffer.writeUInt32BE(value); return buffer; };
  const atom = (name, ...parts) => {
    const payload = Buffer.concat(parts);
    return Buffer.concat([be32(payload.length + 8), Buffer.from(name, "latin1"), payload]);
  };
  const data = (kind, value) => atom("data", be32(kind), be32(0), Buffer.from(value));
  const cover = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const mp4 = new Blob([
    atom("ftyp", Buffer.from("M4A ")), atom("mdat", Buffer.alloc(1300)),
    atom("moov", atom("udta", atom("meta", be32(0), atom("ilst",
      atom("©nam", data(1, "玻璃下的歌")), atom("©ART", data(1, "回声")), atom("covr", data(13, cover)),
    )))),
  ]);
  const mp4Tags = await readMusicTags(mp4, "m4a");
  assert.equal(mp4Tags.title, "玻璃下的歌");
  assert.equal(mp4Tags.artist, "回声");
  assert.equal(mp4Tags.cover.type, "image/jpeg");
  assert.deepEqual(Buffer.from(await mp4Tags.cover.arrayBuffer()), cover);

  const frame = (id, value) => Buffer.concat([Buffer.from(id), be32(value.length), Buffer.alloc(2), value]);
  const frames = Buffer.concat([
    frame("TIT2", Buffer.from("\x03夜曲")),
    frame("TPE1", Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from("歌手", "utf16le")])),
    frame("APIC", Buffer.concat([Buffer.from("\0image/jpeg\0\x03\0"), cover])),
  ]);
  const id3 = new Blob([Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, frames.length >> 7, frames.length & 127]), frames]);
  const id3Tags = await readMusicTags(id3, "mp3");
  assert.equal(id3Tags.title, "夜曲");
  assert.equal(id3Tags.artist, "歌手");
  assert.deepEqual(Buffer.from(await id3Tags.cover.arrayBuffer()), cover);
  assert.deepEqual(await readMusicTags(new Blob(["ID3"]), "mp3"), {});
  assert.deepEqual(musicFileType({ name: "歌.M4A", type: "" }, (mime) => mime === "audio/mp4"), { format: "m4a", type: "audio/mp4" });
  assert.deepEqual(musicFileType({ name: "歌", type: "audio/x-flac" }, (mime) => mime === "audio/flac"), { format: "flac", type: "audio/flac" });
  assert.equal(musicFileType({ name: "歌.aac", type: "" }, () => false), undefined);
  assert.equal(musicFileType({ name: "歌.pdf", type: "application/pdf" }, () => true), undefined);
});

const { fixture: glassFixture } = require("./glass-perf-fixture.cjs");

test("静止的玻璃不再调度帧，手势输入只唤醒必要的帧", () => {
  const f = glassFixture();
  f.measure(40);
  const idle = f.measure(600);
  assert.equal(idle.frames, 0);
  assert.equal(idle.raf, 0);

  f.engine.setLook({ ...f.engine.look, motion: 1, P: { ...f.engine.look.P, wobble: 0 } });
  f.measure(10);
  assert.equal(f.measure(600).raf, 0);
  const uploads = f.totals().uploads;
  f.grid.PG.want = -55;
  f.engine.requestFrame();
  assert.equal(f.queue.size, 1);
  const afterInput = f.measure(20);
  assert.equal(afterInput.frames, 1);
  assert.equal(f.queue.size, 0);
  assert.equal(f.totals().uploads, uploads);
});

test("隐藏时撤销待执行的玻璃帧和计时器，恢复首帧重画", () => {
  const f = glassFixture();
  f.engine.setLook({ ...f.engine.look, motion: 1 });
  f.measure(5);
  f.browser.dispatchEvent(new Event("scroll"));
  assert.ok(f.queue.size > 0 && f.timers.size > 0);
  f.document.hidden = true;
  f.document.dispatchEvent(new Event("visibilitychange"));
  f.engine.invalidate();
  f.browser.dispatchEvent(new Event("scroll"));
  assert.equal(f.queue.size, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(f.measure(600).frames, 0);

  f.document.hidden = false;
  f.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(f.queue.size, 1);
  assert.equal(f.measure(1).frames, 1);
});

test("pagehide 暂停前台任务，往返缓存复用纹理，真正离页释放 WebGL 对象", () => {
  const f = glassFixture();
  const { whilePageVisible } = f.load("lib/page-visibility");
  let running = 0;
  const unwatch = whilePageVisible(() => { running++; return () => { running--; }; });
  f.measure(30);
  const uploads = f.totals().uploads;
  const cached = new Event("pagehide");
  Object.defineProperty(cached, "persisted", { value: true });
  f.browser.dispatchEvent(cached);
  assert.equal(running, 0);
  assert.equal(f.queue.size, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(f.measure(60).frames, 0);
  assert.equal(f.deleted.textures, 0);

  f.browser.dispatchEvent(new Event("pageshow"));
  assert.equal(running, 1);
  assert.equal(f.measure(1).frames, 1);
  assert.equal(f.totals().uploads, uploads);
  f.browser.dispatchEvent(new Event("pagehide"));
  assert.equal(running, 0);
  assert.equal(f.deleted.textures, 4);
  assert.equal(f.deleted.programs, 2);
  assert.equal(f.deleted.buffers, 1);
  unwatch();
});

test("同一张壁纸在加载中重复登记只准备一套玻璃纹理", () => {
  const f = glassFixture(undefined, true);
  f.measure(40);
  assert.deepEqual(f.totals(), { imageRequests: 1, uploads: 4, canvases: 2 });
});

test("钥匙串只在关联连接的密钥实际改变时确认，并保留可编辑的地址建议", () => {
  const { shouldConfirmPresetKey, defaultSiteUrls, keyTail } = loadModule("keychain-types");
  const linked = { presetId: "relay" };
  assert.equal(shouldConfirmPresetKey(undefined, "test-key-1", "test-key-2"), false);
  assert.equal(shouldConfirmPresetKey(linked, "test-key-1", " test-key-1 "), false);
  assert.equal(shouldConfirmPresetKey(linked, "test-key-1", ""), false);
  assert.equal(shouldConfirmPresetKey(linked, "test-key-1", "test-key-2"), true);
  assert.deepEqual(defaultSiteUrls("https://relay.example/proxy/"), { apiUrl: "https://relay.example/proxy/v1", topupUrl: "https://relay.example/topup" });
  assert.equal(keyTail("abcd"), "");
  assert.equal(keyTail("test-key-ABCD"), "ABCD");
});

test("WebCrypto 加解密钥匙串密钥，密文只能用于原记录版本", async () => {
  const { webcrypto: crypto } = require("node:crypto");
  const { sealKeychainSecret, openKeychainSecret } = loadModule("keychain", { crypto });
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const version = { id: "relay", updatedAt: 1, revision: "one" };
  const value = "test-fake-webcrypto-key";
  const sealed = await sealKeychainSecret(key, version, value);
  assert.ok(!Buffer.from(sealed.bytes).includes(value));
  assert.equal(await openKeychainSecret(key, version, sealed), value);
  await assert.rejects(openKeychainSecret(key, { ...version, revision: "two" }, sealed));
  const account = JSON.stringify({ accessToken: "test-fake-system-access-token", userId: "123" });
  const encryptedAccount = await sealKeychainSecret(key, version, account, "account");
  assert.equal(await openKeychainSecret(key, version, encryptedAccount, "account"), account);
  await assert.rejects(openKeychainSecret(key, version, encryptedAccount));
  await assert.rejects(openKeychainSecret(key, { ...version, revision: "two" }, encryptedAccount, "account"));
});

test("钥匙串列表区分零余额、不限额度和失败原因", () => {
  const { balanceLabel } = loadModule("keychain-types");
  assert.equal(balanceLabel({ supported: true, source: "account", amount: 0 }), "$0.00");
  assert.equal(balanceLabel({ supported: true, source: "token", unlimited: true }), "不限额度");
  assert.equal(balanceLabel({ supported: false, reason: "查询超时" }), "查询超时");
  assert.equal(balanceLabel(), "待查询");
});

test("钥匙串用同源 JSON POST 取得余额并按记录版本写入本机，保留 HTTP 和上游失败原因", async () => {
  const types = loadModule("keychain-types");
  const entries = new Map([
    ["relay", { id: "relay", name: "16z", revision: "one" }],
    ["token", { id: "token", name: "空悲切", revision: "three" }],
  ]);
  const indexedDB = {
    open() {
      const request = { result: {
        transaction(name) {
          assert.equal(name, "entries");
          const transaction = {};
          function read(result) {
            const request = { result };
            queueMicrotask(() => { request.onsuccess(); transaction.oncomplete(); });
            return request;
          }
          transaction.objectStore = () => ({
            get: (id) => read(entries.get(id)),
            getAll: () => read([...entries.values()]),
            put: (entry) => entries.set(entry.id, entry),
          });
          return transaction;
        },
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  const account = { supported: true, source: "account", amount: 0.417166, checkedAt: 12345, revision: "one" };
  const token = { supported: true, source: "token", unlimited: true, checkedAt: 12345, revision: "three" };
  let accountResponse = () => Response.json(account);
  const client = loadModule("api", {
    process: { env: { NEXT_PUBLIC_ECHO_AUTH: "1" } },
    fetch: async (url, init) => {
      assert.equal(init.method, "POST");
      assert.equal(init.cache, "no-store");
      assert.equal(init.headers.get("Content-Type"), "application/json");
      assert.equal(init.body, "{}");
      assert.ok(init.signal instanceof AbortSignal);
      if (url === "/eapi/keychain/relay/balance") return accountResponse();
      assert.equal(url, "/eapi/keychain/token/balance");
      return Response.json(token);
    },
  });
  const lib = loadTypeScript(path.join(__dirname, "../lib/keychain.ts"), {
    indexedDB, window: { setTimeout, clearTimeout },
  }, (specifier) => ({ "./api": client, "./keychain-types": types })[specifier]);

  const results = await lib.refreshKeychainBalances();
  assert.ok(results.every(({ status }) => status === "fulfilled"));
  assert.deepEqual(entries.get("relay").balance, account);
  assert.equal(types.balanceLabel(entries.get("relay").balance), "$0.42");
  assert.equal(types.balanceLabel(entries.get("token").balance), "不限额度");

  accountResponse = () => Response.json({
    statusCode: 415, error: "Unsupported Media Type", code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", message: "Unsupported Media Type: undefined",
  }, { status: 415 });
  await assert.rejects(lib.refreshKeychainBalance("relay"), /Unsupported Media Type: undefined · 415 · FST_ERR_CTP_INVALID_MEDIA_TYPE/);
  assert.match(types.balanceLabel(entries.get("relay").balance), /FST_ERR_CTP_INVALID_MEDIA_TYPE/);

  const unavailable = { supported: false, reason: "站点访问被拦（403）", checkedAt: 12346, revision: "one" };
  accountResponse = () => Response.json(unavailable);
  assert.deepEqual(await lib.refreshKeychainBalance("relay"), unavailable);
  assert.equal(types.balanceLabel(entries.get("relay").balance), unavailable.reason);

  accountResponse = () => Response.json({ ...account, revision: "two" });
  await assert.rejects(lib.refreshKeychainBalance("relay"), /后端的中转站记录已更新/);
  assert.equal(entries.get("relay").balance.revision, "one");

  accountResponse = () => Response.json({ ...account, amount: null });
  await assert.rejects(lib.refreshKeychainBalance("relay"), /余额数据格式无效/);
  accountResponse = () => new Response("<html>gateway</html>");
  await assert.rejects(lib.refreshKeychainBalance("relay"), /返回了无效的 JSON/);
});

test("钥匙串图标沿用桌面注册与迁移，尊重用户移出的图标", () => {
  const { APPS, defaultBeauty, migrateBeauty } = loadModule("beauty-data");
  assert.deepEqual(APPS.keychain, { n: "钥匙串", i: "key", href: "/keychain" });
  const initial = defaultBeauty();
  assert.equal(initial.items.filter((item) => item.app === "keychain").length, 1);
  const legacy = { ...initial, items: initial.items.filter((item) => item.app !== "keychain") };
  assert.equal(migrateBeauty(legacy).items.at(-1).app, "keychain");
  assert.deepEqual(migrateBeauty({ ...legacy, removed: ["keychain"] }).items.map((item) => item.id), legacy.items.map((item) => item.id));
});

test("服务器默认图标会迁移到旧桌面，小组件保留页码并固定 2×2 玻璃外壳", () => {
  const { defaultBeauty, migrateBeauty, newWidget } = loadModule("beauty-data");
  const legacy = defaultBeauty();
  legacy.items = legacy.items.filter((item) => item.app !== "server");
  const migrated = migrateBeauty(legacy);
  assert.equal(migrated.items.filter((item) => item.app === "server").length, 1);
  const removed = migrateBeauty({ ...legacy, removed: ["server"] });
  assert.equal(removed.items.some((item) => item.app === "server"), false);
  const widget = newWidget("server", "l");
  const stored = { ...widget, size: "m", bg: "solid", page: 3 };
  const withWidget = migrateBeauty({ ...legacy, items: [...legacy.items, stored] });
  const restored = withWidget.items.find((item) => item.id === widget.id);
  assert.deepEqual([widget.size, restored.size, restored.bg, restored.page], ["s", "s", "glass", 3]);
});

test("服务器轮询在后台、中止或桌面小组件不可见时停止", async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = new EventTarget();
  const scheduled = new Map();
  let effect;
  let id = 0;
  const { useServerPoll } = loadTypeScript(path.join(__dirname, "../components/server/useServerPoll.ts"), {
    document: doc, window: win, performance: { now: () => 0 },
    setTimeout(fn, ms) { scheduled.set(++id, { fn, ms }); return id; },
    clearTimeout(timer) { scheduled.delete(timer); },
  }, (name) => name === "react" ? {
    useState: () => [undefined, () => {}],
    useEffect: (callback) => { effect = callback; },
  } : { ApiError: Error });
  const requests = [];
  const read = (signal) => new Promise((resolve) => { requests.push({ signal, resolve }); });
  const flush = () => Promise.resolve();
  function visibility(value) {
    doc.visibilityState = value;
    doc.dispatchEvent(new Event("visibilitychange"));
  }

  useServerPoll(read);
  const cleanup = effect();
  assert.equal(requests.length, 1);
  requests[0].resolve({});
  await flush();
  assert.deepEqual([...scheduled.values()].map((timer) => timer.ms), [2000]);
  visibility("hidden");
  assert.equal(scheduled.size, 0);
  assert.equal(requests.length, 1);
  visibility("visible");
  assert.equal(requests.length, 2);
  visibility("hidden");
  assert.equal(requests[1].signal.aborted, true);
  requests[1].resolve({});
  await flush();
  assert.equal(scheduled.size, 0);
  cleanup();

  visibility("visible");
  useServerPoll(read, 30_000, false);
  assert.equal(effect(), undefined);
  assert.equal(requests.length, 2);
  useServerPoll(read, 30_000, true);
  const leaveWidget = effect();
  requests[2].resolve({});
  await flush();
  assert.deepEqual([...scheduled.values()].map((timer) => timer.ms), [30_000]);
  leaveWidget();
  assert.equal(scheduled.size, 0);
});

test("表情导入从文本、Markdown、CSV、嵌套 JSON 和 HTML 提取链接", () => {
  const { extractImageLinks, stickerName } = loadModule("sticker-import");
  const a = "https://img.example/happy.png";
  const b = "https://assets.example/sad.gif?t=2&k=1";
  for (const [source, format] of [
    [`好开心 ${a}\n${b}`, "txt"],
    [`![开心](${a})\n[哭哭](${b})`, "md"],
    [`name,url\n开心,"${a}"\n哭哭,"${b}"`, "csv"],
    [JSON.stringify({ entries: [[{ url: a }], { content: `哭哭： ${b}` }] }), "json"],
    [`<IMG SRC="${a}"><a href='${b.replace("&", "&amp;")}'>哭哭</a>`, "html"],
  ]) assert.deepEqual(extractImageLinks(source, format), [a, b]);
  assert.deepEqual(extractImageLinks("https://example.org/direct"), ["https://example.org/direct"]);
  assert.deepEqual(extractImageLinks('<img src="//img.example/happy.png#hi">', "html"), [a]);
  assert.deepEqual(extractImageLinks(`${a}#one\n${a}#two`), [a]);
  assert.equal(stickerName("https://img.example/IMG_0958.jpg"), "");
  assert.equal(stickerName("https://img.example/%E5%BC%80%E5%BF%83.gif"), "开心");
});

test("表情导入先对 URL 去重，再对图片字节算 SHA-256", async () => {
  const { sha256, uniqueStickers } = loadModule("sticker-import");
  const hash = await sha256(new Blob(["same picture"]));
  assert.equal(hash, await sha256(new Blob(["same picture"], { type: "image/gif" })));
  assert.notEqual(hash, await sha256(new Blob(["another picture"])));
  const known = [{ url: "https://img.example/a.png", hash }];
  const other = { url: "https://img.example/d.png", hash: await sha256(new Blob(["another picture"])) };
  assert.deepEqual(uniqueStickers([
    { url: known[0].url, hash: "changed" }, { url: "https://img.example/b.png", hash }, other,
    { url: "https://img.example/e.png", hash: other.hash }, { url: other.url },
  ], known), [other]);
});

test("表情标记从正文剥离，流式半个标记不闪出", () => {
  const { parseStickerMarkers } = loadModule("sticker-contract");
  assert.deepEqual(parseStickerMarkers("你好 [表情:开心]"), { text: "你好", name: "开心" });
  assert.deepEqual(parseStickerMarkers("来啦[表情：未知][表情:猫猫]"), { text: "来啦", name: "未知" });
  assert.deepEqual(parseStickerMarkers("[表情：不存在]"), { text: "", name: "不存在" });
  assert.deepEqual(parseStickerMarkers("正文[表", true), { text: "正文", name: "" });
  assert.deepEqual(parseStickerMarkers("正文[表情:开", true), { text: "正文", name: "" });
  assert.deepEqual(parseStickerMarkers("正文 [原文]"), { text: "正文 [原文]", name: "" });
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const m = hydrateHistoryMessage({ id: "a", role: "echo", text: "你好 [表情:开心]" });
  assert.equal(m.text, "你好");
  assert.equal(m.expression, "开心");
  assert.equal(hydrateHistoryMessage({ id: "u", role: "user", sticker: true }).sticker, true);
});

test("识图结果保留用户手动修改，并回填建议分组", () => {
  const { applyRecognition } = loadModule("sticker-contract");
  const result = { name: "偷偷乐", tags: ["开心", "害羞"], group: "日常" };
  const manual = { id: "a", name: "", tags: [], manualName: true, manualTags: true };
  assert.deepEqual(applyRecognition(manual, result), { ...manual, suggestedGroup: "日常", recognized: true });
  assert.deepEqual(applyRecognition({ name: "照片", tags: [], manualTags: true }, result), {
    name: "照片", tags: [], manualTags: true, suggestedGroup: "日常", recognized: true,
  });
});

test("颜文字库过滤 emoji、组合旗标和罕见字形，中文英文都能搜", () => {
  const { isKaomoji } = loadModule("sticker-contract");
  const { KAOMOJI, searchKaomoji } = loadModule("kaomoji");
  for (const face of ["(๑^‿^๑)", "(◕‿◕)", "♡(•ω•)♡", "(｡•́︿•̀｡)"]) assert.ok(isKaomoji(face), face);
  for (const face of ["(❤_❤)", "(^_^)🙂", "(・∀・)🇨🇳", "(1️⃣)", "♡𓍢♡", "(\u200D_)", "(\uFE0F_)", "abc"]) assert.equal(isKaomoji(face), false, face);
  assert.equal(KAOMOJI.length, 10);
  assert.ok(KAOMOJI.flatMap((g) => g.faces).length >= 240);
  assert.deepEqual(searchKaomoji("伤心", "", [], []), searchKaomoji("crying", "", [], []));
  assert.ok(searchKaomoji("猫猫", "", [], []).includes("(=^･ω･^=)"));
});

test("技能读取 SKILL.md 的 YAML 头，导出后可重新导入", async () => {
  const { parseSkill, exportSkill } = loadModule("skill-import");
  const data = parseSkill('---\nname: "整理笔记"\ndescription: >-\n  把笔记按主题整理\n  并补齐索引\n---\n# 任务\n\n整理成 Markdown\n');
  assert.deepEqual(data, { name: "整理笔记", desc: "把笔记按主题整理 并补齐索引", prompt: "# 任务\n\n整理成 Markdown" });
  assert.deepEqual(parseSkill(await exportSkill(data).text()), data);
  assert.throws(() => parseSkill("---\nname: only\n---\n"), /指令正文/);
});

test("ZIP 图片包支持存储与 Deflate 文件，跳过非图片条目", async () => {
  const { deflateRawSync } = require("node:zlib");
  const { fileSources } = loadModule("sticker-import");
  const local = [];
  const directory = [];
  let offset = 0;
  for (const [name, content, compress] of [["开心.png", "image-one", true], ["难过.gif", "image-two", false], ["README.txt", "readme", false]]) {
    const nameBytes = Buffer.from(name);
    const raw = Buffer.from(content);
    const payload = compress ? deflateRawSync(raw) : raw;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(compress ? 8 : 0, 8);
    head.writeUInt32LE(payload.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    local.push(head, nameBytes, payload);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(compress ? 8 : 0, 10);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, nameBytes);
    offset += head.length + nameBytes.length + payload.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(3, 8);
  end.writeUInt16LE(3, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  const images = await fileSources(new File([...local, ...directory, end], "表情.zip"));
  assert.deepEqual(images.map((item) => item.name), ["开心", "难过"]);
  assert.deepEqual(await Promise.all(images.map((item) => item.blob.text())), ["image-one", "image-two"]);
});

test("网易云逐句歌词支持多时间戳、翻译、前奏以及拖回上一句", () => {
  const { parseLyrics, lineAt, songTime } = loadModule("cloud-music");
  const lines = parseLyrics("[ar:乐队]\n[02:03.2][00:02.32]海面\n[00:09.15]月光", "[00:09.150]moonlight");
  assert.deepEqual(lines.map(l => [l.ms, l.translation]), [[2320, ""], [9150, "moonlight"], [123200, ""]]);
  assert.deepEqual([0, 2320, 9149, 9150, 130000, 4500].map(ms => lineAt(lines, ms)), [-1, 0, 0, 1, 2, 0]);
  assert.equal(songTime(123200), "2:03");
});

function musicFixture({ expiresIn, activated = false } = {}) {
  const song = id => ({ id, name: "歌" + id, artists: "乐队", album: "晚安", cover: "https://cover.example/" + id, durationMs: 200000 });
  const posts = [], history = [], urls = [], handlers = {}, warnings = [], storage = new Map();
  let elapsed = 0, now = Date.now();
  let resolveOld, subscribe;
  const globals = {
    window: Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
    Date: class extends Date { static now() { return now; } },
    console: { warn: (...args) => warnings.push(args), info() {} },
    MediaMetadata: class { constructor(value) { Object.assign(this, value); } },
    navigator: { userActivation: { isActive: activated }, mediaSession: { setActionHandler: (action, fn) => { handlers[action] = fn; }, setPositionState() {} } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
  };
  const openPlayer = () => loadTypeScript(path.join(__dirname, "../lib/cloud-player.ts"), globals, name => {
    if (name === "react") return { useSyncExternalStore: (listen, read) => { subscribe = listen; return read(); } };
    if (name === "./background-audio") return { bridgeBackgroundAudio() {}, pauseBackgroundAudio() {}, playBackgroundAudio() {}, primeBackgroundAudio() {} };
    if (name === "./cloud-music" || name === "./cloud-queue") return loadModule(name.slice(2));
    if (name === "./cloud-listening") return loadTypeScript(path.join(__dirname, "../lib/cloud-listening.ts"),
      { ...globals, performance: { now: () => elapsed } }, () => ({ musicPost: async (_route, row) => { history.push(row); } }));
    assert.equal(name, "./music-api");
    return {
      musicPost: async (route, body) => { assert.equal(route, "now"); posts.push(body); },
      musicGet: async (route, params) => {
        if (route === "personal_fm") return [song(99)];
        if (route === "lyric") return { original: "[00:00]开始\n[00:59]夜色", translation: "" };
        assert.equal(route, "song/url/v1");
        urls.push(params);
        if (params.id === 1) await new Promise(resolve => { resolveOld = resolve; });
        return { url: "https://cdn.example/" + params.id + "/" + urls.length, expiresIn };
      },
    };
  });
  const player = openPlayer();
  class AudioElement extends EventTarget {
    currentTime = 0; duration = 200; readyState = 1; paused = true; ended = false;
    loads = 0; plays = 0; pauses = 0; error = null;
    sources = [];
    set src(value) { this.sources.push(value); this.currentSrc = value; this.error = null; this.ended = false; this.currentTime = 0; }
    getAttribute() { return this.currentSrc || null; }
    get src() { return this.currentSrc; }
    removeAttribute() { this.src = ""; }
    load() { this.loads++; this.error = null; this.ended = false; this.currentTime = 0; }
    async play() { this.plays++; this.paused = false; this.dispatchEvent(new Event("loadedmetadata")); this.dispatchEvent(new Event("playing")); }
    pause() { this.pauses++; this.paused = true; this.dispatchEvent(new Event("pause")); }
  }
  const audio = new AudioElement();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const mountView = listener => { player.useCloudPlayer(); return subscribe(listener); };
  return { openPlayer, player, audio, song, history, posts, urls, handlers, warnings, storage, tick, window: globals.window, mediaSession: globals.navigator.mediaSession,
    resolveOld: () => resolveOld(), elapse: ms => { elapsed += ms; }, advanceClock: ms => { now += ms; }, mountView };
}

test("音乐主色立即通知界面，设置页使用本页主色，重新打开仍沿用选择", () => {
  const { player, openPlayer, audio, mountView } = musicFixture();
  const detach = player.bindCloudAudio(audio, () => {});
  let screenColor;
  const leave = mountView(() => { screenColor = player.useCloudPlayer().color; });
  player.configureCloud({ color: "#4a6380" });
  assert.equal(screenColor, "#4a6380");
  leave();
  detach();
  const reopened = openPlayer();
  const close = reopened.bindCloudAudio(audio, () => {});
  assert.equal(reopened.useCloudPlayer().color, "#4a6380");
  close();
  const css = require("postcss").parse(["../app/cloud-music.css", "../app/music/music.css"].map(file => fs.readFileSync(path.join(__dirname, file), "utf8")).join("\n"));
  const theme = css.nodes.find(rule => rule.selector === ".cm-app");
  for (const prop of ["--ios-action", "--ios-icon-fg"]) {
    assert.equal(theme.nodes.find(decl => decl.prop === prop).value, "var(--music-ac)");
  }
  assert.equal(theme.nodes.find(decl => decl.prop === "--ios-switch-on").value, "#34c759");
  css.walkRules(rule => {
    if (rule.selector.includes(".cm-art") || rule.selector.includes(".room-avatar")) {
      assert.ok(!rule.nodes.some(decl => decl.prop === "filter"), rule.selector);
    }
  });
});

test("音乐切页或恢复页面不重取音源，暂停和播放均保持进度", async () => {
  const { player, audio, song, urls, window, handlers, tick, resolveOld, mountView } = musicFixture();
  const detach = player.bindCloudAudio(audio, () => {});
  try {
    player.playList([song(1)]);
    player.toggleCloud(); // Another play request while the first URL is pending.
    assert.equal(urls.length, 1);
    resolveOld(); await tick();
    player.seekCloud(49000);
    audio.currentTime = 60;
    audio.dispatchEvent(new Event("timeupdate"));
    const counts = () => [audio.loads, audio.pauses, audio.plays, urls.length];
    const visit = () => {
      const leave = mountView(() => {});
      window.dispatchEvent(new Event("pageshow"));
      player.configureCloud({ aware: true, allowControl: true });
      audio.dispatchEvent(new Event("loadedmetadata"));
      audio.dispatchEvent(new Event("error")); // queued event, no error on this source
      leave();
    };
    let before = counts();
    visit();
    handlers.play();
    assert.deepEqual(counts(), before);
    assert.equal(player.useCloudPlayer().positionMs, 60000);
    assert.equal(player.useCloudPlayer().playing, true);
    handlers.pause();
    before = counts();
    visit();
    assert.deepEqual(counts(), before);
    assert.equal(player.useCloudPlayer().positionMs, 60000);
    assert.equal(player.useCloudPlayer().playing, false);
  } finally { detach(); }
});

test("网易云共享播放器的队列、过期换址、锁屏、FM 和跨次恢复", async () => {
  const { player, audio, song, posts, history, urls, handlers, storage, tick, elapse, resolveOld } = musicFixture();
  let detach = player.bindCloudAudio(audio, () => {});
  try {
    player.playList([song(1), song(2)], 0);
    player.playList([song(1), song(2)], 1);
    await tick();
    resolveOld(); await tick();
    assert.match(audio.src, /\/2\//);
    assert.equal(player.useCloudPlayer().playing, true);
    elapse(8500);
    handlers.seekto({ seekTime: 65 });
    handlers.pause();
    assert.equal(posts.at(-1).playing, false);
    assert.equal(posts.at(-1).currentLyric, "夜色");
    player.receiveSong("echo-gen", song(3)); player.receiveSong("echo-gen", song(3));
    assert.deepEqual(player.useCloudPlayer().queue.map(s => s.id), [1, 2, 3]);
    elapse(60000);
    audio.error = { code: 2 };
    audio.dispatchEvent(new Event("error")); await tick();
    assert.equal(urls.filter(p => p.id === 2).length, 1);
    assert.equal(player.useCloudPlayer().playing, false);
    handlers.play(); await tick();
    assert.equal(urls.filter(p => p.id === 2).length, 2);
    assert.equal(audio.currentTime, 65);
    elapse(7500);
    audio.error = { code: 2 };
    audio.dispatchEvent(new Event("error")); await tick();
    assert.equal(urls.filter(p => p.id === 2).length, 2);
    assert.match(player.useCloudPlayer().error, /重试/);
    player.playList([song(8)], 0, true); await tick();
    assert.deepEqual(history.map(({ id, listenedSec }) => [id, listenedSec]), [[2, 16]]);
    audio.ended = true;
    audio.dispatchEvent(new Event("ended")); await tick();
    assert.deepEqual(player.useCloudPlayer().queue.map(s => s.id), [8, 99]);
    player.configureCloud({ color: "#8a5a6b", level: "lossless", mode: "单曲循环" }); await tick();
    handlers.seekto({ seekTime: 52 }); handlers.pause();
    detach(); detach = player.bindCloudAudio(audio, () => {});
    const restored = player.useCloudPlayer();
    assert.deepEqual([restored.index, restored.positionMs, restored.playing, restored.color, restored.level], [1, 52000, false, "#8a5a6b", "lossless"]);
    assert.ok(!storage.get("echo-cloud-music-v1").includes("cdn.example"));
    player.receivePlayerCommand("c1", { action: "queue_add", position: "next", song: song(12) });
    player.receivePlayerCommand("c1", { action: "queue_add", position: "next", song: song(12) });
    player.receivePlayerCommand("c2", { action: "queue_add", position: "end", song: song(13) });
    assert.deepEqual(player.useCloudPlayer().queue.map(s => s.id), [8, 99, 12, 13]);
    player.receivePlayerCommand("c3", { action: "skip" }); await tick();
    assert.equal(player.cloudMusicNow().songId, 12);
    player.receivePlayerCommand("c4", { action: "pause" });
    assert.equal(player.useCloudPlayer().playing, false);
    player.receivePlayerCommand("c5", { action: "resume" }); await tick();
    assert.equal(player.useCloudPlayer().playing, true);
    player.configureCloud({ allowControl: false });
    player.receivePlayerCommand("c6", { action: "play_now", song: song(18) });
    assert.equal(player.cloudMusicNow().songId, 12);
    player.configureCloud({ allowControl: true });
    player.receivePlayerCommand("c6", { action: "play_now", song: song(18) });
    player.receivePlayerCommand("c7", { action: "play_now", song: song(19) }); await tick();
    assert.equal(player.cloudMusicNow().songId, 19);
    assert.deepEqual(history.map(row => row.id), [2]);
  } finally { detach(); }
});

test("自动连播的 ended 回调是同步的", () => {
  const file = path.join(__dirname, "../lib/cloud-player.ts");
  const ast = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  let ended;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "ended") ended = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(ended);
  assert.ok(!ended.modifiers?.some(node => node.kind === ts.SyntaxKind.AsyncKeyword));
  function noAwait(node) {
    assert.ok(!ts.isAwaitExpression(node));
    ts.forEachChild(node, noAwait);
  }
  noAwait(ended);
});

test("后台直接用已预取音源，顺序、随机、房间插队、单曲和私人 FM 均在音频事件内续播", async () => {
  for (const mode of ["列表循环", "随机播放", "单曲循环", "私人 FM", "一起听"]) {
    const { player, audio, song, tick, mediaSession, warnings, urls, window } = musicFixture({ activated: true });
    const detach = player.bindCloudAudio(audio, () => {});
    try {
      if (mode === "一起听") player.setCloudRoom("room-test");
      else if (mode !== "私人 FM") player.configureCloud({ mode });
      player.playList(mode === "私人 FM" ? [song(2)] : [song(2), song(3)], 0, mode === "私人 FM");
      await tick();
      if (mode === "一起听") {
        player.receiveSong("room-track", song(4), "next");
        await tick();
      }
      window.dispatchEvent(new Event("pagehide"));
      const before = { plays: audio.plays, pauses: audio.pauses, loads: audio.loads, urls: urls.length, sources: audio.sources.length };
      audio.currentTime = 200;
      audio.ended = true;
      audio.paused = true;
      audio.dispatchEvent(new Event("ended"));
      const expected = { "列表循环": 3, "随机播放": 3, "单曲循环": 2, "私人 FM": 99, "一起听": 4 }[mode];
      assert.equal(player.cloudMusicNow().songId, expected, mode);
      assert.match(audio.src, new RegExp("/" + expected + "/"), mode);
      assert.deepEqual(mediaSession.metadata.artwork, [{ src: song(expected).cover }], mode);
      assert.equal(audio.plays, before.plays + 1, mode);
      assert.equal(audio.currentTime, 0, mode);
      assert.deepEqual([audio.pauses, audio.loads, urls.length], [before.pauses, before.loads, before.urls], mode);
      assert.ok(audio.sources.slice(before.sources).every(src => src.startsWith("https://")), mode);
      assert.deepEqual(warnings, [], mode);
    } finally { detach(); }
  }
});

test("后台音频时钟提前刷新地址，播放到 ended 才切歌", async () => {
  const { player, audio, song, tick, urls, advanceClock, window } = musicFixture({ expiresIn: 60 });
  const detach = player.bindCloudAudio(audio, () => {});
  try {
    player.playList([song(2), song(3), song(4)]);
    await tick();
    window.dispatchEvent(new Event("pagehide"));
    for (const seconds of [32, 32, 32, 32, 32, 32]) {
      advanceClock(seconds * 1000);
      audio.currentTime += seconds;
      audio.dispatchEvent(new Event("timeupdate"));
      await tick();
    }
    assert.ok(urls.filter(({ id }) => id === 3).length > 1);
    const nextLookups = urls.filter(({ id }) => id === 3).length;
    audio.currentTime = 199.7;
    audio.dispatchEvent(new Event("timeupdate"));
    assert.match(audio.src, /\/2\//);
    assert.equal(urls.filter(({ id }) => id === 3).length, nextLookups);
    audio.ended = true;
    audio.dispatchEvent(new Event("ended"));
    assert.match(audio.src, /\/3\//);
  } finally { detach(); }
});

test("后台地址未就绪时保留共享音频的真实 src，记录未命中后才异步取地址", async () => {
  const { player, audio, song, tick, resolveOld, warnings } = musicFixture({ activated: true });
  const detach = player.bindCloudAudio(audio, () => {});
  try {
    player.playList([song(2), song(1)]);
    await tick();
    const before = audio.sources.slice();
    audio.currentTime = 199.7;
    audio.dispatchEvent(new Event("timeupdate"));
    assert.deepEqual(audio.sources, before);
    assert.equal(warnings.length, 0);
    audio.ended = true;
    audio.paused = true;
    audio.dispatchEvent(new Event("ended"));
    assert.deepEqual(audio.sources, before);
    assert.equal(audio.loads, 0);
    assert.equal(audio.pauses, 0);
    assert.match(warnings[0][0], /预取未命中/);
    audio.dispatchEvent(new Event("ended"));
    assert.equal(warnings.length, 1, "同一个音源只处理一次曲终");
    resolveOld();
    await tick();
    assert.deepEqual(audio.sources.slice(before.length), [audio.src]);
    assert.match(audio.src, /\/1\//);
  } finally { detach(); }
});

test("推送登记失败保留本机订阅，登录补登记复用同一订阅", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const key = Uint8Array.of(1, 2, 3);
  const publicKey = Buffer.from(key).toString("base64url");
  let subscribed = false, registered = false, fail = true;
  const subscription = {
    endpoint: "https://push.example/subscription",
    options: { applicationServerKey: key.buffer },
    toJSON() { return { endpoint: this.endpoint }; },
    async unsubscribe() { subscribed = false; return true; },
  };
  const registration = { pushManager: {
    getSubscription: async () => subscribed ? subscription : null,
    subscribe: async () => { subscribed = true; return subscription; },
  } };
  const window = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }), PushManager: {}, Notification: {}, setTimeout, clearTimeout });
  const serviceWorker = { getRegistration: async () => registration, ready: Promise.resolve(registration) };
  const Notification = { permission: "granted", requestPermission: async () => "granted" };
  const { enablePush, getPushState, registerPushIfWanted, disablePush } = loadTypeScript(
    path.join(__dirname, "../lib/push.ts"), { localStorage, navigator: { userAgent: "iPhone", serviceWorker }, window, Notification }, () => ({
      ApiError: class ApiError extends Error {},
      api: {
        getPushVapid: async () => ({ publicKey }),
        pushSubscriptionStatus: async () => ({ publicKey, registered }),
        subscribePush: async () => { if (fail) throw new Error("登记暂时失败"); registered = true; },
        unsubscribePush: async () => { registered = false; },
      },
    }),
  );
  await assert.rejects(enablePush(), /登记暂时失败/);
  assert.deepEqual(await getPushState(), {
    supported: true, permission: "granted", enabled: true, subscribed: true, registered: false, error: "登记暂时失败",
  });
  fail = false;
  await registerPushIfWanted();
  assert.equal((await getPushState()).registered, true);
  await disablePush();
  await registerPushIfWanted();
  assert.equal((await getPushState()).subscribed, false);
});

test("系统中断后续播原曲，手动恢复后也保留下一次系统中断的恢复能力", async () => {
  const { player, audio, song, tick, window, handlers } = musicFixture();
  const detach = player.bindCloudAudio(audio, () => {});
  try {
    player.playList([song(2), song(3)]);
    await tick();
    handlers.pause();
    handlers.play();
    audio.currentTime = 37;
    audio.pause();
    window.dispatchEvent(new Event("online"));
    await tick();
    assert.equal(player.cloudMusicNow().songId, 2);
    assert.equal(audio.currentTime, 37);
    assert.equal(audio.paused, false);
  } finally { detach(); }
});

test("旧音乐聊天链接跳转到一起听，主聊天和其他音乐链接仍可直接打开", () => {
  const { NextRequest } = require("next/server");
  const { middleware } = loadTypeScript(path.join(__dirname, "../middleware.ts"), {}, require);
  const origin = "https://echo.example";
  for (const [source, expected] of [
    ["/music/chat", "/music?view=together"],
    ["/music?tab=chat", "/music?view=together"],
    ["/music?view=chat", "/music?view=together"],
    ["/music/chat?view=chat&tab=chat&from=mine", "/music?view=together&from=mine"],
    ["/music?view=mine&tab=chat", "/music?view=together"],
  ]) {
    const response = middleware(new NextRequest(origin + source));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), origin + expected);
  }
  for (const source of ["/music", "/music?view=together", "/music?view=mine", "/music?view=search&tab=other", "/chat?tab=chat", "/music/room-style?view=chat"]) {
    const response = middleware(new NextRequest(origin + source));
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-middleware-next"), "1");
  }
});

test("收到历史歌卡保留元数据，旧桌面追加音乐入口，旧音乐组件迁移到中号玻璃，所有尺寸可选", () => {
  const card = { type: "song", id: 7, name: "夜航", artists: "乐队", cover: "", album: "", durationMs: 90000 };
  assert.deepEqual(loadModule("chat-history").hydrateHistoryMessage({ role: "echo", text: "", card }).card, card);
  const { APPS, newWidget, defaultBeauty, migrateBeauty } = loadModule("beauty-data");
  assert.equal(APPS.music.href, "/music");
  const old = defaultBeauty();
  old.items = old.items.filter(it => it.app !== "music");
  assert.equal(migrateBeauty(old).items.filter(it => it.app === "music").length, 1);
  assert.equal(newWidget("cloudmusic", "s").size, "m");
  const { MUSIC_WIDGETS } = loadModule("music-widget");
  const { cleanHomeItems } = loadModule("beauty-data");
  for (const type of ["music", "cloudmusic"]) {
    assert.deepEqual(cleanHomeItems([{ id: "w-old", kind: "w", type, size: "s", page: 3 }]),
      [{ id: "w-old", kind: "w", type, size: "m", bg: "glass", page: 3, musicStyle: "a", op: null }]);
    for (const { id, size } of MUSIC_WIDGETS) {
      const added = newWidget(type, size, undefined, id);
      assert.equal(added.musicStyle, id);
      assert.equal(added.size, size);
      assert.deepEqual(cleanHomeItems([added]), [{ ...added, op: null }]);
      const saved = JSON.parse(JSON.stringify({ items: [{ ...added, musicShowLyrics: false }] }));
      assert.equal(migrateBeauty(saved).items.find(item => item.id === added.id).musicShowLyrics, false);
    }
  }
});

test("一起听 CSS 逐项限定在房间，保留相对图片、数据图片和媒体规则", () => {
  const { scopedCss } = loadModule("scoped-css");
  const safe = scopedCss(`
    @import "external.css";
    @font-face {font-family: other;src:url(other.woff2)}
    :root, .room-echo, [data-echo-room]>.room-player { color: #222 }
    [data-echo-room] ~ .outside, :scope + .outside, & .nest {display:none}
    @media (min-width:300px) { .room-player{background:url(../assets/album.png)} }
    .one { background:url('data:image/png;base64,AAAA'); position:relative }
    .two { position:fixed; background-image:url(https://example.org/img); cursor:url(//example.org/c),pointer }
    .three { background-image:image-set("https://example.org/img" 1x); position:var(--position) }
    .four { background-image:u\\72l("https://example.org/img"); position:f\\69xed }
  `, "room");
  assert.match(safe, /\[data-echo-room\],\[data-echo-room\] \.room-echo,\[data-echo-room\]>\.room-player\{color:#222;/);
  assert.match(safe, /@media[^}]+\[data-echo-room\] \.room-player\{background:url\(\.\.\/assets\/album\.png\)/);
  assert.match(safe, /data:image\/png;base64,AAAA/);
  assert.match(safe, /position:relative/);
  assert.doesNotMatch(safe, /outside|nest|fixed|example|import|font-face|--position|\.two|\.three|\.four/);
  assert.equal(scopedCss(safe, "room"), safe);
  assert.equal(scopedCss("div { invalid", "room"), "");
});

test("一起听取色器往返 HEX、色相与透明度，包括透明黑色", () => {
  const { hexToPicker, pickerHex, readHex, withOpacity } = loadModule("room-color");
  assert.deepEqual(readHex("#abc8"), { hex: "#AABBCC", opacity: 53 });
  assert.equal(readHex("url(red)"), null);
  assert.equal(withOpacity("#AA3300", 50), "#AA330080");
  for (const hex of ["#00000000", "#FFFFFF", "#FF0000", "#00FF0080", "#0000FF", "#D19DBB"]) {
    assert.equal(pickerHex(hexToPicker(hex)), hex);
  }
  assert.equal(pickerHex({ h: 180, s: 1, v: 1, opacity: 100 }), "#00FFFF");
});

test("一起听预设只保存在本机，增改删和内置保护经过同一个读取边界", () => {
  const { builtins, initialShelf, activePreset, addPreset, renamePreset, replacePreset, deletePreset, readShelf } = loadModule("room-style");
  const original = JSON.stringify(builtins);
  const added = addPreset(initialShelf, { ...builtins[0], name: " 我的 " }, "mine");
  assert.equal(activePreset(added).name, "我的");
  const renamed = renamePreset(added, "mine", "雨天");
  const updated = replacePreset(renamed, "mine", { ...activePreset(renamed), css: ".room-echo {padding:1em}" });
  assert.deepEqual(readShelf(JSON.stringify(updated)), updated);
  assert.deepEqual(deletePreset(updated, "mine"), initialShelf);
  for (const op of [() => renamePreset(added, "night", "删除"), () => deletePreset(added, "default"),
    () => replacePreset(added, "default", builtins[1]), () => addPreset(added, builtins[1], "mine")]) assert.throws(op);
  assert.throws(() => addPreset(added, { ...builtins[0], colors: { ...builtins[0].colors, mine: "red;}" } }, "invalid"));
  const recovered = readShelf(JSON.stringify({ active: "missing", presets: [null, ...builtins, ...updated.presets] }));
  assert.deepEqual(recovered, { active: "default", presets: updated.presets });
  assert.equal(JSON.stringify(builtins), original);
});

test("一起听 ZIP 包含完整目录和实际样式，ZIP 和 JSON 都能还原同一份预设", async () => {
  const { builtins } = loadModule("room-style");
  const { themeZip, themeJson, importTheme } = loadModule("room-style-archive");
  const { zipEntries, zipStore } = loadModule("zip");
  const preset = { ...builtins[1], name: "我的夜谈", css: ".room-mine { border-radius: 21px; }" };
  const { id, ...theme } = preset;
  const file = themeZip(theme);
  const entries = await zipEntries(file, () => true);
  assert.deepEqual(entries.map(e => e.name), ["", "theme.json", "css/", "css/base.css", "css/room.css", "css/bubbles.css",
    "css/player.css", "css/custom.css", "assets/", "assets/images/", "assets/fonts/"].map(path => "echo-room-theme/" + path));
  assert.match(await entries[3].blob.text(), /--room-background: #252528/);
  assert.match(await entries[7].blob.text(), /\[data-echo-room\] \.room-mine\{border-radius:21px;\}/);
  assert.deepEqual(await importTheme(file), theme);
  const json = new File([themeJson(theme)], "theme.json");
  assert.deepEqual(await importTheme(json), theme);
  const modified = new File([zipStore([{ name: "theme.json", text: await json.text() },
    { name: "css/custom.css", text: ".room-player { color: gray; }" }])], "changed.zip");
  assert.equal((await importTheme(modified)).css, ".room-player { color: gray; }");
  await assert.rejects(importTheme(new File(["{}"], "theme.json")), /无法识别/);
});

test("桌面染色压低荧光色饱和度，正文和次要文字满足 WCAG", () => {
  const { adaptTint, contrastRatio, tintProgress, tintVariables } = loadModule("tint-adapt");
  const extremes = ["#39FF14", "#FF00FF", "#00FFFF", "#FFFF00", "#000000", "#FFFFFF", "#f4a1c3", "#123", "#bada55"];
  const composite = (color, alpha, background) => "#" + color.slice(1).match(/../g).map(channel =>
    Math.round(parseInt(channel, 16) * alpha + background * (1 - alpha)).toString(16).padStart(2, "0")).join("");
  for (const hex of extremes) for (const mode of ["auto", "light", "dark", "black"]) {
    const result = adaptTint(hex, mode);
    for (const key of ["text", "subtext", "accent"]) {
      assert.ok(contrastRatio(result[key], result.surface) >= 4.5, `${hex} ${mode} ${key}`);
      for (const background of [0, 255]) {
        const glass = composite(result.surface, .89, background);
        assert.ok(contrastRatio(result[key], glass) >= 4.5, `${hex} ${mode} ${key} over ${background}`);
      }
    }
    assert.notEqual(result.surface.toLowerCase(), hex.toLowerCase());
    assert.notEqual(result.tint.toLowerCase(), hex.toLowerCase());
    const glass = composite(result.surface, .94, mode === "light" ? 0 : 255);
    for (const progress of ["#E8757C", "#8EB6F5", "#E7A1BC", "#78C9A1"]) {
      assert.ok(contrastRatio(tintProgress(progress, glass), glass) >= 4.5);
    }
  }
  assert.notEqual(tintVariables("#00FFFF", 70)["--feature-tint"], tintVariables("#FF00FF", 70)["--feature-tint"]);
  assert.equal(tintVariables("#00FFFF", 0)["--feature-light-tint"], tintVariables("#FF00FF", 0)["--feature-light-tint"]);
});

test("悬浮球 500ms 长按、拖动阈值与松手分类各自明确", () => {
  const { pressAction } = loadModule("floating-lyrics");
  const start = { x: 10, y: 10 };
  assert.equal(pressAction(start, { x: 13, y: 13 }, 499), "tap");
  assert.equal(pressAction(start, start, 500), "long");
  assert.equal(pressAction(start, { x: 16, y: 10 }, 80), "drag");
  assert.equal(pressAction(start, { x: 19, y: 10 }, 700), "drag");
  assert.equal(pressAction(start, start, 700, true), "drag");
  assert.equal(pressAction(start, { x: 19, y: 10 }, 701, false, true), "consumed");
});

test("歌词胶囊优先左右、够不到才放上方，而且固定拖动会夹进当前视口", () => {
  const { placeOverlay, clampOverlay } = loadModule("floating-lyrics");
  const view = { x: 0, y: 20, width: 390, height: 700 }, size = { width: 269, height: 52 };
  const ball = { x: 333, y: 680, width: 46, height: 46 };
  assert.deepEqual(placeOverlay(ball, size, view), { side: "left", x: 55, y: 658 });
  assert.equal(placeOverlay({ ...ball, x: 10 }, size, view).side, "right");
  assert.equal(placeOverlay({ ...ball, x: 175 }, size, view).side, "above");
  assert.equal(placeOverlay({ ...ball, x: 175, y: 34 }, size, view).side, "below");
  assert.deepEqual(clampOverlay({ x: -20, y: 812 }, size, view), { x: 10, y: 658 });
});

test("逐字计时优先，逐行歌词按段插值并可倒回", () => {
  const { parseLyrics } = loadModule("cloud-music");
  const { sungFraction } = loadModule("floating-lyrics");
  const [line] = parseLyrics("", "[1003,1900]翻译", '{"t":0,"c":[]}\n[1000,2000](1000,300,0)雨(1900,1000,0)停');
  assert.equal(line.text, "雨停");
  assert.equal(line.translation, "翻译");
  assert.equal(sungFraction(line, undefined, 1450, 3000), .5);
  assert.equal(sungFraction(line, undefined, 2400, 3000), .75);
  assert.equal(sungFraction(line, undefined, 1000, 3000), 0);
  assert.equal(sungFraction(line, undefined, 3100, 3000), 1);
  const [first, next] = parseLyrics("[00:01]雨\n[00:05]停", "");
  assert.equal(sungFraction(first, next, 2000, 6000), .25);
  assert.equal(sungFraction(next, undefined, 5500, 6000), .5);
  const [early] = parseLyrics("[offset:+250]\n[00:01]雨", "[offset:+100]\n[00:00.85]Rain");
  assert.equal(early.ms, 750);
  assert.equal(early.translation, "Rain");
});

test("文件卡片保留长名后缀，识别预览能力，ZIP 进度可取消", async () => {
  const { fileNameParts, fileCardKind, fileSize, collectDownload } = loadModule("file-card");
  assert.deepEqual(fileNameParts("短文件.pdf"), { head: "短文件", tail: ".pdf" });
  const longName = "2026秋季学期四十页期末复习资料与批注及补充练习修订完整版.pdf";
  const { head, tail } = fileNameParts(longName);
  assert.match(head, /^2026/);
  assert.equal(tail, "订完整版.pdf");
  assert.equal(head + tail, longName);
  for (const [name, preview] of [["a.PDF", "pdf"], ["b.JPG", "image"], ["c.MD", "text"], ["d.m4a", "audio"], ["e.zip", undefined], ["f.bak", undefined]]) {
    assert.equal(fileCardKind(name).preview, preview);
  }
  assert.equal(fileSize(1572864), "1.5 MB");
  const a = new AbortController(), bytes = [];
  const stream = new ReadableStream({ start(c) { c.enqueue(Uint8Array.of(1, 2)); c.enqueue(Uint8Array.of(3)); c.close(); } });
  const output = await collectDownload(stream, a.signal, read => bytes.push(read), "application/zip");
  assert.equal(output.type, "application/zip");
  assert.deepEqual([...new Uint8Array(await output.arrayBuffer())], [1, 2, 3]);
  assert.deepEqual(bytes, [2, 3]);
  let cancelled = false;
  const unfinished = new ReadableStream({ start(c) { c.enqueue(Uint8Array.of(1)); }, cancel() { cancelled = true; } });
  await assert.rejects(collectDownload(unfinished, a.signal, () => a.abort(), "application/zip"), { name: "AbortError" });
  assert.equal(cancelled, true);
});

test("一起听只拆呈现文字，保留标点和段落顺序", () => {
  const { splitRoomReply, showRoomTime } = loadModule("room-bubbles");
  const long = "嗯，我也听出来了。钢琴底下垫了一层很轻的白噪音。像窗外的雨声被一起录进去了！你那边下雨了吗？";
  assert.equal(splitRoomReply(long).length, 4);
  assert.equal(splitRoomReply(long).join(""), long);
  assert.deepEqual(splitRoomReply("你好\n\n再见。"), ["你好", "再见。"]);
  assert.equal(showRoomTime(100000, 20000), false);
  assert.equal(showRoomTime(260000, 20000), true);
});

test("顺序、随机、单曲、一起听插队和 FM 的下一首与音源过期", () => {
  const { queueCandidates, streamExpiresAt, streamFresh } = loadModule("cloud-queue");
  const next = (mode, count = 0, fm = false, index = 1, ended = true, delta = 1) => queueCandidates(4, index, count, mode, delta, ended, fm, () => 0);
  assert.deepEqual(next("列表循环"), [2, 3, 0]);
  assert.deepEqual(next("列表循环", 0, false, 0, false, -1), [3, 2, 1]);
  assert.deepEqual(next("随机播放"), [3, 0, 2]);
  assert.deepEqual(next("随机播放", 2), [2, 3, 0]);
  assert.deepEqual(next("单曲循环"), [1, 2, 3, 0]);
  assert.deepEqual(next("单曲循环", 1), [2, 3, 0]);
  assert.deepEqual(next("单曲循环", 0, false, 1, false), [2, 3, 0]);
  assert.deepEqual(next("列表循环", 0, true, 3), []);
  assert.equal(streamExpiresAt(1000, 30), 31000);
  assert.equal(streamExpiresAt(1000, -1), 61000);
  assert.equal(streamFresh(31000, 25999), true);
  assert.equal(streamFresh(31000, 26000), false);
});

test("后台 ended 在事件内同步接上已预取的下一首", async () => {
  const { player, audio, song, urls, tick } = musicFixture();
  const detach = player.bindCloudAudio(audio, () => {});
  try {
    player.playList([song(2), song(3)]);
    await tick();
    assert.ok(urls.some(({ id }) => id === 3), "下一首提前取得播放地址");
    const count = audio.plays;
    audio.ended = true;
    audio.dispatchEvent(new Event("ended"));
    assert.equal(audio.plays, count + 1);
    assert.match(audio.src, /\/3\//);
  } finally { detach(); }
});

test("Dock 拖动排序，满位交换，并能拖回桌面", () => {
  const items = ["one", "two"].map(gridApp);
  const dock = ["a", "b", "c", "d"].map(gridApp);
  const reorder = mountHomeGrid(items, dock);
  reorder.down("a", reorder.dockAt(0));
  reorder.move(reorder.dockAt(2));
  reorder.up(reorder.dockAt(2));
  assert.deepEqual(tileIds(reorder.saved().dockOrder), ["b", "c", "a", "d"]);

  const swap = mountHomeGrid(items, dock);
  swap.down("one", swap.at("one"));
  swap.move(swap.dockAt(1));
  swap.up(swap.dockAt(1));
  assert.deepEqual(tileIds(swap.drops[0].layout), ["b", "two"]);
  assert.deepEqual(tileIds(swap.saved().dockOrder), ["a", "one", "c", "d"]);

  const move = mountHomeGrid(items, dock);
  move.down("b", move.dockAt(1));
  move.move(move.at("one"));
  move.up(move.at("one"));
  assert.deepEqual(tileIds(move.drops[0].layout), ["b", "one", "two"]);
  assert.deepEqual(tileIds(move.saved().dockOrder), ["a", "c", "d"]);
});

test("空白页在布局中可单独保存和删除，旧 Dock 默认顺序保留", () => {
  const { migrateBeauty } = loadModule("beauty-data");
  const home = mountHomeGrid([gridApp("one")]);
  home.pageControl("add");
  assert.equal(home.grid.PG.cur, 1);
  assert.equal(home.saved().savedPages, 2);
  const saved = migrateBeauty({ desktop: { pageCount: home.saved().savedPages, dock: [] } });
  assert.equal(saved.desktop.pageCount, 2);
  assert.deepEqual(saved.desktop.dock, []);
  assert.deepEqual(migrateBeauty({ desktop: {} }).desktop.dock.map(app => app.app), ["chat", "workbench", "memory", "album"]);
  home.pageControl("remove");
  assert.equal(home.saved().savedPages, 1);
});

test("旧表情按 role 选方向，空点只回复本会话所有尚未回复的用户消息", () => {
  const { composerAction, pendingUserMessages, messageSide } = loadModule("chat-send");
  const { hydrateHistoryMessage } = loadModule("chat-history");
  assert.equal(composerAction("  "), "reply");
  assert.equal(composerAction("下一首"), "send");
  assert.equal(composerAction("", 1), "send");
  const user = hydrateHistoryMessage({ id: "old-user", role: "user", text: "", sticker: true });
  const echo = hydrateHistoryMessage({ id: "old-echo", role: "echo", text: "[表情:开心]" });
  assert.equal(messageSide(user.role), "me");
  assert.equal(messageSide(echo.role), "ai");
  assert.equal(user.sticker, true);
  assert.equal(echo.expression, "开心");
  const history = [user, echo, { ...user, id: "one" }, { ...echo, proactive: true },
    { ...user, id: "two", text: "第二条" }, { ...user, id: "room", room: "music" }, { ...echo, status: "error" }];
  assert.deepEqual(pendingUserMessages(history).map(m => m.id), ["one", "two"]);
  assert.deepEqual(pendingUserMessages(history, "music").map(m => m.id), ["room"]);
  assert.deepEqual(pendingUserMessages([...history, echo]), []);
});

test("读取缓存复用并发请求，变更后重新读取，切换账号不接收旧结果", async () => {
  const { refreshRead, peekRead, invalidateReads, resetReads } = loadModule("read-cache");
  let runs = 0;
  const fetcher = async () => ++runs;
  assert.deepEqual(await Promise.all([refreshRead("/api/files", fetcher), refreshRead("/api/files", fetcher)]), [1, 1]);
  assert.equal(peekRead("/api/files"), 1);
  invalidateReads("/api/files");
  assert.equal(peekRead("/api/files"), undefined);
  assert.equal(await refreshRead("/api/files", fetcher), 2);
  // 5 秒内复用同一次打开里刚读到的结果；maxAge 0 只合并进行中的请求、不复用
  assert.equal(await refreshRead("/api/files", fetcher), 2);
  assert.equal(await refreshRead("/api/files", fetcher, 0), 3);
  const realNow = Date.now;
  Date.now = () => realNow() + 6_000;
  try {
    assert.equal(peekRead("/api/files"), undefined, "超过 5 秒不再给旧结果");
    assert.equal(await refreshRead("/api/files", fetcher), 4);
  } finally { Date.now = realNow; }
  invalidateReads("/api/files");
  let resolve;
  const old = refreshRead("/api/files", () => new Promise(done => { resolve = done; }));
  resetReads();
  resolve(3);
  await assert.rejects(old, { name: "AbortError" });
  assert.equal(peekRead("/api/files"), undefined);
});

test("聊天记录内存里有一份时只拉新增并合并，合不上或换账号就拉全量", async () => {
  const cache = loadModule("read-cache");
  const { readHistory, applyHistoryReply, historyMirror } = loadTypeScript(path.join(__dirname, "..", "lib", "history-delta.ts"), {},
    (specifier) => { assert.equal(specifier, "./read-cache"); return cache; });
  const urls = [];
  let replies = [];
  const fetchJson = async (url) => { urls.push(url); return replies.shift(); };
  const read = () => readHistory("/api/chat/history", fetchJson, 0);
  const m = (id, text = id) => ({ id, role: "user", text });

  // 冷启动：内存里没有 → 全量（不带 since）
  replies = [{ windowId: "w1", version: "w1.e.3", messages: [m("a"), m("b"), m("c")], remindSwitch: true }];
  const initial = await read();
  assert.deepEqual(initial.messages.map(x => x.id), ["a", "b", "c"]);
  assert.equal(initial.remindSwitch, true);
  assert.deepEqual(urls, ["/api/chat/history"]);

  // 没变：带 since，返回同一份
  const before = historyMirror();
  replies = [{ windowId: "w1", version: "w1.e.3", unchanged: true, remindSwitch: false }];
  const same = await read();
  assert.equal(urls.at(-1), "/api/chat/history?since=w1.e.3");
  assert.equal(same.messages, before.messages);
  assert.equal(same.remindSwitch, false, "关闭换窗提醒时聊天版本不需要变化");

  // 增量：删 b、改 a、加 d（附件信息跟着消息走）、生成中不出现，写完才作为新消息
  replies = [{ windowId: "w1", version: "w1.e.5", delta: true, deleted: ["b"], count: 3, lastId: "d", remindSwitch: true,
    messages: [m("a", "改过"), { ...m("d"), files: [{ name: "a.txt", chars: 1 }] }] }];
  const merged = await read();
  assert.deepEqual(merged.messages.map(x => [x.id, x.text]), [["a", "改过"], ["c", "c"], ["d", "d"]]);
  assert.deepEqual(merged.messages[2].files, [{ name: "a.txt", chars: 1 }]);
  assert.equal(merged.remindSwitch, true);
  assert.equal(applyHistoryReply(merged, { windowId: "w1", version: merged.version, unchanged: true }).remindSwitch,
    undefined, "后端省略提醒时也要清掉旧状态");
  assert.deepEqual(before.messages.map(x => x.id), ["a", "b", "c"], "不改动之前给出去的数组");
  assert.equal(historyMirror().version, "w1.e.5");

  // 重新生成：删掉旧回复、同 id 重新加回来，排到最后
  replies = [{ windowId: "w1", version: "w1.e.6", delta: true, deleted: ["c"], count: 3, lastId: "c", messages: [m("c", "第二版")] }];
  assert.deepEqual((await read()).messages.map(x => [x.id, x.text]), [["a", "改过"], ["d", "d"], ["c", "第二版"]]);

  // 合并后条数对不上：马上补拉全量
  urls.length = 0;
  replies = [
    { windowId: "w1", version: "w1.e.7", delta: true, deleted: [], count: 9, lastId: "x", messages: [m("x")] },
    { windowId: "w1", version: "w1.e.7", messages: [m("a"), m("x")] },
  ];
  assert.deepEqual((await read()).messages.map(x => x.id), ["a", "x"]);
  assert.deepEqual(urls, ["/api/chat/history?since=w1.e.6", "/api/chat/history"]);

  // 切窗口：服务器回 full，整份替换
  replies = [{ windowId: "w2", version: "w2.f.0", full: true, messages: [] }];
  const switched = await read();
  assert.deepEqual([switched.windowId, switched.messages], ["w2", []]);
  assert.equal(switched.remindSwitch, undefined, "旧窗口的提醒不能进入新窗口");
  // 窗口对不上的增量不能合并（补拉全量）
  replies = [
    { windowId: "w3", version: "w3.g.1", delta: true, deleted: [], count: 1, lastId: "z", messages: [m("z")] },
    { windowId: "w3", version: "w3.g.1", messages: [m("q"), m("z")] },
  ];
  assert.deepEqual((await read()).messages.map(x => x.id), ["q", "z"]);

  // 旧后端：不认 since，回的全量也没有 version → 下次照样拉全量
  replies = [{ windowId: "w3", messages: [m("old")] }];
  assert.deepEqual((await read()).messages.map(x => x.id), ["old"]);
  replies = [{ windowId: "w3", messages: [m("old")] }];
  await read();
  assert.equal(urls.at(-1), "/api/chat/history");

  // 换账号 / 登录失效：内存那份清掉，下次冷启动一样拉全量
  replies = [{ windowId: "w3", version: "w3.g.2", messages: [m("q")] }];
  await read();
  cache.resetReads();
  assert.equal(historyMirror(), null);
  replies = [{ windowId: "w3", version: "w3.g.2", messages: [m("q")] }];
  await read();
  assert.equal(urls.at(-1), "/api/chat/history");

  assert.equal(applyHistoryReply(null, { windowId: "w1", unchanged: true, version: "w1.e.1" }), null, "没有底本时 unchanged 不能用");

  // 写入作废一个在途请求后，即使旧窗口的读最后才回来，也不能取代已经确认的新窗口。
  let finishOld;
  const oldRead = readHistory("/api/chat/history", async url => {
    urls.push(url);
    if (!finishOld) return new Promise(resolve => { finishOld = resolve; });
    return { windowId: "w4", version: "w4.h.0", unchanged: true };
  }, 0);
  cache.invalidateReads("/api/chat/history");
  replies = [{ windowId: "w4", version: "w4.h.0", full: true, messages: [] }];
  await read();
  finishOld({ windowId: "w3", version: "w3.g.2", unchanged: true });
  assert.deepEqual((await oldRead).messages, []);
  assert.equal(urls.at(-1), "/api/chat/history?since=w4.h.0");
  assert.equal(historyMirror().windowId, "w4");
});

test("网易云封面只缓存可验证的图片，并限制为 120 张", async () => {
  const { musicCoverUrl } = loadModule("music-cover");
  assert.equal(musicCoverUrl("https://p1.music.126.net/cover?x=1", 96), "https://p1.music.126.net/cover?x=1&param=96y96");
  assert.equal(musicCoverUrl("https://other.example/cover", 96), "https://other.example/cover");
  const entries = new Map();
  let hits = 0;
  let status = 404;
  const worker = loadWorker({
    async fetch() { hits++; return new Response(null, { status, headers: { "content-type": "image/jpeg" } }); },
    caches: {
      async open(key) {
        assert.equal(key, `${worker.cache}-music-covers`);
        return {
          match: async req => entries.get(req.url),
          put: async (req, res) => entries.set(req.url, res),
          keys: async () => [...entries.keys()].map(url => ({ url })),
          delete: async req => entries.delete(req.url),
        };
      },
    },
  });
  async function load(n) {
    let result;
    const writes = [];
    await worker.dispatch("fetch", {
      request: { url: `https://p1.music.126.net/${n}?param=96y96`, method: "GET", mode: "cors", destination: "image" },
      respondWith(promise) { result = promise; },
      waitUntil(promise) { writes.push(promise); },
    });
    const response = await result;
    await Promise.all(writes);
    return response.status;
  }
  assert.equal(await load(0), 404);
  assert.equal(entries.size, 0);
  status = 200;
  assert.equal(await load(0), 200);
  assert.equal(await load(0), 200);
  assert.equal(hits, 2);
  for (let i = 1; i <= 120; i++) await load(i);
  assert.equal(entries.size, 120);
  assert.ok(!entries.has("https://p1.music.126.net/0?param=96y96"));
});

test("聊天壁纸和组件染色随美化 JSON 往返", () => {
  const { defaultBeauty, migrateBeauty, newWidget } = loadModule("beauty-data");
  const beauty = defaultBeauty();
  assert.equal(beauty.chatWallpaper.mode, "desktop");
  const appearance = { mode: "custom", color: "#1a2233", strength: 70, opacity: 55 };
  const widget = newWidget("chat", "s", { style: "c", appearance });
  beauty.items.push(widget);
  beauty.chatWallpaper = { mode: "image", imageKey: "wp:chat-1", color: "#000000", blur: 9, dim: 27 };
  const restored = migrateBeauty(JSON.parse(JSON.stringify(beauty)));
  assert.deepEqual(restored.chatWallpaper, beauty.chatWallpaper);
  assert.deepEqual(restored.items.at(-1).chat.appearance, appearance);
});

test("聊天卡片和胶囊线性变透，无染色时没有白底，旧卡片保留原样式", () => {
  const { chatWidgetAppearance, cleanChatWidget, DEFAULT_CHAT_WIDGET_APPEARANCE } = loadModule("chat-widget");
  const appearance = { ...DEFAULT_CHAT_WIDGET_APPEARANCE, mode: "custom", color: "#1a2233", strength: 100 };
  const styleAt = (opacity) => chatWidgetAppearance({ ...appearance, opacity });
  const alpha = (color) => Number(color.match(/,([\d.]+)\)$/)[1]);
  for (const key of ["--chat-widget-background", "--chat-widget-bubble", "--chat-widget-mine"]) {
    assert.equal(alpha(styleAt(0)[key]), 0);
    assert.equal(alpha(styleAt(50)[key]), alpha(styleAt(100)[key]) / 2);
  }
  assert.equal(alpha(styleAt(100)["--chat-widget-background"]), 1);
  const neutral = chatWidgetAppearance({ ...appearance, strength: 0 })["--chat-widget-background"];
  assert.equal(neutral, "rgba(128,128,128,0.08)");
  assert.equal(chatWidgetAppearance({ ...appearance, mode: "none" })["--chat-widget-background"], neutral);
  const legacy = cleanChatWidget({ style: "b", showMessages: true });
  assert.match(chatWidgetAppearance(legacy.appearance, "#ffffff", [255, 255, 255])["--chat-widget-background"], /^rgba\(/);
  const follow = cleanChatWidget({ appearance: DEFAULT_CHAT_WIDGET_APPEARANCE }).appearance;
  const inherited = chatWidgetAppearance(undefined, "#00aa36", [118, 118, 118], 80, 45);
  assert.deepEqual(chatWidgetAppearance(follow, "#00aa36", [118, 118, 118], 80, 45), inherited);
  assert.notEqual(chatWidgetAppearance(follow, "#00aa36", [118, 118, 118], 0, 45)["--chat-widget-background"], inherited["--chat-widget-background"]);
});

test("聊天卡片和胶囊文字按壁纸与底色叠加后的对比度选色", () => {
  const { chatWidgetAppearance, DEFAULT_CHAT_WIDGET_APPEARANCE } = loadModule("chat-widget");
  const { contrastRatio } = loadModule("tint-adapt");
  const { mix, rgb2hex } = loadModule("color");
  const over = (backdrop, rgba) => {
    const [r, g, b, alpha] = rgba.slice(5, -1).split(",").map(Number);
    return mix(backdrop, [r, g, b], alpha);
  };
  for (const wallpaper of [[32, 32, 32], [118, 118, 118], [230, 230, 230]]) {
    for (const opacity of [0, 25, 50, 75, 100]) {
      const look = chatWidgetAppearance({ ...DEFAULT_CHAT_WIDGET_APPEARANCE, strength: 70, opacity }, "#716398", wallpaper);
      const surface = over(wallpaper, look["--chat-widget-background"]);
      assert.ok(contrastRatio(look["--chat-widget-ink"], rgb2hex(surface)) >= 4.5);
      for (const capsule of ["bubble", "mine"]) {
        const background = over(surface, look[`--chat-widget-${capsule}`]);
        assert.ok(contrastRatio(look[`--chat-widget-${capsule}-ink`], rgb2hex(background)) >= 4.5);
      }
    }
  }
});

test("任务步骤用实际参数映射进行中、完成和失败标题", () => {
  const { stepTitle, mergeStep } = loadModule("chat-steps");
  const search = { id: "search", kind: "search", status: "running", title_args: { query: "今晚天气" } };
  assert.equal(stepTitle(search), "正在搜索 今晚天气…");
  assert.equal(stepTitle({ ...search, status: "done" }), "搜索了 今晚天气");
  assert.equal(stepTitle({ ...search, status: "error" }), "没搜到 今晚天气");
  const thought = { id: "think", kind: "thinking", status: "done", durationMs: 1590 };
  assert.equal(stepTitle(thought), "思考了 2 秒");
  assert.equal(stepTitle({ kind: "recall", status: "done", detail: { items: [{}, {}] } }), "想起了 2 件事");
  assert.deepEqual(mergeStep([search, thought], { ...search, status: "error" }).map(step => step.id), ["search", "think"]);
});

test("旧后端没有步骤时保留原思考，新历史能读回步骤", () => {
  const { hasTaskTrace } = loadModule("chat-steps");
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const legacy = hydrateHistoryMessage({ id: "legacy", role: "echo", text: "你好", reasoning: "Thinking" });
  assert.equal(hasTaskTrace(legacy.steps), false);
  assert.equal(legacy.reasoning, "Thinking");
  assert.equal(hasTaskTrace([]), false);
  const steps = [{ id: "thinking", kind: "thinking", status: "done", durationMs: 1000 }];
  const updated = hydrateHistoryMessage({ id: "new", role: "echo", steps });
  assert.equal(hasTaskTrace(updated.steps), true);
  assert.deepEqual(updated.steps, steps);
});

test("悬浮球只显示当前连接的模型，按名称自然排序并高亮当前模型", () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const settings = {
    apiMode: "custom", activePresetId: "a", provider: "openai", officialKeyMasks: {},
    model: "model-10", models: ["old-account-model", "gpt-4o"],
    presets: [{ id: "a", name: "接口 A", model: "model-10", url: "https://a.example/v1" },
      { id: "b", name: "接口 B", model: "other-model", url: "https://b.example/v1" }],
    modelPresets: [
      { mode: "custom", presetId: "a", model: "model-2" },
      { mode: "custom", presetId: "a", model: "model-1" },
      { mode: "custom", presetId: "b", model: "other-preset" },
    ],
  };
  const resolve = (name) => {
    if (name === "@/lib/store") return { useStore: () => ({ settings }) };
    if (name === "@/lib/window-model") return loadTypeScript(path.join(__dirname, "../lib/window-model.ts"), {}, require);
    if (name === "@/components/chat/ExpressionIcons") return { ExpressionIcon: () => null };
    if (name === "@/components/chat/useHold") return { useHold: () => ({ held: { current: false }, handlers: {} }) };
    if (name.startsWith("@/lib/")) return loadModule(name.slice(6));
    return require(name);
  };
  const { default: ModelTab } = loadTypeScript(path.join(__dirname, "../components/ball/ModelTab.tsx"), {}, resolve);
  const render = () => renderToStaticMarkup(React.createElement(ModelTab));
  let markup = render();
  const models = () => [...markup.matchAll(/<strong>([^<]+)<\/strong>/g)].map(match => match[1]);
  assert.deepEqual(models(), ["model-1", "model-2", "model-10"]);
  assert.match(markup, /aria-pressed="true"[^>]*><span><strong>model-10<\/strong>/);
  Object.assign(settings, { activePresetId: "b", model: "other-model" });
  markup = render();
  assert.deepEqual(models(), ["other-model", "other-preset"]);
});

test("普通回复和主动消息的思考显示在自己的气泡上方，语音失败保留可展开详情", () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const from = (file, resolver) => loadTypeScript(path.join(__dirname, "..", "components", file), {}, resolver);
  const icon = () => React.createElement("svg");
  const resolve = name => {
    if (name.startsWith("@/lib/")) {
      if (name === "@/lib/store") return { useStore: () => ({ settings: {} }), useCharName: () => "祂" };
      if (name === "@/lib/chat-voice") return loadTypeScript(path.join(__dirname, "../lib/chat-voice.ts"), {}, n => n === "./idb" ? {} : loadModule(n.slice(2)));
      if (name === "@/lib/chat-files" || name === "@/lib/chat-photos") return {};
      if (name === "@/lib/idb") return { useBlobUrls: () => [] };
      return loadModule(name.slice(6));
    }
    if (name === "@/components/Icons" || name === "@/components/glass/Wall") return { IconChevron: icon, IconClock: icon, GIcon: icon };
    if (name === "@/components/ui/spinner" || name === "./spinner") return { Spinner: icon };
    if (name === "@/components/ui/trace") return from("ui/trace.tsx", resolve);
    if (name === "@/components/ui/code-block") return from("ui/code-block.tsx", resolve);
    if (name === "@/components/ProactiveThinking") return from("ProactiveThinking.tsx", resolve);
    if (name === "./ChatTrace") return from("chat/ChatTrace.tsx", resolve);
    if (name === "./VoiceBar") return from("chat/VoiceBar.tsx", resolve);
    if (name === "./useMessagePress") return from("chat/useMessagePress.ts", resolve);
    if (name === "./ThoughtText") return { ThoughtText: () => null };
    if (name === "./StickerImage") return { useMessageExpression: message => ({ text: message.text }) };
    if (name === "./InnerVoiceNote") return () => "纸条内容";
    if (name === "./FilePreview" || name === "@/components/music/CloudControls" || name === "@/components/album/PhotoViewer" || name === "./AlbumMessage" || name === "./LetterCard") return {};
    return require(name);
  };
  const { default: MessageBubble } = from("chat/MessageBubble.tsx", resolve);
  const message = { role: "echo", status: "done", at: 1 };
  const bubble = (id, text, extras, showThinkingSummary = true) => React.createElement(MessageBubble, {
    key: id, m: { ...message, id, text, ...extras }, groupFirst: true, quiet: true, showThinkingSummary, translateShow: "off",
  });
  const markup = renderToStaticMarkup([
    bubble("trace", "第一条回复", { status: "streaming", innerVoice: "便签", steps: [
      { id: "think", kind: "thinking", status: "done", durationMs: 1000 },
      { id: "voice", kind: "voice", status: "error", detail: { error: "MiniMax 合成失败（MiniMax 1004）" } },
    ] }, false),
    bubble("proactive", "第二条回复", { proactive: true, proactiveThinking: { tags: ["晚安"], summary: "想说晚安" } }),
    bubble("legacy", "第三条回复", { reasoning: "在想些什么" }),
    bubble("mail-duplicate", "这轮已经有信在等", { steps: [
      { id: "mail-duplicate", kind: "write_letter", status: "error", detail: { error: "邮局没有新增待寄信件" } },
    ] }),
    bubble("mail-error", "这轮邮箱写入失败", { steps: [
      { id: "mail-error", kind: "write_letter", status: "error", detail: { error: "磁盘写入失败" } },
    ] }),
  ]);
  assert.match(markup, /纸条内容.*没能发出语音.*第一条回复/);
  assert.match(markup, /查看思考过程.*第二条回复/);
  assert.match(markup, /ec-think.*第三条回复/);
  assert.doesNotMatch(markup, /思考了 1 秒/);
  assert.doesNotMatch(markup, /邮局没有新增待寄信件|磁盘写入失败/);
  assert.equal((markup.match(/没能登记待寄信件/g) || []).length, 1);
  assert.match(markup, /<small role="status">没能登记待寄信件<\/small>/);
  const texts = ["Hello![[tr:你好！]]", "Bye![[tr:再见！]]"];
  const bars = renderToStaticMarkup(React.createElement(MessageBubble, {
    m: { ...message, id: "multi", text: texts.join("\n"), voiceParts: texts, voices: { 0: {}, 1: {} } },
    split: false, voiceTextOpen: ["multi:1"], translateShow: "below", groupFirst: true,
  }));
  assert.equal((bars.match(/aria-label="播放"/g) || []).length, 2);
  assert.match(bars, /aria-label="播放".*你好！.*aria-label="播放".*class="voice-text">Bye!<.*再见！/);
  assert.doesNotMatch(bars, /class="voice-text">Hello!|语音条失效/);
  const sticker = (role, id, groupFirst, stickerImage) => React.createElement(MessageBubble, {
    key: id, m: { ...message, id, role, text: "", sticker: true }, groupFirst, quiet: true, translateShow: "off",
    capture: { showAvatar: true, avatar: "data:image/png;base64,AVATAR", paper: false,
      media: { images: [], expression: { text: "", name: "雨滴", sticker: stickerImage }, letters: {} } },
  });
  const captured = renderToStaticMarkup([
    sticker("user", "mine", true, "data:image/png;base64,MINESTICKER"),
    sticker("user", "following", false, undefined),
    sticker("echo", "other", true, "data:image/png;base64,THEIRSTICKER"),
  ]);
  assert.equal((captured.match(/ec-avatar[^"]*invisible/g) ?? []).length, 1);
  assert.equal((captured.match(/data:image\/png;base64,AVATAR/g) ?? []).length, 3);
  assert.match(captured, /MINESTICKER.*雨滴.*THEIRSTICKER/);
  const failedStep = markup.match(/data-status="error".*?aria-controls="([^"]+)" aria-expanded="false".*?没能发出语音.*?<div id="([^"]+)" hidden="" class="echo-trace-detail">.*?MiniMax 合成失败（MiniMax 1004）/);
  assert.ok(failedStep);
  assert.equal(failedStep[1], failedStep[2]);
});

test("语音暗号单独成行时保留要念的文字，历史也能显示", () => {
  const { parseEchoActions } = loadModule("echo-actions");
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const raw = "[[echo:voice:晚安，明天见。]]";
  assert.deepEqual(parseEchoActions(raw), { text: "晚安，明天见。", actions: [{ kind: "voice", text: "晚安，明天见。" }] });
  assert.equal(hydrateHistoryMessage({ id: "voice", role: "echo", text: raw }).text, "晚安，明天见。");
});

test("同一轮里的语音暗号重复出现时，各自保留原文和译文", () => {
  const { parseEchoActions, splitTr } = loadModule("echo-actions");
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const { planVoiceReply, messageBubbleParts } = loadModule("chat-presentation");
  const raw = "Hello![[tr:你好！]] See you![[tr:再见！]]\n[[echo:voice:Hello!]]\n[[echo:voice:See you!]]\n[[echo:voice:Good night.[[tr:晚安。]]]]\n[[echo:voice:Good morning.]]\n[[tr:早上好。]]";
  const parsed = parseEchoActions(raw);
  const planned = planVoiceReply(parsed.text, parsed.actions);
  const parts = ["Hello![[tr:你好！]]", "See you![[tr:再见！]]", "Good night.[[tr:晚安。]]", "Good morning.[[tr:早上好。]]"];
  assert.deepEqual(planned.parts, parts);
  assert.deepEqual(planned.targets, [0, 1, 2, 3]);
  const row = hydrateHistoryMessage({ id: "voice", role: "echo", text: raw });
  assert.deepEqual(messageBubbleParts(row, false).map(splitTr), parts.map(splitTr));
  const bare = parseEchoActions("Hello![[tr:你好！]] Bye![[tr:再见！]]\n[[echo:voice]]\n[[echo:voice]]");
  assert.deepEqual(planVoiceReply(bare.text, bare.actions).targets, [0, 1]);
  const only = parseEchoActions("[[echo:voice:Good night. See you.[[tr:晚安，再见。]]]]\n[[echo:voice:Good night. See you.[[tr:又说了一遍。]]]]");
  assert.deepEqual(planVoiceReply(only.text, only.actions).parts,
    ["Good night. See you.[[tr:晚安，再见。]]", "Good night. See you.[[tr:又说了一遍。]]"]);
});

test("重开聊天后只回放当前服务器消息匹配的音频，每条语音独立恢复", async () => {
  const data = new Map();
  const open = () => loadTypeScript(path.join(__dirname, "..", "lib", "chat-voice.ts"), {}, name => {
    if (name === "./idb") return {
      getBlob: async key => data.get(key) ?? null,
      putBlob: async (key, blob) => { data.set(key, blob); },
      listBlobKeys: async () => new Set(data.keys()),
      delBlob: async key => { data.delete(key); },
      rememberMissingBlob: async key => { if (!data.has(key)) data.set(key, null); },
    };
    if (name === "./wav") return { blobDuration: async () => 3 };
    return loadModule(name.slice(2));
  });
  const first = open();
  const message = { id: "msg", genId: "g-new" };
  const parts = ["Hello![[tr:你好！]]", "Bye![[tr:再见！]]", "Hello![[tr:你好！]]"];
  const keys = first.voiceClipKeys(message, parts);
  assert.equal(new Set(keys).size, 3);
  await Promise.all(keys.map((key, index) => first.makeVoiceClip(key, async () => new Blob([String(index)]))));
  const reopened = open();
  const [a, b, c] = await Promise.all(keys.map(key => reopened.loadVoiceClip(key)));
  assert.deepEqual(await Promise.all([a, b, c].map(clip => clip.blob.text())), ["0", "1", "2"]);
  const serverRow = { ...message, role: "echo", text: parts.join("\n") };
  const restored = reopened.restoreVoiceBars(serverRow, await reopened.savedVoiceKeys());
  assert.deepEqual(Object.keys(restored.voices), ["0", "1", "2"]);
  assert.deepEqual(restored.voiceParts, parts);
  const mixed = { ...serverRow, voiceParts: parts, voices: { 0: { dur: 5 } } };
  assert.deepEqual(reopened.restoreVoiceBars(mixed, await reopened.savedVoiceKeys()).voices, { 0: { dur: 5 }, 1: {}, 2: {} });
  assert.equal(reopened.restoreVoiceBars({ ...serverRow, genId: "edited" }, await reopened.savedVoiceKeys()).voices, undefined);
  const quoted = { role: "echo", id: "quoted", text: "等等！？下一句。" };
  const oldParts = ["等等！", "？", "下一句。"];
  const quotedKeys = reopened.voiceClipKeys(quoted, oldParts);
  assert.deepEqual(reopened.restoreVoiceBars(quoted, new Set([quotedKeys[1]])).voiceParts, oldParts);
  const legacyRow = { role: "echo", id: "legacy", text: "一句。第二句。", voice: { part: 1, dur: 2 } };
  await reopened.migrateVoiceMarks([legacyRow], true);
  assert.deepEqual(Object.keys(reopened.restoreVoiceBars(legacyRow, await reopened.savedVoiceKeys()).voices), ["1"]);
  assert.equal(reopened.restoreVoiceBars({ ...legacyRow, text: "已编辑。" }, await reopened.savedVoiceKeys()).voices, undefined);
  assert.equal(await reopened.loadVoiceClip(reopened.voiceClipKeys({ ...message, genId: "edited" }, parts)[0]), undefined);
  assert.equal(await reopened.loadVoiceClip(reopened.voiceClipKeys(message, ["A different sentence."])[0]), undefined);
  await reopened.removeVoiceParts(restored, parts, [0]);
  const remaining = open();
  const remainingKeys = remaining.voiceClipKeys(message, parts.slice(1));
  assert.deepEqual(await Promise.all(remainingKeys.map(async key => (await remaining.loadVoiceClip(key)).blob.text())), ["1", "2"]);
  assert.equal(await remaining.loadVoiceClip(keys[2]), undefined);
});

test("同一语音两次收藏各存一份，删聊天、重做原音和删除另一份收藏都不串音", async () => {
  const blobs = new Map();
  const storage = {
    getBlob: async key => blobs.get(key), putBlob: async (key, blob) => blobs.set(key, blob),
    delBlob: async key => blobs.delete(key),
  };
  const voice = loadTypeScript(path.join(__dirname, "../lib/chat-voice.ts"), {}, name =>
    name === "./idb" ? storage : name === "./wav" ? { blobDuration: async () => 2 } : loadModule(name.slice(2)));
  let count = 0;
  const api = {
    addFavorite: async ({ messages }) => {
      assert.ok(messages.every(m => !Object.hasOwn(m, "clipKey")));
      return { id: String(++count), messages };
    },
    getFavoritePage: async () => ({}), deleteFavorite: async () => ({}),
  };
  const favorites = loadTypeScript(path.join(__dirname, "../lib/favorites.ts"), {}, name => {
    if (name === "./api") return { api };
    if (name === "./chat-voice") return voice;
    if (name === "./idb") return storage;
    return name === "./mock" ? {} : loadModule(name.slice(2));
  });
  const msg = { id: "m", role: "echo", at: 1, voices: { 1: {} } };
  const parts = ["文字。", "Hello.[[tr:你好。]]"];
  const key = voice.voiceClipKeys(msg, parts)[1];
  await voice.makeVoiceClip(key, async () => new Blob(["原音"]));
  const rows = [{ id: msg.id, role: msg.role, at: msg.at, text: parts[0] },
    { id: msg.id, role: msg.role, at: msg.at, text: parts[1], voice: true, clipKey: key }];
  const a = await favorites.addFavorite(rows);
  await voice.makeVoiceClip(key, async () => new Blob(["重做"]));
  const b = await favorites.addFavorite(rows);
  await voice.removeVoiceParts(msg, parts, [0, 1]);
  const first = voice.favoriteVoiceKey(a.item.id, 1), second = voice.favoriteVoiceKey(b.item.id, 1);
  assert.equal(await (await voice.loadVoiceClip(first)).blob.text(), "原音");
  assert.equal(await (await voice.loadVoiceClip(second)).blob.text(), "重做");
  await favorites.removeFavorite(a.item, a.source);
  assert.equal(await voice.loadVoiceClip(first), undefined);
  assert.ok(blobs.has(second));
  const missing = await favorites.addFavorite(rows);
  assert.equal(missing.item.messages[1].voice, true);
  assert.equal(await voice.loadVoiceClip(voice.favoriteVoiceKey(missing.item.id, 1)), undefined);
});

test("回复流忽略穿插的心跳，首段错误帧仍带说明和重试动作", async () => {
  const step = { type: "step", id: "think", kind: "thinking", status: "running" };
  const ping = { type: "ping" };
  const failure = { type: "error", text: "连接断了一下", kind: "network", actions: ["retry"] };
  const response = (...frames) => new Response(frames.map(frame => JSON.stringify(frame)).join("\n"), {
    headers: { "Content-Type": "application/x-ndjson", "X-Echo-Chat-Steps": "1" },
  });
  let reply = response(ping, step, { type: "reasoning", text: "在想" }, ping,
    { ...step, status: "done" }, { type: "content", text: "说完了" });
  const { api, ApiError } = loadModule("api", { fetch: async () => reply });
  const rendered = [];
  const handlers = {
    onStep: event => rendered.push(event.status),
    onReasoning: text => rendered.push(text),
    onDelta: text => rendered.push(text),
  };
  await api.chatStream([], handlers);
  assert.deepEqual(rendered, ["running", "在想", "done", "说完了"]);
  reply = response(ping, failure);
  rendered.length = 0;
  await assert.rejects(() => api.chatStream([], handlers), err => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 502);
    assert.equal(err.code, "reply_error");
    assert.equal(err.message, "连接断了一下");
    assert.equal(err.kind, "network");
    assert.deepEqual(err.actions, ["retry"]);
    return true;
  });
  assert.deepEqual(rendered, []);
});

test("来源按 URL 去重，空标题使用域名，只允许网页链接", () => {
  const { uniqueStepLinks, stepTitle } = loadModule("chat-steps");
  const items = [{ url: "https://echo.example" }, { url: "https://echo.example/", title: "重复" },
    { url: "https://echo.example/2", title: "第二条" }, { url: "javascript:alert(1)", title: "跳过" }];
  assert.deepEqual(uniqueStepLinks(items), [
    { url: "https://echo.example/", title: "echo.example" },
    { url: "https://echo.example/2", title: "第二条" },
  ]);
  assert.equal(stepTitle({ kind: "sources", status: "done", detail: { items } }), "用了 2 个来源");
});

test("乐会唱片架只在轻点时放大，拖动和纵向手势都不会误触", () => {
  const { opensRecord, swipeIntent } = loadModule("lehui-gesture");
  assert.equal(opensRecord(swipeIntent(3, 2), 1), true);
  assert.equal(opensRecord(swipeIntent(-7, 2), 1), false);
  assert.equal(opensRecord(swipeIntent(1, 18), 1), false);
  assert.equal(swipeIntent(5, 8), "vertical");
  assert.equal(swipeIntent(12, 8, "vertical"), "horizontal", "先斜拨仍可找回横向");
  assert.equal(swipeIntent(3, 18, "horizontal"), "horizontal", "横向一旦锁定就不反转");
  assert.equal(opensRecord("horizontal", 0), true, "键盘激活可以打开唱片");
});

test("乐会唱片吸附考虑惯性并限制在唱片架两端", () => {
  const { snapRecord, draggedPosition } = loadModule("lehui-gesture");
  assert.equal(draggedPosition(1, -60, 200, 4), 1.3);
  assert.equal(draggedPosition(0, 100, 200, 4), -.12);
  assert.ok(Math.abs(draggedPosition(3, -100, 200, 4) - 3.12) < 1e-8);
  assert.equal(draggedPosition(0, 2000, 200, 4), -.35);
  assert.equal(draggedPosition(0, 100, 200, 0), 0);
  assert.equal(snapRecord(1.3, 0, 200, 4), 1);
  assert.equal(snapRecord(1.3, -0.6, 200, 4), 2);
  assert.equal(snapRecord(1.04, -.55, 200, 4, 1), 2, "轻扫至少翻一张");
  assert.equal(snapRecord(1.96, .55, 200, 4, 2), 1);
  assert.equal(snapRecord(1.7, 0.6, 200, 4), 1);
  assert.equal(snapRecord(0.1, 4, 200, 4), 0);
  assert.equal(snapRecord(3.4, -4, 200, 4), 3);
  assert.equal(snapRecord(.35, -4, 200, 1), 0);
});

test("乐会吸附可以从已经画出的中间位置接着拖", () => {
  const { settlePosition, draggedPosition, releaseVelocity } = loadModule("lehui-gesture");
  const rendered = settlePosition(0, 1, 150);
  assert.equal(rendered, .875);
  assert.equal(draggedPosition(rendered, 0, 200, 3), rendered);
  assert.equal(draggedPosition(rendered, -25, 200, 3), 1);
  assert.equal(settlePosition(rendered, 1, 300), 1);
  assert.equal(releaseVelocity(-1, 65), -1);
  assert.equal(releaseVelocity(-1, 105), -.5);
  assert.equal(releaseVelocity(-1, 160), 0);
});

function mountDateAudio({ api, globals = {}, leafModules = {}, onPlay = () => {} }) {
  const hooks = [];
  const effects = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
      return [hooks[index], value => { hooks[index] = typeof value === "function" ? value(hooks[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      return hooks[index] ?? (hooks[index] = { current: initial });
    },
    useEffect(effect) { if (!(cursor in hooks)) { hooks[cursor] = true; effects.push(effect); } cursor++; },
    useCallback(handler) { cursor++; return handler; },
  };
  class AudioFixture extends EventTarget {
    volume = 1;
    paused = true;
    currentTime = 0;
    setAttribute() {}
    getAttribute() { return this.src; }
    removeAttribute() { this.src = ""; }
    load() {}
    pause() { this.paused = true; }
    async play() { this.paused = false; onPlay(this); this.dispatchEvent(new Event("playing")); }
  }
  const file = path.join(__dirname, "../app/lehui/useDateAudio.ts");
  const { useDateAudio } = loadTypeScript(file, {
    Audio: AudioFixture, navigator: {}, document: { visibilityState: "visible" }, ...globals,
  }, specifier => ({
    react, "@/lib/api": { api }, "@/lib/lehui": { lehuiApi: {} },
    "@/components/music/MusicProvider": { useMusic: () => ({ position: {} }) },
    "@/lib/cloud-player": { releaseCloudAudio() {} }, "@/lib/page-visibility": { watchPageVisibility() {} },
    ...leafModules,
  })[specifier]);
  return {
    render() {
      cursor = 0;
      const audio = useDateAudio();
      effects.splice(0).forEach(effect => effect());
      return audio;
    },
  };
}

test("乐会逐句朗读可以停止、切句、按文本复用并淘汰最旧音频", async () => {
  const calls = [];
  const date = mountDateAudio({ api: {
    getVoice: async () => ({ enabled: true, hasKey: true }),
    speak: async text => { calls.push(text); return new Blob([text], { type: "audio/mpeg" }); },
  } });
  date.render();
  await Promise.resolve();
  const { say } = date.render();
  await say("first", "这一句。");
  assert.equal(date.render().speech?.id, "first");
  await say("first", "这一句。");
  assert.equal(date.render().speech, undefined);
  await say("repeat", "这一句。");
  assert.equal(date.render().speech?.id, "repeat");
  await say("second", "下一句。");
  assert.equal(date.render().speech?.id, "second");
  assert.deepEqual(calls, ["这一句。", "下一句。"]);
  for (let i = 0; i < 29; i++) await say(`line-${i}`, `台词 ${i}`);
  await say("first", "这一句。");
  assert.equal(calls.filter(text => text === "这一句。").length, 2);
});

test("乐会背景音乐和人声分别调节增益，并在重开时恢复滑条", async () => {
  const settings = new Map();
  const gains = [];
  class AudioGraph extends EventTarget {
    state = "suspended";
    destination = {};
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createMediaElementSource(element) { return { connect: node => gains.push({ element, node }) }; }
    async resume() { this.state = "running"; this.dispatchEvent(new Event("statechange")); }
  }
  const globals = { AudioContext: AudioGraph, localStorage: {
    getItem: key => settings.get(key) ?? null,
    setItem: (key, value) => settings.set(key, value),
  } };
  const date = mountDateAudio({ globals, api: { getVoice: async () => ({ enabled: false }) } });
  date.render().unlock();
  date.render().setMusicVolume(23);
  date.render().setVoiceVolume(61);
  assert.deepEqual(gains.map(({ node }) => node.gain.value), [.23, .61]);
  assert.ok(gains.every(({ element }) => element.crossOrigin === "anonymous"));
  const reopened = mountDateAudio({ globals, api: { getVoice: async () => ({ enabled: false }) } });
  reopened.render();
  const { musicVolume, voiceVolume } = reopened.render();
  assert.deepEqual([musicVolume, voiceVolume], [23, 61]);
});

test("乐会使用已有音频代理取得 Blob，隐藏页面时原生音乐从当前进度继续", async () => {
  const graphElements = [];
  const playing = [];
  const tracks = [];
  let changeVisibility;
  class AudioGraph extends EventTarget {
    state = "running";
    createGain() { return { gain: {}, connect() {} }; }
    createMediaElementSource(element) { graphElements.push(element); return { connect() {} }; }
  }
  const date = mountDateAudio({
    globals: { AudioContext: AudioGraph },
    api: { getVoice: async () => ({ enabled: false }) },
    onPlay: element => { if (element.src?.startsWith("blob:")) playing.push(element); },
    leafModules: {
      "@/lib/lehui": { lehuiApi: { track: async id => { tracks.push(id); return new Blob(["proxy"]); } } },
      "@/lib/page-visibility": { watchPageVisibility: change => { changeVisibility = change; change(true); } },
    },
  });
  await date.render().start({ name: "约会", song: { id: 42, name: "远程曲目" } }, false);
  assert.deepEqual(tracks, [42]);
  assert.equal(playing.at(-1), graphElements[0]);
  playing.at(-1).currentTime = 17;
  changeVisibility(false);
  await Promise.resolve();
  assert.ok(!graphElements.includes(playing.at(-1)), "后台改走原生元素");
  assert.equal(playing.at(-1).currentTime, 17);
  assert.equal(playing.at(-1).paused, false);
  assert.equal(graphElements[0].paused, true);
  changeVisibility(true);
  assert.equal(playing.at(-1), graphElements[0]);
});

test("约会悬浮球音乐面板使用当前约会的播放器和两路音量", () => {
  let registered;
  const actions = [];
  const { default: DateMusic } = loadTypeScript(path.join(__dirname, "../app/lehui/DateMusic.tsx"), {}, specifier => {
    if (specifier === "react") return { useMemo: render => render() };
    if (specifier === "@/components/ball/BallMusicSlot") return { useRegisterBallMusic: content => { registered = content; } };
    if (specifier === "./Parts") return { Icon: "icon" };
    if (specifier === "./SceneArt") return { RecordArt: "record-art" };
    return require(specifier);
  });
  const world = { name: "雨夜" };
  const audio = {
    status: "song", song: { name: "下一站" }, musicVolume: 28, voiceVolume: 76,
    toggle: (record, train) => actions.push([record, train]),
    unlock: () => actions.push("unlock"),
    setMusicVolume: value => actions.push(["music", value]),
    setVoiceVolume: value => actions.push(["voice", value]),
  };
  assert.equal(DateMusic({ world, train: true, audio }), null);
  const [track, , ...volumes] = registered.type(registered.props).props.children;
  const [, title, play] = track.props.children;
  assert.equal(title.props.children[0].props.children, "下一站");
  assert.equal(play.props["aria-label"], "暂停背景音乐");
  play.props.onClick();
  for (const volume of volumes) {
    const range = volume.type(volume.props).props.children.at(-1).props;
    assert.equal(range.value, volume.props.value);
    range.onChange({ target: { valueAsNumber: range.value + 1 } });
    range.onPointerUp();
  }
  assert.deepEqual(actions, [[world, true], ["music", 29], "unlock", ["voice", 77], "unlock"]);
});

test("乐会代理取不到跨域音频且音频图不可用时，仍通过原生元素播放氛围音乐", async () => {
  const playing = [];
  class BrokenGraph extends EventTarget {
    state = "running";
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
    createMediaElementSource() { throw new DOMException("No audio graph", "NotSupportedError"); }
  }
  const date = mountDateAudio({
    globals: { AudioContext: BrokenGraph },
    api: { getVoice: async () => ({ enabled: false }) },
    onPlay: element => { if (element.src?.startsWith("blob:")) playing.push(element); },
    leafModules: { "@/lib/lehui": { lehuiApi: { track: async () => { throw new TypeError("CORS"); } } } },
  });
  date.render().setMusicVolume(22);
  await date.render().start({ name: "约会", song: { id: 42, name: "远程曲目" } }, false);
  assert.equal(date.render().fallback, true);
  assert.equal(date.render().status, "ambience");
  assert.equal(playing.length, 1);
  assert.equal(playing[0].crossOrigin, undefined);
  assert.equal(playing[0].volume, .22);
});

test("乐会悬浮球避开停靠侧的热点与底部操作，不受另一侧的按钮影响", () => {
  const file = path.join(__dirname, "../components/ball/FloatingBall.tsx");
  const { lehuiDockTop } = loadTypeScript(file, {}, () => ({}));
  const viewport = { x: 0, y: 0, width: 390, height: 844 };
  const hot = { left: 346, right: 388, top: 514, bottom: 556 };
  const composer = { left: 14, right: 376, top: 745, bottom: 810 };
  assert.equal(lehuiDockTop(338, 520, 46, viewport, [hot, composer]), 562);
  assert.equal(lehuiDockTop(6, 520, 46, viewport, [hot, composer]), 520);
  assert.equal(lehuiDockTop(338, 740, 46, viewport, [hot, composer]), 693);
});

test("主聊天发送后滚到底，流式增加高度时只跟随靠近底部的读者", () => {
  const layout = [];
  const refs = [];
  const events = new Map();
  let resize, mutation;
  const file = path.join(__dirname, "..", "components/ui/message-scroller.tsx");
  const { MessageScroller } = loadTypeScript(file, {
    ResizeObserver: class { constructor(callback) { resize = callback; } observe() {} disconnect() {} },
    MutationObserver: class { constructor(callback) { mutation = callback; } observe() {} disconnect() {} },
  }, (specifier) => specifier === "react" ? {
    useRef() { const ref = {}; refs.push(ref); return ref; },
    useState: (value) => [value, () => {}],
    useLayoutEffect: (fn) => layout.push(fn),
  } : require(specifier));
  const viewport = {
    scrollTop: 0, clientHeight: 300, getBoundingClientRect: () => ({ top: 0 }),
    style: { setProperty() {}, removeProperty() {} },
    addEventListener: (name, handler) => events.set(name, handler),
    removeEventListener: (name) => events.delete(name),
  };
  const row = (top, anchor = false) => ({
    offsetHeight: 100, isConnected: true,
    hasAttribute: () => anchor,
    getBoundingClientRect: () => ({ top: top - viewport.scrollTop }),
  });
  const rows = [row(0, true), row(100)];
  let height = 550;
  MessageScroller({ autoScroll: true, followOnAppend: true, label: "聊天消息" });
  refs[0].current = viewport;
  refs[1].current = { querySelectorAll: () => rows };
  refs[2].current = { style: {}, getBoundingClientRect: () => ({ top: height - viewport.scrollTop }) };
  const clean = layout[0]();
  assert.equal(viewport.scrollTop, 250);
  events.get("scroll")();

  events.get("wheel")({ deltaY: -300 });
  viewport.scrollTop = 40;
  events.get("scroll")();
  height = 600;
  resize();
  assert.equal(viewport.scrollTop, 40);

  rows.push(row(600, true));
  height = 700;
  mutation();
  assert.equal(viewport.scrollTop, 40);
  events.get("message-scroller:end")();
  assert.equal(viewport.scrollTop, 400);
  events.get("scroll")();
  height = 900;
  resize();
  assert.equal(viewport.scrollTop, 600);
  events.get("scroll")();

  events.get("wheel")({ deltaY: -100 });
  viewport.scrollTop = 500;
  events.get("scroll")();
  height = 930;
  resize();
  assert.equal(viewport.scrollTop, 500);
  viewport.scrollTop = 520;
  events.get("scroll")();
  assert.equal(viewport.scrollTop, 630);
  clean();
});

test("表情库 v1 迁移保留元数据，损坏的 Blob 单独标记，改名和使用时间只写 library", async () => {
  const readable = new Blob(["picture"], { type: "image/gif" });
  const broken = new Blob(["broken"]);
  broken.arrayBuffer = async () => { throw Error("WebKitBlobResource"); };
  const group = { id: "g", name: "一包表情" };
  const tables = new Map([["library", new Map([["state", {
    groups: [group], stickers: [
      { id: "a", name: "好耶", tags: ["开心"], groupId: "g", blob: readable, still: broken },
      { id: "b", name: "哭哭", groupId: "g", blob: broken },
    ], messages: { m: "b" },
  }]])]]);
  const writes = [];
  const keyOf = (key) => Array.isArray(key) ? JSON.stringify(key) : key;
  const db = {
    objectStoreNames: { contains: (name) => tables.has(name) },
    createObjectStore: (name) => tables.set(name, new Map()),
    transaction(names, mode) {
      const stores = Array.isArray(names) ? names : [names];
      const tx = { abort() { this.aborted = true; this.onabort?.(); } };
      tx.objectStore = (name) => {
        assert.ok(stores.includes(name), name);
        const table = tables.get(name);
        const request = (perform) => {
          const result = {};
          queueMicrotask(() => {
            if (tx.aborted) return;
            result.result = perform();
            result.onsuccess?.();
          });
          return result;
        };
        return {
          get: (key) => request(() => table.get(keyOf(key))),
          getKey: (key) => request(() => table.has(keyOf(key)) ? key : undefined),
          put: (value, key) => request(() => {
            assert.equal(mode, "readwrite");
            writes.push(name);
            table.set(keyOf(key), value);
          }),
        };
      };
      setImmediate(() => { if (!tx.aborted) tx.oncomplete?.(); });
      return tx;
    },
  };
  const indexedDB = { open(name, version) {
    assert.equal(name, "echo-stickers");
    assert.equal(version, 2);
    const request = { result: db };
    queueMicrotask(() => { request.onupgradeneeded(); request.onsuccess(); });
    return request;
  } };
  const { readStickerBlob, readStickerState, writeStickerState } = loadModule("sticker-storage", { indexedDB });
  const state = await readStickerState();
  assert.deepEqual(state.groups, [group]);
  assert.deepEqual(state.messages, { m: "b" });
  assert.deepEqual(state.stickers[0], {
    id: "a", name: "好耶", tags: ["开心"], groupId: "g",
    image: { size: 7, type: "image/gif" }, preview: undefined, error: undefined,
  });
  assert.equal(state.stickers[1].error, "加载失败");
  assert.equal(await (await readStickerBlob("a")).text(), "picture");
  assert.equal(await readStickerBlob("b"), undefined);
  const stored = tables.get("images").get('["a","original"]');
  assert.ok(stored.bytes instanceof ArrayBuffer);
  assert.equal(stored.type, "image/gif");
  writes.length = 0;
  await writeStickerState((value) => value, (value) => ({
    ...value, stickers: value.stickers.map((item) => ({ ...item, name: "新名字", usedAt: 1 })),
  }));
  assert.deepEqual(writes, ["library"]);
  assert.equal(tables.get("images").get('["a","original"]'), stored);
});

test("图片恢复依次验证本机、原始链接、云端并在成功后停止", async () => {
  const { recoverStickerImage } = loadModule("sticker-storage");
  const seen = [];
  const local = async () => { seen.push("local"); return new Blob(["bad bytes"]); };
  const download = async () => { seen.push("url"); throw Error("offline"); };
  const cloud = async () => { seen.push("cloud"); return new Blob(["good bytes"]); };
  const display = async (blob) => { const bytes = await blob.text(); seen.push(bytes); return bytes === "good bytes"; };
  assert.equal(await recoverStickerImage(local, download, cloud, display, () => true), true);
  assert.deepEqual(seen, ["local", "bad bytes", "url", "cloud", "good bytes"]);
  seen.length = 0;
  assert.equal(await recoverStickerImage(local, cloud, download, display, () => true), true);
  assert.deepEqual(seen, ["local", "bad bytes", "cloud", "good bytes"]);
  assert.equal(await recoverStickerImage(local, download, async () => undefined, display, () => true), false);
});

test("乱码文件名可识别，日常中英文名字和手动命名保留", () => {
  const { isUnnamedSticker, stickerMetadata } = loadModule("sticker-metadata");
  for (const name of ["", "IMG_5247", "DSC-0867", "3245", "aImZuNGBAqe B3Pa IMG 5247", "2F0A8CF1-341B-4188-B141-FA0A4E08793B", "sWb6Gt0mf10faH"]) {
    assert.equal(isUnnamedSticker(name), true, name);
  }
  for (const name of ["开心的猫", "Happy Birthday", "party-2024", "joy-1", "HappyBirthday", "HappyBirthdayParty"]) {
    assert.equal(isUnnamedSticker(name), false, name);
  }
  assert.equal(stickerMetadata({ name: "IMG_5247", manualName: true }).name, "IMG_5247");
  assert.equal(stickerMetadata({ name: "aImZuNGBAqe B3Pa IMG 5247" }).name, "");
});

test("表情导入保留 Echo 字段、清单、文件夹和 SillyTavern 精灵图元数据", async () => {
  const { stickerMetadata } = loadModule("sticker-metadata");
  const { filesSources, linkSources } = loadModule("sticker-import");
  const url = "https://img.example/IMG_0025.gif";
  const echo = stickerMetadata({ name: "笑到打滚|笑, 开心", tags: ["开心", "猫"], keywords: ["大笑"], description: "在地上打滚" });
  assert.deepEqual([echo.name, echo.tags], ["笑到打滚", ["笑", "开心", "猫", "大笑", "在地上打滚"]]);
  const examples = [
    [`笑到打滚|笑,开心 ${url}`, undefined],
    [`${url}|笑到打滚|笑,开心`, undefined],
    [`![笑到打滚|笑,开心](${url})`, "md"],
    [`name,url,tags\n笑到打滚,${url},"笑,开心"`, "csv"],
    [`<img src="${url}" alt="笑到打滚" data-tags="笑,开心">`, "html"],
    [JSON.stringify({ entries: [{ url, name: "笑到打滚", keywords: ["笑"], description: "开心" }] }), "json"],
    [JSON.stringify({ "笑到打滚|笑,开心": url }), "json"],
  ];
  for (const [text, format] of examples) {
    const [item] = linkSources(text, format);
    assert.deepEqual([item.name, item.tags, item.url], ["笑到打滚", ["笑", "开心"], url], text);
  }
  const file = (filename, body) => Object.assign(new Blob([body]), { name: filename.split("/").at(-1), webkitRelativePath: filename });
  const items = await filesSources([
    file("pack/joy-1.png", "pic1"), file("pack/IMG_0025.gif", "pic2"),
    file("pack/manifest.json", JSON.stringify({ sprites: [{ label: "笑到打滚", path: "IMG_0025.gif", tags: ["笑", "开心"] }] })),
  ]);
  assert.deepEqual(items.map(({ name, tags }) => [name, tags]), [["joy-1", []], ["笑到打滚", ["笑", "开心"]]]);
});

test("保留已有表情名称和导入标签，只识别缺失字段并标记完成", () => {
  const { applyRecognition, needsStickerRecognition, needsStickerName } = loadModule("sticker-contract");
  const result = { name: "偷偷乐", tags: ["开心", "害羞"], group: "日常" };
  const named = { name: "生气的猫", tags: [] };
  assert.equal(needsStickerRecognition(named), true);
  assert.equal(needsStickerName(named), false);
  assert.deepEqual(applyRecognition(named, result), { ...named, tags: result.tags, suggestedGroup: "日常", recognized: true });
  const tagged = { name: "aImZuNGBAqe B3Pa IMG 5247", tags: ["自己导入的标签"] };
  const recognized = applyRecognition(tagged, result);
  assert.equal(recognized.name, "偷偷乐");
  assert.deepEqual(recognized.tags, tagged.tags);
  // 没存画面描述 = 还没亲眼看过，下次发出时仍要看图
  assert.equal(needsStickerRecognition(recognized), true);
  assert.equal(needsStickerRecognition({ name: "开心", tags: ["笑"] }), true);
  const seen = applyRecognition({ name: "开心", tags: ["笑"] }, { ...result, sight: "一只橘猫捂嘴偷笑" });
  assert.equal(seen.name, "开心");
  assert.deepEqual(seen.tags, ["笑"]);
  assert.equal(seen.sight, "一只橘猫捂嘴偷笑");
  assert.equal(needsStickerRecognition(seen), false);
  assert.equal(applyRecognition(seen, result).sight, "一只橘猫捂嘴偷笑");
});

function stickerReplyFixture(stickers, chatConnection, replyText = "看到了") {
  let library = {
    catalogConfigured: true, vision: { connection: "", model: "" },
    groups: [], messages: {}, favoriteKaomoji: [], customKaomoji: [],
    preferences: { stickerRate: "off", kaomojiRate: "off" },
    stickers: stickers.map(item => ({ name: "", tags: [], groupId: "g", ...item })),
  };
  const image = "data:image/jpeg;base64,Y2F0";
  const requests = [], sent = [], waitAtSend = [], timers = new Map();
  let now = 0;
  const modules = new Map([
    ["react", { useSyncExternalStore: (_subscribe, snapshot) => snapshot() }],
    ["./api", { api: {
      getSettings: async () => ({ apiMode: "custom", activePresetId: "relay", model: "chat-model" }),
      recognizeVisionSticker: (connection, model) => new Promise((resolve, reject) => requests.push({ connection, model, resolve, reject })),
      chatStream: async (input, opts) => {
        sent.push(input);
        waitAtSend.push(useLiveGen().lookingAtSticker);
        opts.onDelta(replyText);
      },
    } }],
    ["./cloud-player", { cloudMusicNow: () => undefined }],
    ["./erbian/chat-tone", { chatVoiceBook: async () => undefined }],
    ["./sticker-import", { forRecognition: async () => image }],
    ["./sticker-storage", {
      readStickerState: async () => library,
      writeStickerState: async (read, update) => (library = update(read(library))),
      readStickerBlob: async () => new Blob(["cat"]),
    }],
  ]);
  const requireModule = name => {
    if (!modules.has(name)) modules.set(name, loadTypeScript(path.join(__dirname, "../lib", name.slice(2) + ".ts"), {
      setTimeout(fn, delay) { const timer = {}; timers.set(timer, { fn, at: now + delay }); return timer; },
      clearTimeout(timer) { timers.delete(timer); },
    }, requireModule));
    return modules.get(name);
  };
  const { startGeneration, useLiveGen } = requireModule("./generation");
  const { recognizeOnSend } = requireModule("./stickers");
  let rows;
  return {
    requests, sent, waitAtSend, image, recognizeOnSend, useLiveGen, rows: () => rows,
    reply(history, onAction) {
      rows = history;
      return startGeneration({ history, set: update => { rows = update(rows); },
        replyOnly: true, model: "chat-model", modelConnection: chatConnection, onAction });
    },
    advance(ms) {
      now += ms;
      for (const [timer, { fn, at }] of timers) if (at <= now) { timers.delete(timer); fn(); }
    },
  };
}

test("流结束后每个语音动作拿到自己的段号和译文，和重读服务器历史一致", async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `[[echo:voice:Line ${i}.[[tr:第${i}句。]]]]`);
  const raw = lines.join("\n");
  const fixture = stickerReplyFixture([], "custom:relay", raw);
  const played = [];
  await fixture.reply([{ id: "user", role: "user", text: "想听你说", at: 1 }], (_action, ctx) => {
    played.push([ctx.voicePart, ctx.parts[ctx.voicePart]]);
    return true;
  });
  const row = fixture.rows().at(-1);
  const history = loadModule("chat-history").hydrateHistoryMessage({ id: row.id, genId: row.genId, role: "echo", text: raw });
  assert.deepEqual(played, history.voiceParts.map((p, i) => [i, p]));
  assert.equal(played.length, 12);
  assert.equal(row.text, history.text);
});

const stickerTurn = (id, stickerId = id) => ({ id, role: "user", text: "", sticker: true,
  stickerLabel: { id: stickerId, name: "未命名表情", tags: [] } });
const stickerReply = { id: "echo-before", role: "echo", text: "你好", status: "done" };
const catSight = { name: "偷笑的猫", tags: ["开心"], sight: "橘猫在捂嘴笑", group: "日常" };
const flushStickerReply = () => new Promise(resolve => setImmediate(resolve));

test("回复会等近期和本轮的表情识图，复用已开始的识图，并用画面描述更新聊天记录", async () => {
  const fixture = stickerReplyFixture([{ id: "old" }, { id: "new" }], "custom:window");
  const running = fixture.recognizeOnSend("old", { fallback: { connection: "custom:earlier", model: "vision" }, toast() {} });
  const reply = fixture.reply([stickerTurn("earlier", "old"), stickerReply, stickerTurn("again", "old"), stickerTurn("new")]);
  await flushStickerReply();
  assert.deepEqual(fixture.requests.map(({ connection, model }) => [connection, model]),
    [["custom:earlier", "vision"], ["custom:window", "chat-model"]]);
  assert.equal(fixture.sent.length, 0);
  assert.equal(fixture.useLiveGen().lookingAtSticker, true);
  fixture.requests[0].resolve(catSight);
  await running;
  assert.equal(fixture.sent.length, 0);
  fixture.requests[1].resolve({ name: "打滚的小狗", tags: ["撒娇"], sight: "小狗在草地上打滚", group: "日常" });
  await reply;
  assert.equal(fixture.useLiveGen(), null);
  assert.deepEqual(fixture.waitAtSend, [false]);
  const [earlier, , pending] = fixture.sent[0];
  assert.equal(earlier.text, "[表情：偷笑的猫 / 开心｜画面：橘猫在捂嘴笑]");
  assert.equal(earlier.sticker.sight, catSight.sight);
  assert.equal(pending.text, "[表情：偷笑的猫 / 开心｜画面：橘猫在捂嘴笑]\n\n[表情：打滚的小狗 / 撒娇｜画面：小狗在草地上打滚]");
  assert.equal(pending.stickerImages, undefined);
  assert.deepEqual(fixture.rows().filter(m => m.sticker).map(m => m.stickerLabel.name), ["偷笑的猫", "偷笑的猫", "打滚的小狗"]);
});

test("两张表情共用 15 秒的等待上限，超时后仍带图回复，晚到的识图会更新本地消息", async () => {
  const fixture = stickerReplyFixture([{ id: "old" }, { id: "new" }]);
  const reply = fixture.reply([stickerTurn("old"), stickerReply, stickerTurn("new")]);
  await flushStickerReply();
  assert.deepEqual(fixture.requests.map(({ connection }) => connection), ["custom:relay", "custom:relay"]);
  fixture.advance(14_999);
  await flushStickerReply();
  assert.equal(fixture.sent.length, 0);
  fixture.advance(1);
  await flushStickerReply();
  assert.equal(fixture.sent.length, 1);
  await reply;
  assert.deepEqual(fixture.waitAtSend, [false]);
  assert.deepEqual(fixture.sent[0].filter(row => row.stickerImages).map(row => row.stickerImages), [[fixture.image], [fixture.image]]);
  fixture.requests[0].resolve(catSight);
  await flushStickerReply();
  assert.equal(fixture.rows().find(m => m.id === "new").stickerLabel.name, catSight.name);
});

test("接着发纯文字时，不为旧表情再发识图模型请求", async () => {
  const fixture = stickerReplyFixture([{ id: "old" }]);
  await fixture.reply([stickerTurn("old"), stickerReply, { id: "text", role: "user", text: "还有一句" }]);
  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.sent.length, 1);
  assert.match(fixture.sent[0].at(-1).text, /还有一句/);
});

test("已经看过的表情直接带画面描述回复", async () => {
  const known = stickerReplyFixture([{ id: "seen", ...catSight }]);
  await known.reply([stickerTurn("seen")]);
  assert.equal(known.requests.length, 0);
  assert.deepEqual(known.waitAtSend, [undefined]);
  assert.equal(known.sent[0][0].text, "[表情：偷笑的猫 / 开心｜画面：橘猫在捂嘴笑]");
  assert.equal(known.sent[0][0].stickerImages, undefined);
});

test("识图失败后在截止时间前继续回复并附上表情图片", async () => {
  const failed = stickerReplyFixture([{ id: "new" }]);
  const reply = failed.reply([stickerTurn("new")]);
  await flushStickerReply();
  assert.equal(failed.requests.length, 1);
  failed.requests[0].reject(new Error("vision unavailable"));
  await flushStickerReply();
  failed.requests[1].reject(new Error("vision still unavailable"));
  await reply;
  assert.deepEqual(failed.sent[0][0].stickerImages, [failed.image]);
});

test("同步聊天历史时保留本机已经补上的表情画面和名字", () => {
  const { mergeChatHistory } = loadModule("chat-history");
  const remote = stickerTurn("mine");
  const local = { ...remote, stickerLabel: { id: "mine", name: catSight.name, tags: catSight.tags, sight: catSight.sight } };
  assert.deepEqual(mergeChatHistory([local], [remote], true)[0].stickerLabel, local.stickerLabel);
});

test("旧的表情识图偏好迁移到独立配置，清空后不会恢复旧设置", () => {
  const { migrateVision, configuredVision } = loadModule("vision");
  const legacy = { visionConnection: "custom:relay", visionModel: "  vision-1  " };
  const migrated = migrateVision(undefined, legacy);
  assert.deepEqual(migrated, { connection: "custom:relay", model: "vision-1" });
  assert.equal(configuredVision(migrated), true);
  assert.deepEqual(migrateVision({ connection: "", model: "" }, legacy), { connection: "", model: "" });
  assert.equal(configuredVision(migrateVision(undefined, { visionConnection: "custom:relay" })), false);
});

test("识图网络错误或无效 JSON 只重试一次，取消不重试", async () => {
  const { requestVision } = loadModule("vision");
  const result = { name: "笑到打滚", tags: ["开心", "大笑"], group: "日常" };
  for (const error of [new TypeError("network"), new SyntaxError("invalid JSON")]) {
    let calls = 0;
    assert.deepEqual(await requestVision(async () => { if (++calls === 1) throw error; return result; }), result);
    assert.equal(calls, 2);
  }
  let calls = 0;
  await assert.rejects(requestVision(async () => { calls++; return { text: "看不懂" }; }), /识图结果格式不对/);
  assert.equal(calls, 2);
  calls = 0;
  const controller = new AbortController();
  await assert.rejects(requestVision(async () => { calls++; controller.abort(); return result; }, controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("截图按聊天的五分钟规则分组，超长截图连续分张且保留最后一条", () => {
  const { planShotSlices, SHOT_MAX_HEIGHT } = loadModule("shot");
  const { chatGroup } = loadModule("chat-presentation");
  const first = { role: "user", at: +new Date(2026, 11, 5, 15, 0) };
  assert.deepEqual(chatGroup(first, { ...first, at: first.at + 300000 }), { first: false, time: "" });
  assert.deepEqual(chatGroup(first, { ...first, at: first.at + 360000 }), { first: true, time: "15:06" });
  assert.deepEqual(chatGroup(first, { ...first, role: "echo" }), { first: true, time: "" });
  const parts = planShotSlices(5110, [600, 1200, 1560, 2700, 2900, 4625]);
  assert.equal(parts[0].end, 1560);
  assert.equal(parts.at(-1).end, 5110);
  assert.ok(parts.every(({start, end}, index) => end - start <= SHOT_MAX_HEIGHT && start === (parts[index - 1]?.end ?? 0)));
  assert.deepEqual(planShotSlices(3300, []), [{ start: 0, end: 1600 }, { start: 1600, end: 3200 }, { start: 3200, end: 3300 }]);
  assert.equal(loadModule("echo-actions").parseEchoActions("[[echo:shot:echo:6|留下雨夜]]").actions[0].caption, "留下雨夜");
});

test("乐会自定义剧情点使用完整背景图的百分比坐标", () => {
  const { pictureFrame } = loadModule("lehui");
  const portrait = pictureFrame(400, 300, 2 / 3);
  assert.deepEqual(portrait, { left: 100, top: 0, width: 200, height: 300 });
  assert.deepEqual(pictureFrame(400, 300, 2), { left: 0, top: 50, width: 400, height: 200 });
  const spot = { x: 20, y: 75 };
  assert.deepEqual([portrait.left + portrait.width * spot.x / 100, portrait.top + portrait.height * spot.y / 100], [140, 225]);
});

test("约会清洗旧剧情、台词和行动里的 Markdown，保留正文和分行", () => {
  const { cleanDateText, sceneReply } = loadModule("lehui");
  assert.deepEqual(sceneReply("## 旁白：雨又下了。\n> - **他放下伞。**\n1. 台词：_「坐这里。」_\n> 台词：**“慢慢来。”**"), [
    { text: "雨又下了。\n他放下伞。", spoken: false },
    { text: "「坐这里。」", spoken: true },
    { text: "“慢慢来。”", spoken: true },
  ]);
  assert.equal(cleanDateText("  + **把 `耳机` 递给他**  "), "把 耳机 递给他");
  assert.equal(cleanDateText("```md\n# 靠近一点\n---\n```"), "靠近一点");
  assert.equal(cleanDateText("[车窗](https://example.com) · 2-3 分钟"), "车窗 · 2-3 分钟");
  assert.equal(cleanDateText("**1.** 等等\n**- 起身**\n```他笑了。```"), "等等\n起身\n他笑了。");
});

test("约会流式正文每一截都去掉标记，没说完的台词仍单独分段", () => {
  const { sceneReply } = loadModule("lehui");
  for (const text of ["#", "### ", "> **", "- _", "1.", "```"]) assert.deepEqual(sceneReply(text), []);
  assert.deepEqual(sceneReply("# 雨声\n> **「我在_"), [
    { text: "雨声", spoken: false }, { text: "「我在", spoken: true },
  ]);
  assert.deepEqual(sceneReply("# 雨声\n> **「我在。」**\n- `窗外很安静。`"), [
    { text: "雨声", spoken: false }, { text: "「我在。」", spoken: true },
    { text: "窗外很安静。", spoken: false },
  ]);
});

test("约会首组选项和回复更新用同一个流协议，保存后的选项随剧情一起读取", async () => {
  const options = { 车窗: ["挪过去和他共用一扇窗", "画出下一站的方向", "给玻璃上的影子画胡子"] };
  const initial = { spotOptions: options, spotOptionsStoryCount: 0 };
  const refreshed = { ...initial, spotOptionsStoryCount: 1 };
  const requests = [];
  const api = loadModule("api", { fetch: async (url, request) => {
    const turn = request.body && JSON.parse(request.body).lehui;
    requests.push({ url, turn });
    if (!turn) return Response.json({ turns: [], busy: false, ...refreshed });
    const frames = turn.mode === "spot-options"
      ? [{ type: "lehui_scene", data: initial }]
      : [{ type: "content", text: "他看向窗外。" }, { type: "final_text", text: "他看向窗外。\n「再坐一站。」" },
        { type: "lehui_scene", data: refreshed }];
    return new Response(frames.map(frame => JSON.stringify(frame)).join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson" } });
  } });
  const { lehuiApi, lehuiReply, lehuiSceneOptions } = loadTypeScript(path.join(__dirname, "../lib/lehui.ts"), {}, () => api);
  const signal = new AbortController().signal;
  assert.deepEqual(await lehuiSceneOptions({ worldId: "last-train" }, undefined, signal), initial);
  const updates = [], scenes = [];
  const reply = await lehuiReply({ mode: "date", worldId: "last-train", text: options.车窗[0] },
    undefined, signal, text => updates.push(text), scene => scenes.push(scene));
  assert.equal(reply, "他看向窗外。\n「再坐一站。」");
  assert.deepEqual(updates, ["他看向窗外。", reply]);
  assert.deepEqual(scenes, [refreshed]);
  assert.deepEqual(await lehuiApi.story("last-train", signal), { turns: [], busy: false, ...refreshed });
  assert.deepEqual(requests.map(({ turn }) => turn?.mode), ["spot-options", "date", undefined]);
});

test("约会点选后为变高的行动区让位，跟随最新正文并保留主动上翻的位置", async () => {
  const effects = [], layoutEffects = [], hooks = [];
  let index = 0;
  const element = { left: 0, top: 0, width: 400, height: 300 };
  const observed = new Map(), properties = new Map();
  let footerHeight = 96, scrollTop = 0;
  const story = {
    clientHeight: 160, scrollHeight: 760,
    get scrollTop() { return scrollTop; },
    set scrollTop(value) { scrollTop = Math.min(value, this.scrollHeight - this.clientHeight); },
  };
  const footer = { getBoundingClientRect: () => ({ height: footerHeight }) };
  const nodes = {
    story, "story-copy": {}, "date-composer": footer,
    "date-view": { style: { setProperty: (key, value) => properties.set(key, value) } },
  };
  class ResizeObserver {
    constructor(callback) { this.callback = callback; }
    observe(target) { observed.set(target, this.callback); }
    disconnect() {}
  }
  const react = {
    useRef(value) {
      const slot = index++;
      return hooks[slot] ||= { current: value };
    },
    useState(value) {
      const slot = index++;
      if (!(slot in hooks)) hooks[slot] = value;
      return [hooks[slot], update => { hooks[slot] = typeof update === "function" ? update(hooks[slot]) : update; }];
    },
    useEffect(fn) { if (!mounted) effects.push(fn); },
    useLayoutEffect(fn) { if (!mounted) layoutEffects.push(fn); },
  };
  let mounted = false;
  let restoreCalls = 0, optionRequests = 0, replyRequests = 0;
  let finish, signal, sent;
  const spotOptions = { 车窗: ["**画只水气兔子**"], 耳机: ["把一只耳机递给他"] };
  const helpers = {
    lehuiApi: { story: async () => { restoreCalls++; return { turns: [], busy: false, spotOptions }; } },
    sceneReply: () => [],
    cleanDateText: loadModule("lehui").cleanDateText,
    lehuiSceneOptions: async () => { optionRequests++; return { spotOptions }; },
    lehuiReply: (turn, _model, requestSignal) => {
      replyRequests++;
      signal = requestSignal;
      sent = turn;
      return new Promise(resolve => { finish = resolve; });
    },
  };
  const { default: DateScene } = loadTypeScript(path.join(__dirname, "../app/lehui/DateScene.tsx"), { ResizeObserver }, specifier => {
    if (specifier === "react") return react;
    if (specifier === "@/lib/lehui") return helpers;
    if (specifier === "@/lib/api") return { ApiError: Error };
    if (specifier === "next/image") return "img";
    if (specifier === "./DateMusic") return "date-music";
    if (specifier.startsWith("./")) return { Entry: "entry", Icon: "icon", Topbar: "header", SceneArt: "scene" };
    return require(specifier);
  });
  const world = { name: "末班电车", imageId: "" };
  const audio = { unlock() {}, stopVoice() {}, status: "paused", say() {} };
  const render = () => {
    index = 0;
    const tree = DateScene({ world, worldId: "last-train", train: true, who: "小树", audio, back() {} });
    function bindRefs(node) {
      if (Array.isArray(node)) return node.forEach(bindRefs);
      if (!node?.props) return;
      if (node.ref && Object.hasOwn(nodes, node.props.className)) node.ref.current = nodes[node.props.className];
      bindRefs(node.props.children);
    }
    bindRefs(tree);
    return tree;
  };
  function find(node, match) {
    if (Array.isArray(node)) return node.map(child => find(child, match)).find(Boolean);
    if (!node?.props) return;
    if (match(node.props)) return node.props;
    return find(node.props.children, match);
  }
  render();
  mounted = true;
  layoutEffects.map(effect => effect());
  effects.map(effect => effect());
  await new Promise(setImmediate);
  assert.equal(restoreCalls, 1);
  const tap = { detail: 0, currentTarget: { getBoundingClientRect: () => element } };
  let tree = render();
  assert.equal(properties.get("--date-composer-height"), "96px");
  assert.ok(observed.has(nodes["story-copy"]));
  story.scrollTop = 120;
  find(tree, props => props.id === "lehui-date-story").onScroll({ currentTarget: story });
  footerHeight = 135;
  story.clientHeight = 121;
  observed.get(footer)();
  assert.equal(properties.get("--date-composer-height"), "135px");
  assert.equal(story.scrollTop, 120);
  find(tree, props => props["aria-label"] === "放大正文").onClick();
  tree = render();
  assert.equal(tree.props["data-reading"], true);
  assert.ok(find(tree, props => props.children === "画只水气兔子"));
  assert.ok(find(tree, props => props.placeholder === "或者自己说…"));
  find(tree, props => props["aria-label"] === "收起整屏阅读").onClick();
  tree = render();
  find(tree, props => props.children === "画只水气兔子").onClick();
  assert.deepEqual(sent, { worldId: "last-train", mode: "date", text: "画只水气兔子", hotspot: "车窗" });
  tree = render();
  find(tree, props => props["aria-label"] === "耳机").onClick(tap);
  tree = render();
  assert.ok(find(tree, props => props.children === spotOptions.耳机[0]).disabled);
  assert.equal(signal.aborted, false);
  assert.equal(replyRequests, 1);
  assert.equal(optionRequests, 0);
  footerHeight = 158;
  story.clientHeight = 98;
  observed.get(footer)();
  assert.equal(properties.get("--date-composer-height"), "158px");
  assert.equal(story.scrollTop, 662);
  story.scrollHeight = 900;
  observed.get(nodes["story-copy"])();
  assert.equal(story.scrollTop, 802);
  finish("「再坐一站。」");
  await new Promise(setImmediate);
  assert.equal(find(render(), props => props.children === spotOptions.耳机[0]).disabled, false);
});

test("乐会各页默认按动态屏高铺满，约会和工坊各自只用一次底部安全区", () => {
  const page = fs.readFileSync(path.join(__dirname, "../app/lehui/page.tsx"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../app/lehui/lehui.css"), "utf8");
  const workshop = fs.readFileSync(path.join(__dirname, "../app/lehui/workshop.css"), "utf8");
  assert.match(page, /node\.contains\(input\)[\s\S]*viewport\.scale === 1[\s\S]*clientHeight - viewport\.height > 120/);
  assert.match(page, /if \(keyboard\) \{[\s\S]*setProperty\("--lehui-height"[\s\S]*\} else \{[\s\S]*removeProperty\("--lehui-height"/);
  assert.match(css, /\.lehui \{[^}]*height: 100dvh;/);
  assert.match(css, /\.lehui\[data-kb\] \{[^}]*height: var\(--lehui-height\);[^}]*--lehui-safe-bottom: 0px;/);
  assert.match(css, /body:has\(\.lehui:is\(\[data-view="prelude"\], \[data-view="date"\]\)\) \{ background: #171717; \}/);
  assert.match(css, /\.date-composer\s*\{[^}]*padding:[^}]*var\(--lehui-safe-bottom\)/);
  assert.match(css, /--date-reader-top:\s*clamp\(var\(--date-topbar-height\),\s*calc\(100% - var\(--date-composer-height, 0px\) - var\(--date-story-min-height\)\),\s*var\(--date-reader-preferred-top\)\)/);
  assert.match(css, /\.date-composer\s*\{[^}]*max-height:[^}]*var\(--date-story-min-height\)[^}]*overflow-y:\s*auto/);
  assert.match(workshop, /\.work-bottom \{[^}]*padding:[^}]*var\(--lehui-safe-bottom\)/);
  assert.match(workshop, /\.work-finish button \{[^}]*min-height: 44px/);
});

test("流式分气泡保留已经写完的句子，长句和代码各自成块", () => {
  const { splitTextIntoBubbles } = loadModule("chat-presentation");
  const long = "长".repeat(120);
  assert.deepEqual(splitTextIntoBubbles("第一句。第二"), ["第一句。", "第二"]);
  assert.deepEqual(splitTextIntoBubbles("第一句。第二" + long + "。"), ["第一句。", "第二" + long + "。"]);
  assert.deepEqual(splitTextIntoBubbles("第一句。\n```js\nx()\n```\n最后一句。"),
    ["第一句。", "```js\nx()\n```", "最后一句。"]);
  assert.deepEqual(splitTextIntoBubbles("先等等.."), ["先等等.."]);
});

test("聊天和来信冷启动都等服务器，不拿设备上的旧正文画首屏", () => {
  const store = fs.readFileSync(path.join(__dirname, "../lib/store.tsx"), "utf8");
  const reader = fs.readFileSync(path.join(__dirname, "../app/mail/[id]/page.tsx"), "utf8");
  assert.doesNotMatch(store, /messages: (?:saved|old|cache)\.messages|restoreChatMessages/);
  assert.doesNotMatch(reader, /cachedLetter|peekRow/);
  assert.match(reader, /mailApi.get\(id\)/);
});

test("后台历史同步沿用旧消息，只追加新消息并保留本机正在生成的回复", () => {
  const { mergeChatHistory } = loadModule("chat-history");
  const old = { id: "old", role: "echo", text: "上次的聊天", status: "done", at: 1 };
  const live = { id: "live", role: "echo", text: "这一条正在写", status: "streaming", genId: "g", at: 3 };
  const added = { id: "new", role: "user", text: "下一条", status: "done", at: 2 };
  const current = [old, live];
  assert.equal(mergeChatHistory(current, [{ ...old }], true), current);
  assert.deepEqual(mergeChatHistory(current, [{ ...old }, added], true), [old, added, live]);
  assert.equal(mergeChatHistory(current, [{ ...old }, { ...live, status: "stopped" }], true), current);
  assert.deepEqual(mergeChatHistory(current, [added], false), [added]);
  assert.deepEqual(mergeChatHistory([old], [], true), []);
});

test("接续生成只接受当前窗口仍在写的那条，已完成的回复保持静态", async () => {
  const active = (messageId, windowId, status = "streaming") =>
    ({ messageId, windowId, status, genId: "gen-" + messageId, text: "今天。明天", startedAt: 3 });
  const done = { id: "done", role: "echo", text: "已写好", status: "done", genId: "gen-done", at: 2 };
  const current = active("current", "w1");
  let rows = [done];
  const { resumeGenerations } = loadTypeScript(path.join(__dirname, "..", "lib", "generation.ts"), {
    setTimeout() { return 1; },
    clearTimeout() {},
  }, name => {
    if (name === "./api") return { api: { chatActive: async () => ({
      generations: [active("elsewhere", "w2"), active("expired", "w1", "done"), active("done", "w1"), current],
    }) } };
    if (name === "./sticker-contract") return { parseStickerMarkers: text => ({ text }) };
    if (name === "./echo-actions") return loadModule("echo-actions");
    return {};
  });
  await resumeGenerations(update => { rows = update(rows); }, "w1", new AbortController().signal, () => rows);
  assert.deepEqual(rows.map(row => [row.id, row.status]), [["done", "done"], ["current", "streaming"]]);
  assert.equal(rows[0], done);
});

test("聊天渲染窗口首次取末尾 50 条，每次向前扩 50 条，跳转可直接展开到目标", () => {
  const { chatRenderStart, olderChatStart, revealChatStart } = loadModule("chat-render-window");
  const rows = Array.from({ length: 170 }, (_, i) => ({ id: String(i) }));
  assert.equal(chatRenderStart([]), 0);
  const initial = chatRenderStart(rows);
  assert.equal(initial, 120);
  const older = olderChatStart(initial);
  assert.equal(older, 70);
  assert.equal(chatRenderStart([...rows, { id: "170" }], rows[older].id), 70);
  assert.equal(chatRenderStart(rows.slice(1), rows[older].id), 69);
  assert.equal(olderChatStart(20), 0);
  assert.equal(revealChatStart(rows, older, "8"), 8);
  assert.equal(revealChatStart(rows, older, "150"), 70);
  assert.equal(revealChatStart(rows, older, "deleted"), 70);
});

test("拍自己和祂拍我都留在历史里，但不影响待回复的消息", () => {
  const { pendingUserMessages } = loadModule("chat-send");
  const rows = [
    { id: "text", role: "user", text: "在吗" },
    { id: "self", role: "user", kind: "pat", patSelf: true, text: "" },
    { id: "incoming", role: "echo", kind: "pat", text: "" },
    { id: "pat", role: "user", kind: "pat", text: "" },
    { id: "quiet", role: "user", kind: "pat", patQuiet: true, text: "" },
  ];
  assert.deepEqual(pendingUserMessages(rows).map(m => m.id), ["text", "pat"]);
});

test("前端隐藏拍一拍和回应暗号，流式中没有写完的暗号也不显示", () => {
  const { parseEchoActions, stripInteractionMarkers } = loadModule("echo-actions");
  assert.equal(parseEchoActions("来了\n[[echo:react:🥺]]\n[[echo:pat]]").text, "来了");
  assert.equal(parseEchoActions("来了[[echo:react:👋]]").text, "来了");
  assert.equal(stripInteractionMarkers("来了\n[[echo:re", true).trimEnd(), "来了");
  const file = ["[[echo:file:例子.md]]", "```markdown", "[[echo:pat]]", "```"].join("\n");
  assert.equal(parseEchoActions(file).actions[0].content, "[[echo:pat]]");
});

test("历史消息保留引用快照、表情回应和拍一拍的空后缀", () => {
  const { hydrateHistoryMessage } = loadModule("chat-history");
  const quote = { id: "original", who: "ai", text: "上一句", part: 1 };
  const reaction = { emoji: "🥺", at: 10 };
  const row = hydrateHistoryMessage({ id: "reply", role: "user", text: "收到", quote, reaction });
  assert.deepEqual(row.quote, quote);
  assert.deepEqual(row.reaction, reaction);
  const pat = hydrateHistoryMessage({ id: "pat", role: "user", kind: "pat", patSelf: true, patSuffix: "" });
  assert.equal(pat.kind, "pat");
  assert.equal(pat.patSelf, true);
  assert.equal(pat.patSuffix, "");
});

test("聊天气泡、语音条与媒体不套外壳，.ec-bubble 是 .ec-bubbles 的直接子元素", () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const gestureOptions = [];
  const from = (file, resolver) => loadTypeScript(path.join(__dirname, "..", "components", file), {}, resolver);
  const icon = () => React.createElement("svg");
  const resolve = name => {
    if (name.startsWith("@/lib/")) {
      if (name === "@/lib/store") return { useStore: () => ({ settings: {} }), useCharName: () => "祂", CharName: () => "祂" };
      if (name === "@/lib/chat-voice") return loadTypeScript(path.join(__dirname, "../lib/chat-voice.ts"), {}, n => n === "./idb" ? {} : loadModule(n.slice(2)));
      if (name === "@/lib/chat-files") return { fileKey: (id, i) => `${id}:${i}` };
      if (name === "@/lib/chat-photos") return { chatPhotoKey: (id, i) => `${id}:${i}` };
      if (name === "@/lib/idb") return { useBlobUrls: () => [] };
      return loadModule(name.slice(6));
    }
    if (name === "@/components/Icons" || name === "@/components/glass/Wall") return { IconChevron: icon, IconClock: icon, IconImage: icon, IconMusic: icon, IconRetry: icon, IconSpark: icon, IconStop: icon, IconTool: icon, IconHand: icon, GIcon: icon };
    if (name === "@/components/ui/spinner" || name === "./spinner") return { Spinner: icon };
    if (name === "@/components/ProactiveThinking" || name === "./ChatTrace" || name === "./ThoughtText" || name === "./InnerVoiceNote" || name === "@/components/music/CloudControls" || name === "@/components/album/PhotoViewer" || name === "./AlbumMessage" || name === "./LetterCard") return { ProactiveThinking: () => null, ChatTrace: () => null, ThoughtText: () => null, SongCard: () => null, AlbumRequest: () => null, default: () => null };
    if (name === "./FilePreview") return { FileChip: ({ interaction, overlay, name: fileName, mine }) => React.createElement("div", { ...interaction, className: `ec-file file-card ${mine ? "mine" : ""}` }, fileName, overlay) };
    if (name === "./VoiceBar") return from("chat/VoiceBar.tsx", resolve);
    if (name === "./useMessagePress") {
      const { useMessagePress } = from("chat/useMessagePress.ts", resolve);
      return { useMessagePress: options => { gestureOptions.push(options); return useMessagePress(options); } };
    }
    if (name === "./StickerImage") return {
      useMessageExpression: message => ({ text: message.text, sticker: message.sticker ? "data:image/png;base64,ST" : undefined }),
      StickerImage: () => null,
    };
    return require(name);
  };
  const { default: MessageBubble } = from("chat/MessageBubble.tsx", resolve);
  const noop = () => {};
  const textHtml = renderToStaticMarkup(React.createElement(MessageBubble, {
    m: { id: "m1", role: "echo", text: "第一句。第二句。", status: "done", at: 1, reaction: { emoji: "🥺", at: 2 } },
    split: true, groupFirst: true, quiet: true, showThinkingSummary: false, translateShow: "off",
    onMenu: noop, onAction: noop, onQuote: noop, onSpeak: noop, onVoice: async () => undefined, toast: noop,
  }));
  assert.doesNotMatch(textHtml, /ec-bubble-interaction/);
  assert.match(textHtml, /<div class="ec-bubbles[^"]*"><div data-part="0" data-swipeable=""[^>]*class="[^"]*\bec-bubble\b[^"]*">第一句。<span class="ec-reaction"[^>]*>🥺<\/span><span class="ec-swipe-reply"[^>]*>↩<\/span><\/div><div data-part="1" data-swipeable=""[^>]*class="[^"]*\bec-bubble\b[^"]*">第二句。<span class="ec-swipe-reply"[^>]*>↩<\/span><\/div><\/div>/);

  const voiceHtml = renderToStaticMarkup(React.createElement(MessageBubble, {
    m: { id: "m2", role: "echo", text: "语音一句", voiceParts: ["语音一句"], voices: { 0: { dur: 3 } }, status: "done", at: 1, reaction: { emoji: "❤️", at: 2 } },
    split: false, groupFirst: true, quiet: true, showThinkingSummary: false, translateShow: "off",
    onMenu: noop, onAction: noop, onQuote: noop, onSpeak: noop, onVoice: async () => undefined, toast: noop,
  }));
  assert.doesNotMatch(voiceHtml, /ec-bubble-interaction/);
  assert.match(voiceHtml, /<div class="ec-bubbles[^"]*"><div data-part="0" data-swipeable=""[^>]*class="[^"]*\bec-bubble\b[^"]*voice-bubble[^"]*"[^>]*>.*<span class="ec-reaction"[^>]*>❤️<\/span><span class="ec-swipe-reply"[^>]*>↩<\/span><\/div><\/div>/);

  const mediaHtml = renderToStaticMarkup(React.createElement(MessageBubble, {
    m: { id: "m3", role: "user", text: "", images: ["data:image/png;base64,IMG"], files: [{ name: "notes.txt", bytes: 8, text: "hi" }], sticker: true, status: "done", at: 1, reaction: { emoji: "👍", at: 2 } },
    split: false, groupFirst: true, quiet: true, showThinkingSummary: false, translateShow: "off",
    onMenu: noop, onAction: noop, onQuote: noop, onSpeak: noop, onVoice: async () => undefined, toast: noop,
  }));
  assert.doesNotMatch(mediaHtml, /ec-bubble-interaction/);
  assert.match(mediaHtml, /<button type="button" aria-label="查看图片" data-part="0" data-swipeable="" class="press rounded-xl"><img src="data:image\/png;base64,IMG"[^>]*class="ec-image[^"]*rounded-xl[^"]*"\/><span class="ec-swipe-reply"/);
  assert.match(mediaHtml, /<div data-part="0" data-swipeable="" class="ec-file file-card mine">notes\.txt<span class="ec-swipe-reply"/);
  assert.match(mediaHtml, /<div data-part="0" data-swipeable="" class="ep-message-sticker" data-who="me">.*<span class="ec-reaction"[^>]*>👍<\/span><span class="ec-swipe-reply"/);

  assert.ok(gestureOptions.some(options => options.hold && options.swipe));
  gestureOptions.length = 0;
  const selectingHtml = renderToStaticMarkup(React.createElement(MessageBubble, {
    m: { id: "selected", role: "echo", text: "第一句。Second.[[tr:第二句。]]第三句。", status: "done", at: 1,
      images: ["data:image/png;base64,IMG"], sticker: true,
      voiceParts: ["第一句。", "Second.[[tr:第二句。]]", "第三句。"], voices: { 2: { dur: 3 } } },
    split: true, selecting: true, pickedParts: [1], groupFirst: true, quiet: true, showThinkingSummary: false, translateShow: "below",
    onMenu: noop, onAction: noop, onQuote: noop, onSpeak: noop, onVoice: async () => undefined, toast: noop,
  }));
  assert.ok(gestureOptions.length >= 5);
  assert.ok(gestureOptions.every(options => !options.hold && !options.swipe));
  assert.doesNotMatch(selectingHtml, /data-swipeable|ec-swipe-reply/);
  assert.match(selectingHtml, /data-part="1"[^>]*class="[^"]*part-picked/);
  assert.match(selectingHtml, /class="ec-tr[^"]*" data-part="1"/);
  assert.match(selectingHtml, /data-part="2"[^>]*class="[^"]*voice-bubble/);

  const css = fs.readFileSync(path.join(__dirname, "../app/chat-components.css"), "utf8");
  assert.doesNotMatch(css, /\.ec-bubble-interaction/);
  assert.match(css, /\.ec-msg \[data-part\] \{ position: relative; \}/);
  assert.match(css, /\.ec-msg \.file-card\[data-part\] \{ overflow: visible; \}/);
  assert.match(css, /\.msgrow\.flash \[data-part\]:not\(\.bub\)/);
});

test("桌面聊天组件遇到只读旧窗口时当作未绑定，跟随当前窗口且不先显示旧数据", () => {
  const { chatWidgetBinding, resolveChatWidgetConversation } = loadModule("chat-widget");
  assert.equal(chatWidgetBinding("w1", "w2"), null);
  assert.equal(chatWidgetBinding("w2", "w2"), "w2");
  assert.equal(chatWidgetBinding("w1", null), null);
  assert.equal(chatWidgetBinding(null, "w2"), null);

  const stale = [{ id: "old", role: "echo", text: "旧窗口记录", at: 1 }];
  const fresh = [{ id: "new", role: "echo", text: "新窗口最新消息", at: 2 }];
  // 服务器还没回当前窗口前，不拿旧记录先画预览
  assert.deepEqual(resolveChatWidgetConversation({
    binding: "w1", history: undefined, activeId: "w2", liveMessages: stale, typingHere: false, streamingWindows: [],
  }), { windowId: "w2", messages: [], readOnly: false, typing: false });
  // 绑定的旧窗口已只读，跟随当前活动窗口显示最新消息
  assert.deepEqual(resolveChatWidgetConversation({
    binding: "w1", history: { windowId: "w2", messages: fresh }, activeId: "w2", streamingWindows: ["w2"],
  }), { windowId: "w2", messages: fresh, readOnly: false, typing: true });
  // 当前窗口正在本机流式回复时，显示本机实时内容
  const live = [...fresh, { id: "live", role: "echo", text: "正在写", at: 3, status: "streaming" }];
  assert.deepEqual(resolveChatWidgetConversation({
    binding: "w1", history: { windowId: "w2", messages: fresh }, activeId: "w2", liveMessages: live, typingHere: true, streamingWindows: [],
  }), { windowId: "w2", messages: live, readOnly: false, typing: true });

  const widgetData = fs.readFileSync(path.join(__dirname, "../components/home/useChatWidgetData.ts"), "utf8");
  const home = fs.readFileSync(path.join(__dirname, "../components/home/HomeScreen.tsx"), "utf8");
  const seen = fs.readFileSync(path.join(__dirname, "../components/chat/useChatWidgetSeen.ts"), "utf8");
  assert.doesNotMatch(widgetData, /api\.getWindow\(|readOnly:\s*true|history\?\.messages \?\?/);
  assert.match(widgetData, /watchPageVisibility/);
  assert.doesNotMatch(home, /\/chat\/windows\?id=|params\.set\("window"/);
  assert.match(home, /windowId:\s*null/);
  assert.match(seen, /chatWidgetBinding/);
});

test("触屏左右滑气泡会阻止竖滚并触发引用，竖向滚动不误触且不阻止默认滚动", () => {
  const listeners = new Map();
  const optionsByType = new Map();
  const styleMap = new Map();
  const el = {
    dataset: {},
    style: {
      setProperty: (k, v) => styleMap.set(k, v),
      removeProperty: (k) => styleMap.delete(k),
    },
    addEventListener(type, fn, opts) {
      listeners.set(type, fn);
      optionsByType.set(type, opts);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };
  let swipes = 0;
  let holds = 0;
  let haptics = 0;
  let pendingTimer = null;
  const cleanups = [];
  const { useMessagePress } = loadTypeScript(
    path.join(__dirname, "../components/chat/useMessagePress.ts"),
    {
      window: { innerWidth: 390, ontouchstart: null },
      navigator: { maxTouchPoints: 5 },
      setTimeout: (fn) => { pendingTimer = fn; return 1; },
      clearTimeout: () => { pendingTimer = null; },
    },
    (name) => {
      if (name === "react") {
        return {
          useRef: (initial) => ({ current: initial }),
          useCallback: (fn) => fn,
          useEffect: (fn) => { const off = fn(); if (off) cleanups.push(off); },
        };
      }
      if (name === "@/lib/haptic") {
        return {
          haptic: () => { haptics += 1; return true; },
          usesSwitchHaptics: () => true,
        };
      }
      return require(name);
    },
  );

  const props = useMessagePress({ hold: () => { holds += 1; }, swipe: () => { swipes += 1; } });
  props.ref(el);
  assert.equal(optionsByType.get("touchmove")?.passive, false);

  const touchEvent = (type, x, y, id = 1) => {
    let prevented = false;
    const touch = { identifier: id, clientX: x, clientY: y };
    const touches = type === "touchend" || type === "touchcancel" ? [] : [touch];
    const event = {
      target: el,
      touches,
      changedTouches: [touch],
      cancelable: true,
      preventDefault: () => { prevented = true; },
      get defaultPrevented() { return prevented; },
    };
    listeners.get(type)(event);
    return event;
  };

  // 向右横滑超过阈值：阻止竖滚、更新位移与箭头状态、松手触发引用和触感
  touchEvent("touchstart", 120, 200);
  const rightMid = touchEvent("touchmove", 142, 203);
  assert.equal(rightMid.defaultPrevented, true);
  assert.equal(el.dataset.swipe, "right");
  assert.equal(el.dataset.swipeReady, "false");
  assert.ok(parseFloat(styleMap.get("--ec-swipe-x")) > 0);
  const rightFull = touchEvent("touchmove", 184, 206);
  assert.equal(rightFull.defaultPrevented, true);
  assert.equal(el.dataset.swipeReady, "true");
  touchEvent("touchend", 184, 206);
  assert.equal(swipes, 1);
  assert.equal(haptics, 1);
  assert.equal(el.dataset.swipe, undefined);
  assert.equal(styleMap.has("--ec-swipe-x"), false);
  assert.equal(styleMap.has("translate"), false);

  // 向左横滑同样能触发引用
  touchEvent("touchstart", 260, 220);
  const leftFull = touchEvent("touchmove", 196, 216);
  assert.equal(leftFull.defaultPrevented, true);
  assert.equal(el.dataset.swipe, "left");
  assert.equal(el.dataset.swipeReady, "true");
  assert.ok(parseFloat(styleMap.get("--ec-swipe-x")) < 0);
  touchEvent("touchend", 196, 216);
  assert.equal(swipes, 2);
  assert.equal(haptics, 2);

  // 未到阈值松手只弹回、不触发引用
  touchEvent("touchstart", 160, 220);
  const shortSwipe = touchEvent("touchmove", 190, 222);
  assert.equal(shortSwipe.defaultPrevented, true);
  assert.equal(el.dataset.swipeReady, "false");
  touchEvent("touchend", 190, 222);
  assert.equal(swipes, 2);
  assert.equal(haptics, 2);

  // 竖向滚动（含轻度斜滑）：不调用 preventDefault、不位移、不触发引用
  touchEvent("touchstart", 180, 300);
  const vertical1 = touchEvent("touchmove", 186, 332);
  const vertical2 = touchEvent("touchmove", 260, 340);
  touchEvent("touchend", 260, 340);
  assert.equal(vertical1.defaultPrevented, false);
  assert.equal(vertical2.defaultPrevented, false);
  assert.equal(el.dataset.swipe, undefined);
  assert.equal(styleMap.has("--ec-swipe-x"), false);
  assert.equal(swipes, 2);

  // 长按菜单不受影响
  touchEvent("touchstart", 180, 240);
  assert.equal(typeof pendingTimer, "function");
  pendingTimer();
  touchEvent("touchend", 180, 240);
  assert.equal(holds, 1);

  // 触屏设备上 pointerType=touch 不重复接管
  props.onPointerDown({ isPrimary: true, button: 0, pointerType: "touch", pointerId: 9, clientX: 120, clientY: 200, currentTarget: el, target: el });
  props.onPointerMove({ pointerId: 9, clientX: 200, clientY: 200, currentTarget: el });
  props.onPointerUp({ pointerId: 9 });
  assert.equal(swipes, 2);

  cleanups.forEach((off) => off());
  assert.equal(listeners.size, 0);

  const css = fs.readFileSync(path.join(__dirname, "../app/chat-components.css"), "utf8");
  assert.doesNotMatch(css, /touch-action:\s*pan-y\s+pinch-zoom/);
  assert.match(css, /\.ec-msg \[data-swipeable\] \{[^}]*touch-action:\s*pan-y;/);
  assert.match(css, /\.ec-msg \[data-swipeable\] :is\(button,[^)]*\) \{ touch-action:\s*pan-y; \}/);
});

// 执行页面原有处理函数，避免测试另写一份选择、删除或截图逻辑。
function loadPartSelectionHandlers(globals) {
  const file = path.join(__dirname, "../app/chat/page.tsx");
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const chat = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "Chat");
  const names = ["bubbleParts", "partCount", "keyOf", "keysOf", "parseKey", "groupKeys", "byIds", "toggle", "removeMessages", "shotFromKeys"];
  const declarations = chat.body.statements.filter(node => {
    if (ts.isFunctionDeclaration(node)) return names.includes(node.name?.text);
    return ts.isVariableStatement(node) && node.declarationList.declarations.some(d => names.includes(d.name.getText(source)));
  });
  assert.equal(declarations.length, names.length);
  let click;
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(source) === "MessageScrollerItem") {
      const attr = node.attributes.properties.find(p => p.name?.getText(source) === "onClick");
      click = attr.initializer.expression.whenTrue.getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(chat);
  assert.ok(click);
  const code = declarations.map(node => node.getText(source)).join("\n")
    + `\nreturn { ${names.join(", ")}, rowClick: (m) => (${click}) };`;
  const compiled = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  return new Function(...Object.keys(globals), compiled)(...Object.values(globals));
}

test("多选点击第二个气泡只选第二句，圆圈整选，删除和两个截图入口沿用句子编号", async () => {
  const presentation = loadModule("chat-presentation");
  const message = { id: "reply#1", role: "echo", at: 1, status: "done", text: "第一句。第二句。第三句。",
    voiceParts: ["第一句。", "第二句。", "第三句。"], voices: { 1: { dur: 2 }, 2: { dur: 3 } } };
  const messagesRef = { current: [message] };
  let selected = [];
  let shot;
  const requests = [];
  const removedVoices = [];
  const handlers = loadPartSelectionHandlers({
    ...presentation, messagesRef, settings: { splitBubbles: true }, ECHO_AUTH_ENABLED: true, ApiError: Error,
    setSel: value => { selected = typeof value === "function" ? value(selected) : value; },
    setAnchor: () => {}, setAskDel: () => {}, setMenu: () => {}, setShot: value => { shot = value; },
    set: (key, update) => { assert.equal(key, "messages"); messagesRef.current = update(messagesRef.current); },
    toast: () => {}, delBlobs: async () => {},
    removeVoiceParts: async (...args) => { removedVoices.push(args); },
    api: {
      editMessageText: async (id, text) => { requests.push(["PATCH", id, text]); },
      deleteMessages: async ids => { requests.push(["DELETE", ids]); },
    },
  });
  const target = (part, circle = false) => ({ closest: selector => selector === "[data-part]"
    ? part === undefined ? null : { dataset: { part: String(part) } }
    : selector === ".selbox" && circle ? {} : null });
  handlers.rowClick(message)({ target: target(1) });
  assert.deepEqual(selected, ["reply#1#1"]);
  handlers.shotFromKeys(selected);
  assert.deepEqual(shot.rows.map(m => m.text), ["第二句。"]);
  assert.deepEqual(shot.rows[0].voiceParts, ["第二句。"]);
  assert.deepEqual(shot.rows[0].voices, { 0: { dur: 2 } });
  assert.equal(selected, null);
  handlers.rowClick(message)({ target: target(undefined, true) });
  assert.deepEqual(selected, ["reply#1#0", "reply#1#1", "reply#1#2"]);
  handlers.rowClick(message)({ target: target(undefined, true) });
  assert.deepEqual(selected, []);
  handlers.rowClick(message)({ target: target(1) });
  handlers.rowClick(message)({ target: target(1) });
  assert.deepEqual(selected, []);

  await handlers.removeMessages(["reply#1#1"]);
  assert.deepEqual(requests, [["PATCH", "reply#1", "第一句。第三句。"]]);
  assert.equal(messagesRef.current[0].text, "第一句。第三句。");
  assert.deepEqual(messagesRef.current[0].voiceParts, ["第一句。", "第三句。"]);
  assert.deepEqual(messagesRef.current[0].voices, { 1: { dur: 3 } });
  assert.deepEqual(removedVoices[0][2], [1]);
  await handlers.removeMessages(handlers.keysOf(messagesRef.current[0]));
  assert.deepEqual(requests.at(-1), ["DELETE", [message.id]]);
  assert.deepEqual(messagesRef.current, []);

  const page = fs.readFileSync(path.join(__dirname, "../app/chat/page.tsx"), "utf8");
  assert.match(page, /shotFromKeys\(picked\)/);
  assert.match(page, /shotFromKeys\(\[keyOf\(menu.id, menu.part\)\]\)/);
  const postcss = require("postcss");
  const css = postcss.parse(fs.readFileSync(path.join(__dirname, "../app/beauty.css"), "utf8"));
  let bubbleHit;
  css.walkRules(rule => {
    if (rule.selector === ".msgrow.selecting [data-part]") rule.walkDecls("pointer-events", decl => { bubbleHit = decl.value; });
    assert.ok(!(rule.selector === ".msgrow.selecting .bub" && rule.nodes.some(d => d.prop === "pointer-events" && d.value === "none")));
  });
  assert.equal(bubbleHit, "auto");
});

test("截图选句保持原顺序、译文和语音，未选第一句时不夹带图片、贴纸或卡片", () => {
  const { pickMessageBubbleParts, messageBubbleParts } = loadModule("chat-presentation");
  const row = { id: "r", role: "echo", text: "一。\nTwo.[[tr:二。]]\n三。", at: 1,
    images: ["photo"], imageCount: 1, sticker: true, stickerLabel: { id: "st", name: "贴纸" }, expression: "贴纸",
    card: { type: "song", title: "歌" }, album: { picture: { id: "photo" } }, letterIds: ["letter"],
    quote: { id: "q", text: "引用" }, reaction: { emoji: "❤️" }, voices: { 1: { dur: 2 } } };
  assert.equal(pickMessageBubbleParts(row, [], true), undefined);
  assert.equal(pickMessageBubbleParts(row, [0, 1, 2], true), row);
  const selected = pickMessageBubbleParts(row, [2, 1, 1, 99], true);
  assert.equal(selected.text, "Two.[[tr:二。]]\n三。");
  assert.deepEqual(messageBubbleParts(selected, true), ["Two.[[tr:二。]]", "三。"]);
  assert.deepEqual(selected.voices, { 0: { dur: 2 } });
  for (const key of ["images", "imageCount", "stickerLabel", "expression", "card", "album", "letterIds", "quote", "reaction"]) assert.equal(selected[key], undefined, key);
  assert.equal(selected.sticker, false);
  assert.deepEqual(pickMessageBubbleParts(row, [0], true).images, row.images);
  assert.equal(pickMessageBubbleParts({ ...row, role: "user" }, [0], true).text, row.text);
  assert.equal(pickMessageBubbleParts(row, [0], false), row);
});

// 仅替代 React 的状态调度。组件与手势仍执行真实实现，重渲染保留 hook 状态和清理函数。
function contractHooks() {
  const slots = [];
  let cursor = 0;
  let effects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  return {
    begin: () => { cursor = 0; },
    flush: () => { const pending = effects; effects = []; pending.forEach(fn => fn()); },
    react: {
      useState(initial) {
        const index = cursor++;
        slots[index] ??= { value: typeof initial === "function" ? initial() : initial };
        return [slots[index].value, value => { slots[index].value = typeof value === "function" ? value(slots[index].value) : value; }];
      },
      useRef(initial) { const index = cursor++; slots[index] ??= { current: initial }; return slots[index]; },
      useMemo(create, deps) {
        const index = cursor++;
        if (!same(slots[index]?.deps, deps)) slots[index] = { deps, value: create() };
        return slots[index].value;
      },
      useCallback(fn, deps) {
        const index = cursor++;
        if (!same(slots[index]?.deps, deps)) slots[index] = { deps, value: fn };
        return slots[index].value;
      },
      useEffect(create, deps) {
        const index = cursor++;
        if (same(slots[index]?.deps, deps)) return;
        const previous = slots[index];
        slots[index] = { deps };
        effects.push(() => { previous?.cleanup?.(); slots[index].cleanup = create(); });
      },
    },
  };
}

function contractElements(element) {
  if (!element || typeof element !== "object") return [];
  if (Array.isArray(element)) return element.flatMap(contractElements);
  return [element, ...contractElements(element.props?.children)];
}

test("截图预览点击单句可隐藏恢复，零句隐藏整条，成品和相册记录只带可见句子", async () => {
  const hooks = contractHooks();
  const row = { id: "r", role: "echo", text: "第一句。第二句。第三句。", at: 1, status: "done" };
  const saved = [];
  const sceneNode = {};
  const { default: Panel } = loadTypeScript(path.join(__dirname, "../components/chat/ChatShot.tsx"), {
    navigator: {}, localStorage: { getItem: () => null },
  }, name => {
    if (name === "react") return hooks.react;
    if (name === "@/lib/store") return { useStore: () => ({ settings: { splitBubbles: true }, toast: () => {} }), charNameOf: () => "祂" };
    if (name === "@/lib/chat-presentation") return loadModule("chat-presentation");
    if (name === "@/lib/window-model") return { availableWindowModel: () => null, useWindowModel: () => null, windowThinking: () => false, showsThinkingSummary: () => false };
    if (name === "@/lib/shot-media") return { prepareShotMedia: async rows => new Map(rows.map(m => [m.id, { images: [], letters: {}, expression: { text: m.text } }])), shotImage: async () => "" };
    if (name === "@/lib/shot") return { renderChatShot: async node => { assert.equal(node, sceneNode); return [{ dataUrl: "image", ids: ["r"] }]; }, saveChatShot: async (...args) => saved.push(args) };
    if (name === "@/lib/album") return { loadPhonePhoto: async () => ({ name: "shot.png" }) };
    if (name === "@/lib/shot-jobs") return {};
    if (name === "@/components/NativePage") return { NativeSheet: "sheet", NativeSegments: "segments", NativeSwitch: "switch" };
    if (name === "./CallCard" || name === "./MessageBubble") return { __esModule: true, default: "bubble", Avatar: "avatar" };
    return require(name);
  });
  let tree;
  const render = () => {
    hooks.begin();
    tree = Panel({ selection: { id: "r", rows: [row] }, messages: [row], windowId: "w", close: () => {} });
    hooks.flush();
  };
  const settle = async () => { await new Promise(resolve => setImmediate(resolve)); render(); };
  const scenes = () => contractElements(tree).filter(el => typeof el.type === "function" && el.type.name === "ShotScene");
  const exported = () => scenes().find(el => el.props.scene);
  const editor = () => scenes().find(el => el.props.onToggle);
  const click = part => {
    const scene = editor();
    const item = contractElements(scene.type(scene.props)).find(el => el.props?.["data-shot-row"] === "r");
    let prevented = false;
    let stopped = false;
    item.props.onClickCapture({ target: { closest: selector => selector === "[data-part]" && part !== undefined ? { dataset: { part: String(part) } } : null },
      preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    render();
  };
  const button = label => contractElements(tree).find(el => el.type === "button" && el.props.children === label);
  render();
  await settle();
  click(1);
  assert.equal(exported().props.rows[0].text, "第一句。\n第三句。");
  assert.deepEqual(editor().props.hidden, { r: [1] });
  assert.match(JSON.stringify(tree), /已隐藏/);
  click(1);
  assert.equal(exported().props.rows[0].text, row.text);
  click(0); click(1); click(2);
  assert.deepEqual(exported().props.rows, []);
  const restore = contractElements(tree).find(el => el.props?.className === "shot-undo");
  assert.deepEqual(restore.props.children, ["已隐藏 ", 3, " 句 · 恢复全部"]);
  restore.props.onClick(); render();
  assert.equal(exported().props.rows[0].text, row.text);
  click(1);
  assert.equal(button("正在准备图片…").props.disabled, true);
  await settle();
  exported().props.scene.current = sceneNode;
  assert.equal(button("查看成品").props.disabled, false);
  await button("查看成品").props.onClick(); render();
  await button("存到祂的相册").props.onClick();
  assert.equal(saved.length, 1);
  assert.equal(saved[0][1][0].text, "第一句。\n第三句。");
  assert.deepEqual(saved[0][1][0].voiceParts, ["第一句。", "第三句。"]);
  assert.deepEqual(saved[0][2], { who: "echo", windowId: "w" });
});

test("进入多选时气泡不挂手势，移除 ref 会清理原生触摸监听和待触发长按", () => {
  const hooks = contractHooks();
  const listeners = new Map();
  let timer;
  const { useMessagePress } = loadTypeScript(path.join(__dirname, "../components/chat/useMessagePress.ts"), {
    setTimeout: fn => { timer = fn; return 1; }, clearTimeout: () => { timer = undefined; }, window: { innerWidth: 390 },
  }, name => name === "react" ? hooks.react : name === "@/lib/haptic" ? {} : require(name));
  const el = { addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type) };
  hooks.begin();
  const active = useMessagePress({ hold: () => assert.fail("多选时不应长按"), swipe: () => assert.fail("多选时不应滑动") });
  hooks.flush();
  active.ref(el);
  const touch = { identifier: 1, clientX: 120, clientY: 200 };
  listeners.get("touchstart")({ target: el, touches: [touch], changedTouches: [touch] });
  assert.equal(typeof timer, "function");
  hooks.begin();
  const selecting = useMessagePress({});
  hooks.flush();
  assert.deepEqual(selecting, {});
  // React 在新的 props 不含 ref 时会调用旧 ref(null)。
  active.ref(null);
  assert.equal(listeners.size, 0);
  assert.equal(timer, undefined);
});

test("只删部分句子的客户端请求走 PATCH 并发送剩余原文，整条删除走 DELETE", async () => {
  const requests = [];
  const { api } = loadModule("api", { fetch: async (url, options) => {
    requests.push({ path: new URL(url, "https://example.test").pathname, method: options.method, body: JSON.parse(options.body) });
    return Response.json({ ok: true });
  } });
  await api.editMessageText("reply#1", "第一句。第三句。");
  await api.deleteMessages(["reply#1"]);
  assert.deepEqual(requests, [
    { path: "/api/chat/messages/reply%231", method: "PATCH", body: { text: "第一句。第三句。" } },
    { path: "/api/chat/messages", method: "DELETE", body: { ids: ["reply#1"] } },
  ]);
});

test("截图未选第一句时，本地消息贴纸关联不会把贴纸带回成品", async () => {
  const { pickMessageBubbleParts } = loadModule("chat-presentation");
  let reads = 0;
  const { prepareShotMedia } = loadTypeScript(path.join(__dirname, "../lib/shot-media.ts"), {}, name => {
    if (name === "./stickers") return { readyStickerLibrary: async () => ({ messages: { r: "st" }, stickers: [{ id: "st", name: "贴纸" }] }) };
    if (name === "./sticker-storage") return { readStickerBlob: async () => { reads++; return undefined; } };
    if (name === "./sticker-contract") return loadModule("sticker-contract");
    if (["./api", "./album", "./chat-photos", "./mail"].includes(name)) return {};
    return require(name);
  });
  const row = pickMessageBubbleParts({ id: "r", role: "echo", text: "第一句。第二句。", at: 1, sticker: true }, [1], true);
  const media = (await prepareShotMedia([row])).get("r");
  assert.equal(reads, 0);
  assert.deepEqual(media.images, []);
  assert.equal(media.expression.sticker, undefined);
  assert.equal(media.expression.name, undefined);
  assert.equal(media.expression.text, "第二句。");
});

test("聊天历史保留线下邀约、火漆和回忆卡的场次链接", () => {
  const { hydrateHistoryMessage } = loadModule("chat-history");
  for (const kind of ["invite", "seal", "memory"]) {
    const offline = { kind, room: "bed", id: "stage" };
    assert.deepEqual(hydrateHistoryMessage({ role: "echo", text: "烛夜卧室", offline }).offline, offline);
  }
});
