// 当前窗口的聊天记录读写：所有写入排队进行（也和换窗归档排在同一条队里），避免互相覆盖
// chat.json 记着自己属于哪一窗（windowId）；和登记表里的当前窗口对不上，说明已经归档过了，当作新窗口的空记录
//
// 增量读取（GET /api/chat/history?since=<version>）：每次真正改动消息时，chat.json 的 sync 里
// rev 加一，记下哪条消息在第几版新增/改动（revs）、哪条在第几版被删（deleted，最多留 TOMBSTONES 条）。
// version = windowId.epoch.rev；窗口、epoch 对不上，或 since 比留下的删除记录还旧，就给全量。
import { createHash, randomBytes } from "node:crypto";
import { paths, writeJSONAtomic, DATA_DIR } from "./storage.js";
import { loadChat, publicChat, withChatLock } from "./chat-state.js";
import { loadIndex } from "./windows-store.js";
import { readRecapConfig } from "./recap-settings.js";
import { invalidateRecap } from "./recap-store.js";

import { scheduleRecap } from "./recap.js";

export { readChat, withChatLock } from "./chat-state.js";
const file = () => paths.chat(DATA_DIR);
const TOMBSTONES = 1000;
const key = id => "m:" + id; // revs 的键加前缀，消息 id 叫 __proto__ 之类也不会出事
// 重启后重新确认一次全量，包括停机时可能恢复过聊天备份的情况。
const boot = randomBytes(8).toString("hex");
const legacyEpoch = messages => createHash("sha256").update(JSON.stringify(messages)).digest("hex");

function cleanSync(sync) {
  if (!sync || typeof sync.epoch !== "string" || !Number.isSafeInteger(sync.rev) || sync.rev < 0 ||
      !Number.isSafeInteger(sync.floor) || sync.floor < 0 || sync.floor > sync.rev ||
      !sync.revs || typeof sync.revs !== "object" || Array.isArray(sync.revs) || !Array.isArray(sync.deleted)) return null;
  const validRevision = rev => Number.isSafeInteger(rev) && rev > 0 && rev <= sync.rev;
  if (sync.deleted.some(d => typeof d?.id !== "string" || !validRevision(d.rev)) ||
      Object.values(sync.revs).some(rev => !validRevision(rev))) return null;
  return sync;
}

const snapshot = (messages) => {
  const map = new Map();
  for (const m of messages) if (typeof m?.id === "string") map.set(m.id, JSON.stringify(m));
  return map;
};

/** 写盘前比较改动前后，给新增/改动的消息记上新版本号，给删掉的记删除记录 */
function stamp(chat, before, beforeLength, sync) {
  const rev = sync.rev + 1;
  let changed = false;
  const seen = new Set();
  for (const m of chat.messages) {
    if (typeof m?.id !== "string") { changed = true; continue; }
    seen.add(m.id);
    if (before.get(m.id) !== JSON.stringify(m)) { sync.revs[key(m.id)] = rev; changed = true; }
  }
  for (const id of before.keys()) {
    if (seen.has(id)) continue;
    sync.deleted.push({ id, rev });
    changed = true;
  }
  for (const k of Object.keys(sync.revs)) if (!seen.has(k.slice(2))) delete sync.revs[k];
  // 增量合并只能原地修改或在末尾追加。顺序有变或旧记录不能按 id 匹配时，跨过这次改动要拿全量。
  const expected = [...before.keys()].filter(id => seen.has(id)).concat([...seen].filter(id => !before.has(id)));
  if (before.size !== beforeLength || expected.length !== chat.messages.length ||
      expected.some((id, index) => id !== chat.messages[index]?.id)) {
    sync.floor = rev;
    changed = true;
  }
  if (!changed) return;
  if (sync.deleted.length > TOMBSTONES) {
    const dropped = sync.deleted.splice(0, sync.deleted.length - TOMBSTONES);
    sync.floor = Math.max(sync.floor, ...dropped.map(d => d.rev));
  }
  sync.rev = rev;
  chat.sync = sync;
}

/**
 * GET /api/chat/history 的结果。不带 since：全量（和以前一样，外加 version）。
 * 带 since：没变 → { unchanged: true }；能算增量 → { delta: true, messages: 新增/改动, deleted: 删掉的 id, count, lastId }；
 * 其它情况（换了窗口、记录被替换、since 太旧或看不懂）→ 全量并标 full: true。
 */
export async function chatHistory(since) {
  const { chat, reminder } = await withChatLock(async () => {
    const index = await loadIndex();
    const chat = await loadChat(DATA_DIR, index);
    const window = index.windows.find(window => window.id === chat.windowId);
    const remind = chat.messages.length >= 300 && !window?.switchReminderDismissed && (await readRecapConfig()).recap.remind300;
    return { chat, reminder: remind ? { remindSwitch: true } : {} };
  });
  const sync = cleanSync(chat.sync);
  const epoch = sync?.epoch ?? legacyEpoch(chat.messages);
  const prefix = `${chat.windowId}.${boot}-${epoch}.`;
  const version = prefix + (sync?.rev ?? 0);
  const full = () => ({ ...publicChat(chat), version, ...reminder, ...(since !== undefined ? { full: true } : {}) });
  if (since === undefined) return full();
  const unchanged = { windowId: chat.windowId, version, unchanged: true, ...reminder };
  if (since === version) return unchanged;
  const revText = since.startsWith(prefix) ? since.slice(prefix.length) : "";
  const from = /^(0|[1-9]\d*)$/.test(revText) ? Number(revText) : NaN;
  if (!sync || !Number.isSafeInteger(from) || from > sync.rev || from < sync.floor) return full();
  const messages = chat.messages.filter(m => (sync.revs[key(m.id)] ?? 0) > from);
  const deleted = [...new Set(sync.deleted.filter(d => d.rev > from).map(d => d.id))];
  if (!messages.length && !deleted.length) return unchanged;
  return { windowId: chat.windowId, version, delta: true, messages, deleted, count: chat.messages.length, lastId: chat.messages.at(-1)?.id ?? null, ...reminder };
}

/** 在写入队列里改一次聊天记录；fn 返回 false 表示没改，不写盘 */
export function mutateChat(fn) {
  return withChatLock(async () => {
    const chat = await loadChat();
    const beforeLength = chat.messages.length;
    const before = snapshot(chat.messages);
    const sync = cleanSync(chat.sync) ?? { epoch: legacyEpoch(chat.messages), rev: 0, floor: 0, revs: {}, deleted: [] };
    const priorRev = sync.rev;
    const out = await fn(chat);
    if (out !== false) {
      stamp(chat, before, beforeLength, sync);
      if (sync.rev !== priorRev) await invalidateRecap(chat.windowId, chat.messages);
      await writeJSONAtomic(file(), chat);
      if (sync.rev !== priorRev && chat.messages.length >= 60) {
        scheduleRecap(chat.windowId);
      }
    }
    return out;
  });
}
