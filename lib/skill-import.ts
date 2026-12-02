import { zipEntries } from "./zip";

export function parseSkill(text: string, fallback = "") {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const parts = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(clean);
  const metadata = parts?.[1] || "";
  function field(name: string) {
    const match = new RegExp(`^${name}:[ \\t]*([^\\n]*)([\\s\\S]*?)(?=^[\\w-]+:|(?![\\s\\S]))`, "m").exec(metadata);
    if (!match) return "";
    const first = match[1].trim();
    const continued = match[2].split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
    if (/^[>|][+-]?$/.test(first)) return continued;
    const value = [first, continued].filter(Boolean).join(" ");
    if (value.startsWith('"') && value.endsWith('"')) { try { return JSON.parse(value) as string; } catch {} }
    return value.replace(/^['"]|['"]$/g, "");
  }
  const prompt = clean.slice(parts?.[0].length || 0).trim();
  const name = field("name") || /^#\s+(.+)$/m.exec(prompt)?.[1] || fallback;
  const desc = field("description") || prompt.split("\n").find((line) => line.trim() && !line.startsWith("#"))?.trim() || "";
  if (!name.trim() || !prompt) throw Error("技能需要名字和指令正文");
  if (prompt.length > 64_000) throw Error("技能指令超过 64,000 字符");
  return { name: name.trim().slice(0, 80), desc: desc.slice(0, 1024), prompt };
}

export function exportSkill(skill: { name: string; desc: string; prompt: string }) {
  return new Blob([`---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.desc)}\n---\n\n${skill.prompt}\n`], { type: "text/markdown" });
}

export async function skillFiles(file: File) {
  if (/\.zip$/i.test(file.name)) {
    const entries = await zipEntries(file, (name) => /(?:^|\/)SKILL\.md$/i.test(name), 8 * 1024 * 1024);
    if (!entries.length) throw Error("ZIP 里没有找到 SKILL.md");
    return Promise.all(entries.map(async ({ name, blob }) => parseSkill(await blob.text(), name.split("/").at(-2))));
  }
  if (!/\.md$/i.test(file.name) || file.size > 300_000) throw Error("请选择 SKILL.md 或 ZIP");
  return [parseSkill(await file.text(), file.name.replace(/\.md$/i, ""))];
}

async function remote(url: string) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(7000) });
  if (!response.ok || Number(response.headers.get("content-length")) > 300_000) throw Error("读不到这个 GitHub 技能");
  const text = await response.text();
  if (text.length > 300_000) throw Error("技能文件太大");
  return text;
}

export async function githubSkill(value: string) {
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || url.username || url.password || !["github.com", "raw.githubusercontent.com"].includes(url.hostname)) throw Error("请输入 GitHub 技能链接");
  const [owner, repo, type, ...rest] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repo || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) throw Error("GitHub 链接格式不对");
  if (url.hostname === "raw.githubusercontent.com" || type === "blob" || type === "tree") {
    const path = url.hostname === "raw.githubusercontent.com" ? [type, ...rest] : rest;
    if (!path[0]) throw Error("GitHub 链接缺少分支");
    if (!/SKILL\.md$/i.test(path.at(-1) || "")) path.push("SKILL.md");
    return [parseSkill(await remote(`https://raw.githubusercontent.com/${owner}/${repo}/${path.join("/")}`), repo)];
  }
  const base = `https://api.github.com/repos/${owner}/${repo}`;
  const info = JSON.parse(await remote(base));
  if (typeof info.default_branch !== "string") throw Error("读不到 GitHub 仓库分支");
  const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(info.default_branch)}/`;
  try { return [parseSkill(await remote(raw + "SKILL.md"), repo)]; }
  catch {
    const data = JSON.parse(await remote(base + "/git/trees/" + encodeURIComponent(info.default_branch) + "?recursive=1"));
    const paths: string[] = (Array.isArray(data.tree) ? data.tree : []).filter((item: { path?: string; type: string }) => item.type === "blob" && /(?:^|\/)SKILL\.md$/i.test(item.path || "")).map((item: { path: string }) => item.path).slice(0, 20);
    if (!paths.length) throw Error("仓库里没有找到 SKILL.md");
    return Promise.all(paths.map(async (path) => parseSkill(await remote(raw + path.split("/").map(encodeURIComponent).join("/")), path.split("/").at(-2) || repo)));
  }
}
