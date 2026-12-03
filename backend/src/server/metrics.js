import { readFile, statfs } from "node:fs/promises";
import { join } from "node:path";

const INTERVAL_MS = 2_000;
const HISTORY_MS = 120_000;
const CAPACITY = HISTORY_MS / INTERVAL_MS + 1;
const IDLE_MS = 300_000;

export function parseCpu(text) {
  const fields = text.match(/^cpu\s+([\d \t]+)/m)?.[1].trim().split(/\s+/).slice(0, 8).map(Number);
  if (!fields || fields.length < 4) return null;
  return {
    total: fields.reduce((sum, value) => sum + value, 0),
    idle: fields[3] + (fields[4] ?? 0),
    cores: [...text.matchAll(/^cpu\d+\s/mg)].length,
  };
}

export function parseMemory(text) {
  const values = new Map([...text.matchAll(/^(\w+):\s+(\d+)\s+kB\b/mg)]
    .map(([, key, value]) => [key, Number(value) * 1024]));
  const total = values.get("MemTotal");
  const available = values.get("MemAvailable") ?? ["MemFree", "Buffers", "Cached", "SReclaimable"]
    .reduce((sum, key) => sum + (values.get(key) ?? 0), -(values.get("Shmem") ?? 0));
  const swapTotal = values.get("SwapTotal");
  return {
    memory: total > 0 && (values.has("MemAvailable") || values.has("MemFree")) ? usage(total, total - available) : null,
    swap: swapTotal !== undefined && values.has("SwapFree") ? usage(swapTotal, swapTotal - values.get("SwapFree")) : null,
  };
}

function usage(totalBytes, usedBytes) {
  const used = Math.max(0, Math.min(totalBytes, usedBytes));
  return { totalBytes, usedBytes: used, percent: totalBytes ? 100 * used / totalBytes : 0 };
}

export function parseNetwork(text) {
  const interfaces = new Map();
  for (const line of text.split("\n")) {
    const entry = line.match(/^\s*(\S+):\s+([\d \t]+)\s*$/);
    if (!entry || entry[1] === "lo") continue;
    const fields = entry[2].trim().split(/\s+/);
    if (fields.length >= 16) interfaces.set(entry[1], { down: Number(fields[0]), up: Number(fields[8]) });
  }
  return interfaces;
}

function counterDelta(current, previous) {
  return current >= previous ? current - previous : 0;
}

export function networkDelta(current, previous) {
  const delta = { down: 0, up: 0 };
  for (const [name, counters] of current) {
    const last = previous.get(name);
    if (!last) continue;
    delta.down += counterDelta(counters.down, last.down);
    delta.up += counterDelta(counters.up, last.up);
  }
  return delta;
}

export function sampleRates(current, previous) {
  const elapsed = current.uptime - previous.uptime;
  const cpuTotal = current.cpu && previous.cpu ? current.cpu.total - previous.cpu.total : 0;
  const cpuIdle = cpuTotal > 0 ? current.cpu.idle - previous.cpu.idle : 0;
  const cpuPercent = elapsed > 0 && cpuTotal > 0 && cpuIdle >= 0 && cpuIdle <= cpuTotal ? 100 * (cpuTotal - cpuIdle) / cpuTotal : null;
  const bytes = current.network && previous.network && elapsed > 0 ? networkDelta(current.network, previous.network) : null;
  return { cpuPercent, down: bytes ? bytes.down / elapsed : null, up: bytes ? bytes.up / elapsed : null };
}

function procNumber(text) {
  const value = Number(text?.trim().split(/\s+/)[0] || NaN);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export async function readMetrics(procRoot = "/proc", diskPath = "/") {
  const read = (file) => readFile(join(procRoot, file), "utf8").catch(() => "");
  const [stat, meminfo, loadavg, uptime, net, disk] = await Promise.all([
    read("stat"), read("meminfo"), read("loadavg"), read("uptime"), read("net/dev"),
    typeof statfs === "function" ? statfs(diskPath).catch(() => null) : null,
  ]);
  return {
    uptime: procNumber(uptime),
    load: procNumber(loadavg),
    cpu: parseCpu(stat),
    ...parseMemory(meminfo),
    disk: disk && disk.blocks > 0 ? usage(disk.blocks * disk.bsize, (disk.blocks - disk.bfree) * disk.bsize) : null,
    network: net ? parseNetwork(net) : null,
  };
}

export function createMetricsSampler({ read = readMetrics, platform = process.platform, now = Date.now, clock = globalThis } = {}) {
  const ring = Array(CAPACITY);
  let head = 0;
  let size = 0;
  let lastView = 0;
  let timer;
  let pending;
  let previous;
  let networkBaseline;
  let totals = { down: 0, up: 0 };
  let snapshot = { supported: false };
  let stopped = false;

  function sample() {
    if (pending) return pending;
    pending = read().then((current) => {
      const at = now();
      if (current.uptime === null) {
        previous = undefined;
        snapshot = { supported: false };
        return;
      }
      const rates = previous ? sampleRates(current, previous) : { cpuPercent: null, down: null, up: null };
      if (current.network) {
        if (networkBaseline && current.uptime >= networkBaseline.uptime) {
          const delta = networkDelta(current.network, networkBaseline.network);
          totals = { down: totals.down + delta.down, up: totals.up + delta.up };
        } else {
          totals = { down: 0, up: 0 };
        }
        networkBaseline = current;
      }
      previous = current;
      ring[head] = { at, cpuPercent: rates.cpuPercent, memoryPercent: current.memory?.percent ?? null, down: rates.down, up: rates.up };
      head = (head + 1) % CAPACITY;
      size = Math.min(size + 1, CAPACITY);
      snapshot = {
        supported: true, at, uptime: current.uptime, load: current.load,
        cpu: current.cpu ? { cores: current.cpu.cores, percent: rates.cpuPercent } : null,
        memory: current.memory, swap: current.swap, disk: current.disk,
        network: current.network ? { down: rates.down, up: rates.up, totalDown: totals.down, totalUp: totals.up } : null,
      };
    }).finally(() => { pending = undefined; });
    return pending;
  }

  function stop() {
    if (timer === undefined) return;
    clock.clearInterval(timer);
    timer = undefined;
    previous = undefined;
    size = 0;
  }

  async function observe() {
    if (platform !== "linux" || stopped) return;
    lastView = now();
    if (timer === undefined) {
      timer = clock.setInterval(() => {
        if (now() - lastView >= IDLE_MS) stop();
        else void sample();
      }, INTERVAL_MS);
      timer.unref?.();
      await sample();
    } else if (pending) await pending;
  }

  async function overview() {
    await observe();
    if (!snapshot.supported) return snapshot;
    const history = Array.from({ length: size }, (_, index) => ring[(head - size + index + CAPACITY) % CAPACITY])
      .filter((point) => point.at >= snapshot.at - HISTORY_MS);
    return { ...snapshot, history };
  }

  return {
    async initialize() {
      if (platform !== "linux") return;
      const initial = await read();
      if (initial.uptime !== null && initial.network) networkBaseline = initial;
    },
    observe, overview,
    close() { stopped = true; stop(); },
  };
}
