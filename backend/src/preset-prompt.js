import { localTime } from "./local-time.js";

const macro = /\{\{\s*(time|date|weekday)\s*\}\}/gi;

export function renderPresetEntries(preset, { manual, today }, at = Date.now()) {
  const clock = localTime(at);
  const sections = { opening: [], tail: [] };
  for (const entry of preset.entries) {
    if (!entry.enabled) continue;
    const content = entry.id === "manual" ? manual
      : entry.id === "today" ? [`【现在】\n${clock.date} ${clock.weekday} ${clock.time}`, today].filter(Boolean).join("\n\n")
      : entry.content.replace(macro, (_, key) => clock[key.toLowerCase()]);
    if (content.trim()) sections[entry.section].push({ role: entry.role || "system", content });
  }
  return sections;
}

export function composePresetMessages(system, history, lastUserIndex, sections) {
  if (!sections) return { messages: [{ role: "system", content: system }, ...history], openingCount: 1 };
  const opening = [...sections.opening];
  const last = opening.at(-1);
  if (system) {
    if (last?.role === "system") opening[opening.length - 1] = { ...last, content: last.content + system };
    else opening.push({ role: "system", content: system.trimStart() });
  }
  return {
    openingCount: opening.length,
    messages: lastUserIndex < 0 ? [...opening, ...history] : [
      ...opening, ...history.slice(0, lastUserIndex), ...sections.tail, ...history.slice(lastUserIndex),
    ],
  };
}

const roleLabel = { system: "系统", user: "她", assistant: "祂" };
export function codexPresetText(entries) {
  return entries.map(({ role, content }) => role === "system" ? content : `【${roleLabel[role]}】\n${content}`).join("\n\n");
}
