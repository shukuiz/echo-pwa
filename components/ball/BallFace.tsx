"use client";
// 悬浮球长什么样：玻璃 / 雪花 / 液体唱片三种预设，或者自己的透明底 PNG、GIF 动图
import { useBlobUrl } from "@/lib/idb";
import type { BallStyle } from "@/lib/ball";

export function Snowflake() {
  const arms = [0, 60, 120, 180, 240, 300];
  return (
    <svg viewBox="-50 -50 100 100" className="ball-snow" aria-hidden>
      <g stroke="#fff" strokeWidth="4.2" strokeLinecap="round" fill="none">
        {arms.map((a) => (
          <g key={a} transform={`rotate(${a})`}>
            <path d="M0 0V-34" />
            <path d="M0-13l-9-7M0-13l9-7" />
            <path d="M0-22l-7-6M0-22l7-6" />
            <circle cx="0" cy="-35" r="2.6" fill="#fff" stroke="none" />
          </g>
        ))}
        <path d="M0-6l5.2 3v6L0 6l-5.2-3v-6z" strokeWidth="3" />
      </g>
    </svg>
  );
}

export default function BallFace({ style, customKey, spinning = false, size }: { style: BallStyle; customKey?: string; spinning?: boolean; size: number }) {
  const custom = useBlobUrl(style === "custom" ? customKey : undefined);
  if (style === "custom" && custom) {
    return <img src={custom} alt="" className="ball-custom" style={{ width: size, height: size }} draggable={false} />;
  }
  if (style === "vinyl") {
    return (
      <span className={`ball-face ball-vinyl ${spinning ? "spin" : ""}`} style={{ width: size, height: size }}>
        <span className="ball-vinyl-sheen" />
        <span className="ball-vinyl-label" />
      </span>
    );
  }
  return (
    <span className={`ball-face ball-glass ${style === "snow" ? "is-snow" : ""}`} style={{ width: size, height: size }}>
      {style === "snow" ? <Snowflake /> : <span className="ball-glass-dot" />}
      <span className="ball-glass-hl" />
    </span>
  );
}
