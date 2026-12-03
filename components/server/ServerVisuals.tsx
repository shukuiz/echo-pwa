import type { ServerPoint } from "@/lib/server-data";
import { percent } from "@/lib/server-data";

export function ServerIcon({ size = 24, weight = 1.8 }: { size?: number; weight?: number }) {
  return <svg className="i" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="7" rx="2" />
    <rect x="3" y="13" width="18" height="7" rx="2" />
    <path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" />
  </svg>;
}

export function StatusDot({ state }: { state: "online" | "offline" | "unknown" }) {
  return <span className="server-status-dot" data-state={state} aria-hidden="true" />;
}

export function ServerRing({ value, label }: { value: number | null | undefined; label: string }) {
  return <span className="server-ring" role="img" aria-label={`${label} ${percent(value)}`}>
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle className="server-ring-track" cx="24" cy="24" r="20" />
      {value != null && value > 0 && <circle cx="24" cy="24" r="20" pathLength="100"
        strokeDasharray={`${Math.min(100, value)} 100`} transform="rotate(-90 24 24)" />}
    </svg>
    <strong aria-hidden="true">{percent(value)}</strong>
  </span>;
}

const CHART_HEIGHT = 38;
const CHART_WIDTH = 160;

type Series = Exclude<keyof ServerPoint, "at">;

export function Sparkline({ history, series, max = 100 }: { history: ServerPoint[]; series: Series[]; max?: number }) {
  const latest = history[history.length - 1]?.at ?? 0;
  function path(key: Series) {
    let previous = 0;
    return history.map((point) => {
      const value = point[key];
      if (value === null) { previous = 0; return ""; }
      const x = Math.max(1, CHART_WIDTH - 1 - (latest - point.at) * (CHART_WIDTH - 2) / 120_000);
      const y = CHART_HEIGHT - 3 - Math.min(1, value / max) * (CHART_HEIGHT - 6);
      const command = previous && point.at - previous <= 6_000 ? "L" : "M";
      previous = point.at;
      return `${command}${x.toFixed(2)} ${y.toFixed(2)}`;
    }).join("");
  }

  return <svg className="server-spark" viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
    <path className="server-spark-guide" d={`M0 ${CHART_HEIGHT / 2}H${CHART_WIDTH}M0 ${CHART_HEIGHT - 3}H${CHART_WIDTH}`} />
    {series.map((key) => <path key={key} className={key === "up" ? "server-spark-secondary" : "server-spark-primary"} d={path(key)} />)}
  </svg>;
}
