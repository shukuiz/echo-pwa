import { localTime } from "./local-time.js";
import { builtinEntries } from "./preset-catalog.js";

const macro = /\{\{\s*(time|date|weekday)\s*\}\}/gi;

export function presetClock(at = Date.now()) {
  const { date, weekday, time } = localTime(at);
  return `【现在】\n${date} ${weekday} ${time}`;
}

export function renderPresetEntries(preset, blocks, at = Date.now()) {
  const clock = localTime(at);
  const sections = { opening: [], tail: [] };
  for (const entry of preset?.entries ?? builtinEntries) {
    const content = entry.name ? entry.content.replace(macro, (_, key) => clock[key.toLowerCase()]) : blocks[entry.id] || "";
    if (content.trim()) sections[entry.section].push({ id: entry.id, name: entry.name, role: entry.role || "system", content, enabled: entry.enabled });
  }
  return sections;
}

export function presetOpening(sections) {
  const messages = [];
  for (const { enabled, role, content } of sections.opening) {
    if (!enabled) continue;
    const last = messages.at(-1);
    if (role === "system" && last?.role === role) last.content += "\n\n" + content;
    else messages.push({ role, content });
  }
  return messages;
}

export function composePresetMessages(sections, history, lastUserIndex) {
  const opening = presetOpening(sections);
  const tail = sections.tail.filter(entry => entry.enabled).map(({ role, content }) => ({ role, content }));
  return {
    openingCount: opening.length,
    messages: lastUserIndex < 0 ? [...opening, ...history] : [
      ...opening, ...history.slice(0, lastUserIndex), ...tail, ...history.slice(lastUserIndex),
    ],
  };
}

const roleLabel = { system: "系统", user: "她", assistant: "祂" };
export function codexPresetText(entries) {
  return entries.filter(entry => entry.enabled).map(({ role, content }) => role === "system" ? content : `【${roleLabel[role]}】\n${content}`).join("\n\n");
}
