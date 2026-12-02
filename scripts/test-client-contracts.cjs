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

test("推送和主动消息请求按是否有正文设置 JSON 请求头", async (t) => {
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
    assert.equal(options.headers.get("content-type"), body ? "application/json" : null);
    assert.equal(options.body, body && JSON.stringify(body));
  }
});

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
  let current;
  let shell;
  let claimed = 0;
  let skipped = 0;
  const worker = loadWorker({
    caches: {
      async open(key) { current = key; return { async addAll(paths) { shell = [...paths]; } }; },
      async keys() { return ["echo-v1", current]; },
      async delete(key) { keysRemoved.push(key); },
    },
    self: { async skipWaiting() { skipped++; }, clients: { async claim() { claimed++; } } },
  });
  await worker.dispatch("install");
  await worker.dispatch("activate");
  assert.match(worker.cache, /^echo-v[1-9]\d*$/);
  assert.equal(current, worker.cache);
  assert.deepEqual(shell, ["/", "/chat", "/beauty", "/workbench", "/memory", "/reminders", "/settings", "/files", "/album", "/favorites", "/proactive", "/manifest.webmanifest"]);
  assert.deepEqual(keysRemoved, ["echo-v1"]);
  assert.equal(skipped, 1);
  assert.equal(claimed, 1);
  await worker.dispatch("fetch", {
    request: { url: "https://echo.example/api/chat/history", method: "GET", mode: "navigate" },
    respondWith() { assert.fail("私有 API 不应进入缓存"); },
  });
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
  await worker.dispatch("notificationclick", { notification: { data: notice.data, close() {} } });
  assert.deepEqual(navigation, ["https://echo.example/chat?from_push=1", "focus"]);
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
