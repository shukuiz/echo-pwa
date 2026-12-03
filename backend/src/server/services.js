import { execFile } from "node:child_process";
import { isIP } from "node:net";
import { promisify } from "node:util";

const SERVICE_NAMES = {
  "echo-backend": "echo 后端",
  "serein-gateway": "Serein 网关",
  "serein-memory": "Serein 记忆",
  mihomo: "代理 mihomo",
  "cloudflared-echo": "echo 隧道",
  "cloudflared-serein": "Serein 隧道",
  "echo-stage": "测试站",
  "echo-stage-tunnel": "测试站隧道",
};

const UNITS = new Map(Object.entries(SERVICE_NAMES).map(([id, name]) => [`${id}.service`, { id, name }]));
const SHOW_PROPERTIES = "Id,LoadState,ActiveState,ActiveEnterTimestamp,InactiveEnterTimestamp,MemoryCurrent,CPUUsageNSec";
const execute = promisify(execFile);
const COMMAND_OPTIONS = {
  encoding: "utf8", timeout: 1500, maxBuffer: 512 * 1024,
  env: { ...process.env, LC_ALL: "C", TZ: "UTC", SYSTEMD_COLORS: "0" },
};

export function allowedService(id) {
  return UNITS.has(`${id}.service`);
}

export function redactLog(text) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, "[已打码]")
    .replace(/(["']?\b(?:proxy[-_ ]?authorization|authorization|set-cookie|cookie)\b["']?\s*[:=]\s*)[^\n]*/gi, "$1[已打码]")
    .replace(/\b(?:bearer|basic)\s+[a-z0-9._~+/=-]+/gi, "[已打码]")
    .replace(/((?:\b[\w-]{0,64}(?:token|secret|password|passwd|credential|api[-_ ]?key|private[-_ ]?key|access[-_ ]?key)[\w-]{0,32}|\bkey\b|密钥|口令|密码)["']?\s*(?:[:=]\s*|\s+(?=["'])))(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&\]}]+)/gi, "$1[已打码]")
    .replace(/((?:--[\w-]{0,64}(?:token|secret|password|passwd|credential|api-key|private-key|access-key)[\w-]{0,32}|\b(?:api[-_ ]?key|(?:access|refresh|session|auth)[-_ ]?token|token|secret|password|passwd)|密钥|口令|密码)[ \t]+)[a-z\d_./+~=-]{6,}/gi, "$1[已打码]")
    .replace(/\b(?:sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9_]{8,}|github_pat_[a-z0-9_]{8,}|xox[a-z]-[a-z0-9-]{8,}|eyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:AKIA|ASIA)[A-Z0-9]{16})\b/gi, "[已打码]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[已打码]@")
    .replace(/[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]{1,64}@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, "[已打码]")
    .replace(/[a-f\d]{0,4}:[a-f\d:.]{1,45}(?:%[\w.-]{1,64})?/gi, (candidate) => {
      if (isIP(candidate) === 6) return "[已打码]";
      const address = candidate.replace(/\.+$/, "");
      const punctuation = candidate.slice(address.length);
      if (isIP(address) === 6) return "[已打码]" + punctuation;
      const delimiter = address.indexOf(":");
      return isIP(address.slice(delimiter + 1)) === 6 ?
        address.slice(0, delimiter + 1) + "[已打码]" + punctuation : candidate;
    })
    .replace(/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w]|\.\d)/g, "[已打码]");
}

function parseTimestamp(value) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function systemdNumber(value) {
  const number = /^\d+$/.test(value ?? "") ? Number(value) : NaN;
  return Number.isSafeInteger(number) ? number : null;
}

function parseServices(output, previous, elapsed, at) {
  const byUnit = new Map();
  const cpu = new Map();
  for (const block of output.trim().split(/\r?\n\r?\n/)) {
    const props = Object.fromEntries([...block.matchAll(/^(\w+)=(.*)$/mg)].map(([, key, value]) => [key, value.trim()]));
    if (!UNITS.has(props.Id)) continue;
    const { ActiveState, LoadState } = props;
    const state = LoadState === "not-found" || !ActiveState ? "unknown" : ({
      active: "running", reloading: "running", inactive: "stopped", failed: "failed",
      activating: "starting", deactivating: "stopping",
    })[ActiveState] ?? "unknown";
    const changed = parseTimestamp(state === "running" ? props.ActiveEnterTimestamp : props.InactiveEnterTimestamp);
    const counter = systemdNumber(props.CPUUsageNSec);
    const last = previous.get(props.Id);
    cpu.set(props.Id, { counter, changed });
    byUnit.set(props.Id, {
      ...UNITS.get(props.Id), state, since: changed === null ? null : Math.max(0, (at - changed) / 1000),
      memoryBytes: systemdNumber(props.MemoryCurrent),
      cpuPercent: state === "running" && last?.changed === changed && last.counter !== null && counter !== null &&
        counter >= last.counter && elapsed > 0 ? (counter - last.counter) / (elapsed * 10_000) : null,
    });
  }
  return { cpu, services: [...UNITS.keys()].map((unit) => byUnit.get(unit) ?? {
    ...UNITS.get(unit), state: "unknown", since: null, memoryBytes: null, cpuPercent: null,
  }) };
}

export function createServiceReader({ run = execute, platform = process.platform, now = Date.now } = {}) {
  let previous = new Map();
  let cached;
  let pending;
  const logs = new Map();
  async function command(program, args) {
    if (platform !== "linux") return null;
    return run(program, args, COMMAND_OPTIONS).then(({ stdout }) => stdout, (error) =>
      program === "systemctl" && error.code === 1 && typeof error.stdout === "string" && error.stdout.trim() ? error.stdout : null);
  }

  async function services() {
    if (pending) return pending;
    const requestedAt = now();
    if (cached && requestedAt - cached.at < 1_800) return cached;
    pending = command("systemctl", ["show", "--no-pager", `--property=${SHOW_PROPERTIES}`, "--", ...UNITS.keys()])
      .then((output) => {
        const at = now();
        if (!output) {
          previous = new Map();
          cached = { supported: false, at, services: [] };
        } else {
          const next = parseServices(output, previous, at - (cached?.at ?? at), at);
          previous = next.cpu;
          cached = { supported: true, at, services: next.services };
        }
        return cached;
      }).finally(() => { pending = undefined; });
    return pending;
  }

  function readLogs(id, errors) {
    if (!allowedService(id)) throw new RangeError("unknown service");
    const unit = `${UNITS.get(`${id}.service`).id}.service`;
    const key = `${unit}/${errors}`;
    const at = now();
    const cachedLog = logs.get(key);
    if (cachedLog && (cachedLog.pending || at - cachedLog.at < 1_800)) return cachedLog.result;
    const entry = { at, pending: true };
    entry.result = command("journalctl", ["-u", unit, "-n", "50", "--no-pager", "-o", "short-iso", "--reverse",
      ...(errors ? ["-p", "err"] : [])]).then((output) => ({
      supported: output !== null, at: now(),
      lines: output === null ? [] : redactLog(output).split("\n")
        .filter((line) => line.trim() && line !== "-- No entries --").slice(0, 50),
    })).finally(() => { entry.pending = false; entry.at = now(); });
    logs.set(key, entry);
    return entry.result;
  }

  return { services, readLogs };
}
