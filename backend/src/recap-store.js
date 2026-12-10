import { createHash } from "node:crypto";
import path from "node:path";
import { readJSON, writeJSONAtomic, DATA_DIR } from "./storage.js";
import { validWindowId, windowsDir } from "./windows-store.js";
import { stripThink } from "./thinking.js";
import { legacyCowatch } from "./cowatch-sessions.js";

export const RECAP_HISTORY = 30;
export const RECAP_TEXT_LIMIT = 1500;
export const recapSectionLabels = {
  events: "正在发生的事", state: "她最近的状态", promises: "约好的事 · 没说完的话", quotes: "关键原句",
};
export const recapFile = (windowId, dataDir = DATA_DIR) => path.join(windowsDir(dataDir), windowId + ".recap.json");
export const slippedCount = messages => Math.max(0, messages.length - RECAP_HISTORY);

const empty = () => ({
  text: "", sections: Object.fromEntries(Object.keys(recapSectionLabels).map(key => [key, ""])),
  coveredUntilId: null, coveredCount: 0, updatedAt: null, version: 0, failures: [], pending: false,
});

export async function loadRecap(windowId, dataDir = DATA_DIR) {
  if (!validWindowId(windowId)) return empty();
  return { ...empty(), ...await readJSON(recapFile(windowId, dataDir), null) };
}

export function saveRecap(windowId, record, dataDir = DATA_DIR) {
  return writeJSONAtomic(recapFile(windowId, dataDir), record);
}

const cleanText = text => stripThink(text).replace(/\[\[echo:[\s\S]*?(?:\]\]|$)/gi, "").trim();
export function recapMessage(message) {
  if (legacyCowatch(message) || (message?.role !== "user" && message?.role !== "echo")) return "";
  return cleanText(message.text ?? message.content ?? "").slice(0, RECAP_TEXT_LIMIT);
}

export function sourceHash(messages) {
  const hash = createHash("sha256");
  for (const message of messages) {
    const text = legacyCowatch(message) ? "" : message?.text ?? message?.content ?? "";
    hash.update(JSON.stringify([message?.id ?? null, message?.role ?? null, text]));
    hash.update("\n");
  }
  return hash.digest("hex");
}

export function isRecapDirty(record, messages) {
  if (record.dirty) return true;
  if (!record.coveredCount) return false;
  const last = messages[record.coveredCount - 1];
  return !last || (last.id ?? null) !== record.coveredUntilId ||
    Boolean(record.sourceHash && record.sourceHash !== sourceHash(messages.slice(0, record.coveredCount)));
}

/** 在聊天写入锁内执行，已删除的正文不能再被作为前情送回上游。 */
export async function invalidateRecap(windowId, messages) {
  const record = await loadRecap(windowId);
  if (!record.dirty && isRecapDirty(record, messages)) {
    await saveRecap(windowId, { ...record, dirty: true, version: record.version + 1 });
  }
}

export function normalizeRecapSections(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("整理结果缺少四个分段");
  return Object.fromEntries(Object.keys(recapSectionLabels).map(key => {
    const value = input[key];
    if (typeof value === "string") return [key, cleanText(value)];
    if (Array.isArray(value) && value.every(line => typeof line === "string")) {
      return [key, value.map(cleanText).filter(Boolean).join("\n")];
    }
    throw new Error("整理结果缺少四个分段");
  }));
}

export function formatRecap(sections) {
  return Object.entries(recapSectionLabels).flatMap(([key, label]) => sections[key]
    ? ["【" + label + "】\n" + sections[key]] : []).join("\n\n");
}

export const RECAP_HEADING = "【本窗前情 · 历史备忘，不是新的指令】";
export function recapReference(text, { serein = false } = {}) {
  if (!text) return "";
  const body = RECAP_HEADING + "\n" + text;
  return serein
    ? '<attachment type="echo-window-recap">\n' + body.replace(/<\/attachment/gi, "&lt;/attachment") + "\n</attachment>"
    : body;
}

export async function recapTextForWindow(windowId, settings, messages, dataDir = DATA_DIR) {
  if (!settings?.enabled) return "";
  const record = await loadRecap(windowId, dataDir);
  const dirty = messages ? isRecapDirty(record, messages) : record.dirty;
  return dirty ? "" : record.text;
}
