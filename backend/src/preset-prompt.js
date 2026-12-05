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

export function presetOpening(sections, sources) {
  const messages = [];
  for (const { id, enabled, role, content } of sections.opening) {
    if (!enabled) continue;
    const last = messages.at(-1);
    if (role === "system" && last?.role === role) {
      last.content += "\n\n" + content;
      sources?.at(-1)?.push(id);
    } else {
      messages.push({ role, content });
      sources?.push([id]);
    }
  }
  return messages;
}

export function composePresetMessages(sections, history, lastUserIndex, sources) {
  const opening = presetOpening(sections, sources);
  const tail = sections.tail.filter(entry => entry.enabled);
  for (const [index] of history.entries()) {
    if (index === lastUserIndex) sources?.push(...tail.map(({ id }) => [id]), ["$latest"]);
    else sources?.push(["$history"]);
  }
  return {
    openingCount: opening.length,
    messages: lastUserIndex < 0 ? [...opening, ...history] : [
      ...opening, ...history.slice(0, lastUserIndex), ...tail.map(({ role, content }) => ({ role, content })), ...history.slice(lastUserIndex),
    ],
  };
}

const roleLabel = { system: "系统", user: "她", assistant: "祂" };
export function codexPresetText(entries) {
  return entries.filter(entry => entry.enabled).map(({ role, content }) => role === "system" ? content : `【${roleLabel[role]}】\n${content}`).join("\n\n");
}
