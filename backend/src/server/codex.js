import { constants } from "node:fs";
import { open, readFile, readdir, readlink, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { redactLog } from "./services.js";

const CHUNK_BYTES = 64 * 1024;
const MAX_JSON_LINE = 4 * 1024 * 1024;
const READ_REGULAR = constants.O_RDONLY | constants.O_NONBLOCK;
const RUN_ID = /^\d{8}-\d{6}$/;
const SESSION_PART = /^\d{2,4}$/;

async function withFile(path, flags, read) {
  let handle;
  try {
    handle = await open(path, flags);
    const info = await handle.stat();
    if (info.isFile()) return await read(handle, info);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
  return null;
}

async function readSlice(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

async function* reverseLines(handle, size) {
  let remainder = Buffer.alloc(0);
  let oversized = false;
  for (let end = size; end > 0;) {
    const start = Math.max(0, end - CHUNK_BYTES);
    const chunk = await readSlice(handle, start, end - start);
    end = start;
    let right = chunk.length;
    for (let split = chunk.lastIndexOf(10); split >= 0; split = split ? chunk.lastIndexOf(10, split - 1) : -1) {
      if (!oversized && right - split - 1 + remainder.length <= MAX_JSON_LINE) {
        yield Buffer.concat([chunk.subarray(split + 1, right), remainder]).toString("utf8");
      }
      right = split;
      remainder = Buffer.alloc(0);
      oversized = false;
    }
    if (!oversized && right + remainder.length <= MAX_JSON_LINE) remainder = Buffer.concat([chunk.subarray(0, right), remainder]);
    else { remainder = Buffer.alloc(0); oversized = true; }
  }
  if (!oversized && remainder.length) yield remainder.toString("utf8");
}

export function codexRateLimit(line) {
  if (!line.includes('"rate_limits"')) return null;
  try {
    const entry = JSON.parse(line);
    const percent = (entry.payload?.rate_limits ?? entry.rate_limits)?.primary?.used_percent;
    return typeof percent === "number" && Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
  } catch {
    return null;
  }
}

async function latestSession(root) {
  let latest;
  async function visit(dir, depth) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (depth < 3 && entry.isDirectory() && SESSION_PART.test(entry.name)) await visit(path, depth + 1);
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const info = await stat(path).catch(() => null);
      if (info && (!latest || info.mtimeMs > latest.mtime || (info.mtimeMs === latest.mtime && path > latest.path))) {
        latest = { path, mtime: info.mtimeMs };
      }
    }
  }
  await visit(root, 0);
  return latest?.path;
}

function shortText(text, limit) {
  const clean = redactLog(text).replace(/\s+/g, " ").trim();
  const chars = [...clean];
  return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : clean;
}

async function head(path, flags = READ_REGULAR | constants.O_NOFOLLOW) {
  return withFile(path, flags, async (handle) => (await readSlice(handle, 0, CHUNK_BYTES)).toString("utf8"));
}

function titleIn(text) {
  return text?.match(/^\uFEFF?#[ \t]+([^\n\r]+)$/m)?.[1]?.trim();
}

function meaningful(line) {
  const text = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").trim();
  return text && !/^(?:[-━=─]{3,}|codex|user|assistant|thinking|exec|tool(?: call)?|mcp startup:.*|tokens used|\d+(?:,\d+)*)$/i.test(text);
}

async function taskFromRun(runsDir, id, procRoot, owner, at) {
  const pidFile = join(runsDir, `${id}.pid`);
  const marker = await withFile(pidFile, READ_REGULAR | constants.O_NOFOLLOW, async (handle, info) => ({
    pid: (await readSlice(handle, 0, 32)).toString("utf8").trim(), at: info.mtimeMs,
  }));
  if (!marker || !/^[1-9]\d{0,8}$/.test(marker.pid)) return null;
  const proc = join(procRoot, marker.pid);
  const status = await readFile(join(proc, "status"), "utf8").catch(() => "");
  const uids = status.match(/^Uid:\s+(\d+)\s+(\d+)/m);
  const state = status.match(/^State:\s+([A-Z])/m)?.[1];
  if (!uids || Number(uids[1]) !== owner || Number(uids[2]) !== owner || !state || state === "Z" || state === "X") return null;
  const log = join(runsDir, `${id}.log`);
  const [cmd, output, input] = await Promise.all([
    readFile(join(proc, "cmdline"), "utf8").catch(() => ""),
    readlink(join(proc, "fd/1")).catch(() => null),
    readlink(join(proc, "fd/0")).catch(() => null),
  ]);
  const argv = cmd.split("\0");
  // Match the launcher and its redirected output so a recycled PID cannot pick up another task.
  const executable = basename(argv[0]);
  const isCodex = executable === "codex" && argv[1] === "exec";
  const isNodeLauncher = /^(?:node|nodejs)$/.test(executable) && /^codex(?:\.js)?$/.test(basename(argv[1] ?? "")) && argv[2] === "exec";
  if ((!isCodex && !isNodeLauncher) || output !== log) return null;
  const task = input?.endsWith(".md") ? await head(join(proc, "fd/0"), READ_REGULAR) : null;
  const logHead = titleIn(task) ? null : await head(log);
  const submitted = logHead?.split(/\nuser\r?\n/)[1]?.split(/\n(?:codex|assistant|exec|thinking)\r?\n/)[0];
  const progress = await withFile(log, READ_REGULAR | constants.O_NOFOLLOW, async (handle, info) => {
    const start = Math.max(0, info.size - CHUNK_BYTES);
    const lines = (await readSlice(handle, start, info.size - start)).toString("utf8").split("\n");
    if (start) lines.shift();
    return lines.reverse().find(meaningful) ?? "";
  });
  const observedStart = new Date(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8),
    +id.slice(9, 11), +id.slice(11, 13), +id.slice(13, 15)).getTime();
  return {
    id, name: shortText(titleIn(task) || titleIn(submitted) || "Codex 任务", 100),
    elapsed: Math.max(0, (at - Math.min(observedStart, marker.at)) / 1000),
    progress: shortText(progress || "", 60),
  };
}

export function createCodexReader({
  sessionsDir = "/home/agent/.codex/sessions", runsDir = "/home/agent/.codex-runs",
  procRoot = "/proc", platform = process.platform, now = Date.now,
} = {}) {
  let quota;
  let result;
  let pending;

  async function percent() {
    const session = await latestSession(sessionsDir);
    return session ? withFile(session, READ_REGULAR | constants.O_NOFOLLOW, async (handle, info) => {
      if (quota?.path === session && quota.modified === info.mtimeMs && quota.size === info.size) return quota.value;
      let value = null;
      for await (const line of reverseLines(handle, info.size)) {
        value = codexRateLimit(line);
        if (value !== null) break;
      }
      quota = { path: session, modified: info.mtimeMs, size: info.size, value };
      return value;
    }) : null;
  }

  async function activeTasks(at) {
    const dir = await stat(runsDir).catch(() => null);
    if (!dir?.isDirectory()) return [];
    const entries = await readdir(runsDir, { withFileTypes: true }).catch(() => []);
    const tasks = (await Promise.all(entries.filter((entry) => entry.isFile() && entry.name.endsWith(".pid"))
      .map((entry) => entry.name.slice(0, -4)).filter((id) => RUN_ID.test(id))
      .map((id) => taskFromRun(runsDir, id, procRoot, dir.uid, at)))).filter(Boolean);
    return tasks.sort((a, b) => b.id.localeCompare(a.id));
  }

  function status() {
    if (pending) return pending;
    const at = now();
    if (platform !== "linux") return Promise.resolve({ supported: false, at, usedPercent: null, tasks: [] });
    if (result && at - result.at < 1_800) return Promise.resolve(result);
    pending = Promise.all([percent(), activeTasks(at)]).then(([usedPercent, tasks]) => {
      result = { supported: true, at, usedPercent, tasks };
      return result;
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return { status };
}
