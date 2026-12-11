const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const sourceTypes = /\.(?:[cm]?jsx?|tsx?|css|md|txt|py|html|svg|json|webmanifest)$/;
const oldNames = /周屿|小周/;
const echoWord = /\becho\b/i;

// Internal role IDs may be compared or persisted. A display fallback such as
// role === "user" ? "我" : "echo" must still be checked.
function internalRole(node, file) {
  const p = node.parent;
  if (ts.isLiteralTypeNode(p) || ts.isCaseClause(p)) return true;
  if (ts.isBinaryExpression(p)) return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind);
  if (ts.isPropertyAssignment(p)) {
    if (["role", "from", "source", "via", "app", "memoryOwner", "savedBy"].includes(p.name.getText())) return true;
    return (file === "app/album/page.tsx" && p.name.getText() === "value")
      || (file === "app/layout.tsx" && p.name.getText() === "title")
      || (file === "backend/src/codex.js" && ["name", "title", "serviceName"].includes(p.name.getText()));
  }
  if (ts.isConditionalExpression(p)) return ['"user"', '"mine"'].includes(p.whenTrue.getText())
    || (file === "app/settings/ChatConnectionSettings.tsx" && p.whenFalse.getText() === "undefined");
  if (ts.isArrayLiteralExpression(p)) return ['["mine", "echo"]', '["user", "echo"]', '["user", "echo", "assistant"]'].includes(p.getText());
  return ts.isCallExpression(p) && [
    'save("echo")', 'photos.list("echo")', 'message("echo", text)',
  ].includes(p.getText());
}

function roleText(value) {
  // Strip only individual identifiers and established product uses. A second
  // occurrence in the same string (e.g. "Echo 后端：echo 在写信") stays visible.
  return value
    .replace(/\[\[echo:(?:[^\]\n]*\]\]|[\w:]*)/gi, "")
    .replace(/\b(?:[\w-]+-echo\b|echo[-_:][\w/-]+|echo-(?=$)|echo\.md\b)/gi, "")
    .replace(/https:\/\/echo\.invalid\/|mailto:echo@example\.com|work-turn echo work-streaming|Echo Clock Oswald/gi, "")
    .replace(/echo\s*(?:后端|登录|隧道|记忆库|邮局|聊天 App|设置里|首屏|正在更新|不支持这个请求|的登录状态|的界面草稿|界面|里打开|导出的表情包文件)|(?:登录|正在连接)\s*echo|Update shared project instructions from Echo/gi, "")
    .replace(/echo · (?:雾灰奶白的小助手|聊天与记忆保存在后端)/gi, "");
}

function filesIn(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return /^(?:tests?|__tests__|fixtures)$/.test(entry.name) ? [] : filesIn(file);
    return sourceTypes.test(file) && !/\.(?:test|spec)\./.test(file) ? [file] : [];
  });
}

test("界面文字与模型提示中没有固定角色名", () => {
  const errors = [];
  for (const file of [...["app", "components", "lib", "public", "backend/src"].flatMap(filesIn), "middleware.ts"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const report = (at, value) => errors.push(file + ":" + (text.slice(0, at).split("\n").length) + " " + value.trim().slice(0, 100));
    if (file !== "lib/version.ts") {
      const old = oldNames.exec(text);
      if (old) report(old.index, old[0]);
    }
    if (!/\.[cm]?[jt]sx?$/.test(file)) {
      // Runtime prompt files, SVG/HTML text, and CSS-generated labels.
      if (file.startsWith("backend/src/") && /\.(md|txt)$/.test(file)) {
        if (echoWord.test(roleText(text))) report(0, text);
      }
      if (/\.(py|json|webmanifest)$/.test(file)) {
        let literals = text;
        if (file === "public/manifest.webmanifest") literals = literals.replace(/"(?:name|short_name)": "echo"/g, "");
        if (file === "backend/src/serein-memory.py") literals = literals.replace('"echo_origin": "Echo"', "");
        for (const m of literals.matchAll(/["']([^"'\n]*)["']/g)) {
          if (echoWord.test(roleText(m[1]))) report(m.index, m[1]);
        }
      }
      if (/\.(css|html|svg)$/.test(file)) {
        for (const m of text.matchAll(/(?:\bcontent\s*:\s*["']([^"']*)["']|>([^<>]+)<)/g)) {
          const value = m[1] ?? m[2];
          if (echoWord.test(roleText(value))) report(m.index, value);
        }
      }
      continue;
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (file === "lib/version.ts" && ts.isObjectLiteralExpression(node) && node.properties.some(p =>
        ts.isPropertyAssignment(p) && p.name.getText() === "version" && ts.isStringLiteral(p.initializer))) return;
      if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || [ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail].includes(node.kind)) {
        const value = node.text;
        const quotaAccountLabel = file === "backend/src/quota.js" && value === "echo 聊天用" &&
          ts.isPropertyAssignment(node.parent) && node.parent.name.getText() === "label";
        if (!quotaAccountLabel && (oldNames.test(value) || (echoWord.test(roleText(value)) && !(value.toLowerCase() === "echo" && internalRole(node, file))))) report(node.getStart(), value);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.deepEqual(errors, []);
});

test("切换和清空角色名后，下一次模型提示读取当前设置", async t => {
  const { tmpdir } = require("node:os");
  const { paths, writeJSON } = await import("../backend/src/storage.js");
  const { readRoleName } = await import("../backend/src/role-name.js");
  const { codexDeveloperInstructions } = await import("../backend/src/codex.js");
  const dir = fs.mkdtempSync(path.join(tmpdir(), "role-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const [input, expected] of [["  初名 ", "初名"], ["新名字", "新名字"], ["", "祂"]]) {
    await writeJSON(paths.config(dir), { charName: input });
    assert.equal(await readRoleName(dir), expected);
    const prompt = await codexDeveloperInstructions(dir);
    if (input) assert.ok(prompt.includes("当前角色名：" + expected));
    else assert.doesNotMatch(prompt, /初名|新名字/);
  }
});
