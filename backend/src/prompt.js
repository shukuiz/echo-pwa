import { recentCowatchLine } from "./cowatch-sessions.js";
import { readRoleName } from "./role-name.js";
import { shared, sharedMemory } from "./shared-memory.js";
// 拼接 System Prompt：说明书(AGENTS/CLAUDE) + 文字记忆(about-you/about-us) + 结构化记忆(store)
import { paths, readText, readJSON, DATA_DIR } from "./storage.js";

/** 组装 system 消息内容。人设与记忆实时读取，改一条记忆下一条即生效。 */
export async function buildSystemPrompt() {
  return (await buildSystemPromptParts()).text;
}

/** 同上，另外分出「说明书」和「记忆」两块原文，tokens 日志按它们估占比 */
export async function buildSystemPromptParts({ includeCowatch = false } = {}) {
  const character = await readRoleName(DATA_DIR, "");
  const agents = await readText(paths.agents(DATA_DIR));
  const aboutYou = await readText(paths.aboutYou(DATA_DIR));
  const aboutUs = await readText(paths.aboutUs(DATA_DIR));
  const today = await readText(paths.today(DATA_DIR));
  const store = await readJSON(paths.store(DATA_DIR), { memory: [] });

  if (shared) store.memory = (await sharedMemory("list")).filter(m => m.origin === "Echo");
  const byTab = (t) => (store.memory || []).filter((m) => m.tab === t && m.status !== "archived");
  const fmt = (items) => items.map((m) => `- ${m.title ? m.title + "：" : ""}${m.text}`).join("\n");

  // about-you/about-us/today 这类可手改的 md：只取非注释行的有效内容拼接
  const meaningful = (s) => s.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).join("\n").trim();
  const memoryBlock = (label, tab) => {
    const items = byTab(tab);
    return items.length ? label + "\n" + fmt(items) : "";
  };
  const noteBlock = (label, markdown) => {
    const text = meaningful(markdown);
    return text ? label + "\n" + text : "";
  };
  const blocks = {
    manual: "【说明书 · 你是谁 / 怎么说话】\n" + agents.trim() + (character ? `\n当前角色名：${character}。` : ""),
    persona: memoryBlock("【人设记忆】", "persona"),
    memory: memoryBlock("【文字记忆】", "text"),
    aboutYou: noteBlock("【关于用户】", aboutYou),
    aboutUs: noteBlock("【关于你们】", aboutUs),
    today: noteBlock("【今天】", today),
    summary: memoryBlock("【今日总结记忆】", "summary"),
  };
  const { manual, ...recall } = blocks;
  const cowatch = includeCowatch ? await recentCowatchLine() : "";
  const memory = [...Object.values(recall), cowatch].filter(Boolean).join("\n\n");
  const memoryIds = Object.fromEntries(["persona", "text", "summary"].map(tab => [
    tab === "text" ? "memory" : tab, byTab(tab).map(item => item.id).filter(Boolean),
  ]));
  return { memoryIds, cowatch, text: [manual, memory].filter(Boolean).join("\n\n"), manual, memory, blocks };
}
