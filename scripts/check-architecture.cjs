const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const roots = ["app", "components", "lib", "public", "backend/src", "backend/shared"];
const config = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
const { options, errors } = ts.convertCompilerOptionsFromJson(config.config?.compilerOptions, root);
if (config.error || errors.length) {
  throw new Error("无法读取 tsconfig.json 的模块解析配置");
}
const compilerOptions = { ...options, allowJs: true };
const moduleCache = ts.createModuleResolutionCache(root, (file) => file, compilerOptions);

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.(?:[cm]?js|jsx|tsx?)$/.test(file) ? [file] : [];
  });
}

function imports(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const result = new Set();
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) result.add(node.moduleSpecifier.text);
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
      result.add(node.argument.literal.text);
    }
    if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      result.add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...result].filter((specifier) => specifier.startsWith(".") || specifier.startsWith("@/"));
}

function boundary(from, to) {
  if (from.startsWith("backend/shared/") && !to.startsWith("backend/shared/")) return "共享模块独立于页面和服务";
  if (!to.startsWith("backend/shared/") && from.startsWith("backend/") !== to.startsWith("backend/")) return "前后端通过 HTTP 交互";
  if (from.startsWith("backend/src/") && !from.startsWith("backend/src/routes/") &&
      (to.startsWith("backend/src/routes/") || to === "backend/server.js")) return "后端领域模块不能依赖路由或入口";
  if (from.startsWith("public/") || to.startsWith("public/")) return "公开脚本为独立浏览器入口";
  if (!from.startsWith("app/") && to.startsWith("app/")) return "页面由 Next 装配";
  if (from.startsWith("lib/") && to.startsWith("components/")) return "数据模块不能依赖页面组件";
  if (from.startsWith("lib/") && from !== "lib/store.tsx" && to === "lib/store.tsx") return "Store 由应用和组件使用";
  return null;
}

const files = roots.flatMap((dir) => sourceFiles(path.join(root, dir))).concat(path.join(root, "backend/server.js"));
const relative = (file) => path.relative(root, file).split(path.sep).join("/");
const graph = new Map(files.map((file) => [relative(file), []]));
const problems = new Set();
for (const file of files) {
  const from = relative(file);
  for (const specifier of imports(file)) {
    const { resolvedModule } = ts.resolveModuleName(specifier, file, compilerOptions, ts.sys, moduleCache);
    if (!resolvedModule) continue; // CSS 和其他资源由各自构建器校验。
    const to = relative(resolvedModule.resolvedFileName);
    const reason = boundary(from, to);
    if (reason) problems.add(`${from} → ${to}：${reason}`);
    if (graph.has(to)) graph.get(from).push(to);
  }
}

const visited = new Set();
const stack = [];
const active = new Set();
function visit(file) {
  if (active.has(file)) {
    problems.add(`循环依赖：${[...stack.slice(stack.indexOf(file)), file].join(" → ")}`);
    return;
  }
  if (visited.has(file)) return;
  visited.add(file);
  stack.push(file);
  active.add(file);
  for (const dependency of graph.get(file)) visit(dependency);
  active.delete(file);
  stack.pop();
}
for (const file of graph.keys()) visit(file);

if (problems.size) {
  console.error([...problems].join("\n"));
  process.exitCode = 1;
} else {
  console.log(`架构检查通过（${graph.size} 个模块）`);
}
