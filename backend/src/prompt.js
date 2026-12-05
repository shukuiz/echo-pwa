import { shared, sharedMemory } from "./shared-memory.js";
// 拼接 System Prompt：说明书(AGENTS/CLAUDE) + 文字记忆(about-you/about-us) + 结构化记忆(store)
import { paths, readText, readJSON, DATA_DIR } from "./storage.js";

/** 组装 system 消息内容。人设与记忆实时读取，改一条记忆下一条即生效。 */
export async function buildSystemPrompt() {
  return (await buildSystemPromptParts()).text;
}

/** 同上，另外分出「说明书」和「记忆」两块原文，tokens 日志按它们估占比 */
export async function buildSystemPromptParts({ moveToday = false } = {}) {
  const agents = await readText(paths.agents(DATA_DIR));
  const aboutYou = await readText(paths.aboutYou(DATA_DIR));
  const aboutUs = await readText(paths.aboutUs(DATA_DIR));
  const today = await readText(paths.today(DATA_DIR));
  const store = await readJSON(paths.store(DATA_DIR), { memory: [] });

  if (shared) store.memory = (await sharedMemory("list")).filter(m => m.origin === "Echo");
  const byTab = (t) => (store.memory || []).filter((m) => m.tab === t && m.status !== "archived");
  const fmt = (items) => items.map((m) => `- ${m.title ? m.title + "：" : ""}${m.text}`).join("\n");

  const sections = [];
  sections.push("【说明书 · 你是谁 / 怎么说话】\n" + agents.trim());

  const persona = byTab("persona");
  if (persona.length) sections.push("【人设记忆】\n" + fmt(persona));

  const text = byTab("text");
  if (text.length) sections.push("【文字记忆】\n" + fmt(text));

  // about-you/about-us/today 这类可手改的 md：只取非注释行的有效内容拼接
  const meaningful = (s) => s.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).join("\n").trim();
  const ay = meaningful(aboutYou);
  const au = meaningful(aboutUs);
  const td = meaningful(today);
  if (ay) sections.push("【关于用户】\n" + ay);
  if (au) sections.push("【关于你们】\n" + au);
  const todaySection = td ? "【今天】\n" + td : "";
  if (todaySection && !moveToday) sections.push(todaySection);

  const summary = byTab("summary");
  if (summary.length) sections.push("【今日总结记忆】\n" + fmt(summary));

  const full = sections.join("\n\n");
  const manual = sections[0] || "";
  return { text: full, manual, memory: sections.slice(1).join("\n\n"), today: todaySection };
}
