import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR, writeJSONAtomic } from "../storage.js";
import { affectGatewayRule } from "./tags.js";

const bridge = fileURLToPath(new URL("./bridge.py", import.meta.url));
const pending = new Map();

function run(operation, data) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.ECHO_AFFECT_PYTHON || "python3", ["-B", bridge], {
      stdio: ["pipe", "pipe", "ignore"],
      signal: AbortSignal.timeout(2000),
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", code => {
      if (code !== 0) return reject(new Error("Affect engine failed"));
      try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify({ ...data, operation }));
  });
}

function fileFor(roleId) {
  const key = createHash("sha256").update(roleId || "default").digest("hex");
  return join(DATA_DIR, "affect", key + ".json");
}

async function read(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}

function update(file, task) {
  const write = (pending.get(file) || Promise.resolve()).catch(() => {}).then(task);
  pending.set(file, write);
  return write.finally(() => { if (pending.get(file) === write) pending.delete(file); });
}

export function affectEnabled(cfg) {
  return cfg.mood?.engine === "affect";
}

const write = (file, data) => writeJSONAtomic(file, data, { mode: 0o600 });

export async function affectContext(cfg, roleId, { replaces, gateway, log } = {}) {
  if (!affectEnabled(cfg)) return null;
  const file = fileFor(roleId);
  try {
    await pending.get(file)?.catch(() => {});
    const data = await read(file);
    const state = replaces && data.latest?.key === replaces ? data.latest.before : data.state;
    const context = await run("context", { state, explicit: cfg.mood.explicit, now: Date.now() });
    return {
      ...context,
      protocol: "<echo-affect-protocol>\n" + context.protocol +
        "\n如有其他规定的结尾字段，心境标签放在所有字段之后。" +
        (gateway ? "\n" + affectGatewayRule : "") + "\n</echo-affect-protocol>",
    };
  } catch {
    log?.warn("Affect context unavailable");
    return null;
  }
}

export function settleAffect(roleId, { key, id, tag, interaction, replaces, log, now = Date.now() }) {
  const file = fileFor(roleId);
  return update(file, async () => {
    const data = await read(file);
    const latest = data.latest;
    if (latest?.attempts.some(attempt => attempt.id === id)) return;
    // A reroll can replace the latest turn. Once another turn has been accepted,
    // rewriting past history must not replace the newer shared mood.
    if (replaces && latest?.key !== replaces) return;
    const before = replaces ? latest.before : data.state;
    const at = replaces ? latest.at : now;
    const state = await run("settle", { state: before, tag, interaction, now: at });
    const attempts = replaces && key === replaces ? [...latest.attempts] : [];
    attempts.push({ id, state });
    await write(file, { ...data, state, latest: { key, before: before ?? null, at, attempts } });
  }).catch(() => { log?.warn("Affect settlement failed"); });
}

export function selectAffectVersion(roleId, key, id, log) {
  const file = fileFor(roleId);
  return update(file, async () => {
    const data = await read(file);
    if (data.latest?.key !== key) return;
    const attempt = data.latest.attempts.find(candidate => candidate.id === id);
    if (attempt) await write(file, { ...data, state: attempt.state });
  }).catch(() => { log?.warn("Affect version selection failed"); });
}

export async function affectDreamMaterial(roleId, now) {
  const state = (await read(fileFor(roleId))).state;
  return state ? run("dream", { state, now }) : {};
}
