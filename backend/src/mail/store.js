import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "../storage.js";
import { defaults } from "./rules.js";

export function createMailStore(dir = DATA_DIR) {
  const file = path.join(dir, "mail", "state.json");
  const initial = () => ({ letters: [], pending: [], settings: { ...defaults }, activity: [], occurrences: {}, absentHandled: 0, lastSentAt: 0 });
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
