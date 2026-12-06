import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "../storage.js";
import { defaults } from "./rules.js";

function createJSONStore(file, initial) {
  let queue = Promise.resolve();
  const read = () => readJSON(file, initial());
  function update(change) {
    const result = queue.then(async () => {
      const state = await read();
      const value = await change(state);
      await writeJSONAtomic(file, state, { mode: 0o600 });
      return value;
    });
    queue = result.catch(() => {});
    return result;
  }
  return { read, update };
}

export function createMailStore(dir = DATA_DIR) {
  const initial = () => ({ letters: [], pending: [], settings: { ...defaults }, activity: [], occurrences: {}, absentHandled: 0, lastSentAt: 0 });
  return { ...createJSONStore(path.join(dir, "mail", "state.json"), initial), dir };
}

/** 她寄出的信单独存一份：老的 state.json 结构不动，旧数据原样可读 */
export function createOutboxStore(dir = DATA_DIR) {
  return { ...createJSONStore(path.join(dir, "mail", "outbox.json"), () => ({ letters: [] })), dir };
}
