import { paths, readJSON, DATA_DIR } from "./storage.js";
import { loadIndex } from "./windows-store.js";

let queue = Promise.resolve();

/** 聊天写入、归档和前情发布走同一条队，避免跨窗或对着旧消息保存。 */
export function withChatLock(fn) {
  const run = queue.then(fn);
  queue = run.then(() => {}, () => {});
  return run;
}

export async function loadChat(dataDir = DATA_DIR, index) {
  const idx = index ?? await loadIndex(dataDir);
  const chat = await readJSON(paths.chat(dataDir), { messages: [] });
  if (!Array.isArray(chat.messages)) chat.messages = [];
  if (chat.windowId && chat.windowId !== idx.activeId) return { windowId: idx.activeId, messages: [] };
  return { ...chat, windowId: idx.activeId };
}

export const publicChat = ({ sync, ...chat }) => chat;
export const readChat = async (dataDir = DATA_DIR) => publicChat(await loadChat(dataDir));
