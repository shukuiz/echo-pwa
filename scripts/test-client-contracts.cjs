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
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  new Function("exports", outputText)(exports);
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
