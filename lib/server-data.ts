export type ServerUsage = { totalBytes: number; usedBytes: number; percent: number };

export type ServerPoint = {
  at: number;
  cpuPercent: number | null;
  memoryPercent: number | null;
  down: number | null;
  up: number | null;
};

export type ServerOverview = { supported: false } | {
  supported: true;
  at: number;
  uptime: number;
  load: number | null;
  cpu: { cores: number; percent: number | null } | null;
  memory: ServerUsage | null;
  swap: ServerUsage | null;
  disk: ServerUsage | null;
  network: { down: number | null; up: number | null; totalDown: number; totalUp: number } | null;
  history: ServerPoint[];
};

export type ServerService = {
  id: string;
  name: string;
  state: "running" | "stopped" | "failed" | "starting" | "stopping" | "unknown";
  since: number | null;
  memoryBytes: number | null;
  cpuPercent: number | null;
};

export type ServerServices = { supported: boolean; at: number; services: ServerService[] };
export type ServerLogs = { supported: boolean; at: number; lines: string[] };
export type ServerCodex = {
  supported: boolean;
  at: number;
  usedPercent: number | null;
  tasks: { id: string; name: string; elapsed: number; progress: string }[];
};

const MB = 1024 ** 2;

export function percent(value: number | null | undefined, decimals = 0) {
  return value == null ? "—" : `${value.toFixed(decimals)}%`;
}

export function megabytes(value: number | null | undefined) {
  return value == null ? "—" : `${Math.round(value / MB)} MB`;
}

export function storageSize(value: number) {
  return value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(1)} GB` : megabytes(value);
}

export function rate(value: number | null) {
  if (value === null) return "—";
  return value >= MB ? `${(value / MB).toFixed(1)} MB/s` : `${(value / 1024).toFixed(1)} KB/s`;
}

export function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days} 天 ${hours % 24} 小时`;
  if (hours) return `${hours} 小时 ${minutes % 60} 分钟`;
  if (minutes) return `${minutes} 分钟`;
  return `${Math.floor(seconds)} 秒`;
}
