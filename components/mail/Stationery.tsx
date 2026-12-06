"use client";

// 仿真信纸 / 信封 / 邮票：全部 SVG + CSS 画，不用外链图片
import { useId, type ReactNode } from "react";

const useSvgId = () => useId().replace(/[^a-zA-Z0-9_-]/g, "");

/* ---------------- 邮票 ---------------- */

function StampArt({ id, uid }: { id: string; uid: string }) {
  switch (id) {
    case "wenyi-daisy": return <>
      <rect x="7" y="7" width="46" height="50" fill="#e7ecdc" />
      <path d="M30 56 C29 46 31 40 30 33" stroke="#7d9468" strokeWidth="1.6" fill="none" />
      <path d="M30 46 C24 43 22 39 21 36 C26 37 29 40 30 44" fill="#8ea676" />
      {Array.from({ length: 10 }, (_, i) => <ellipse key={i} cx="30" cy="22" rx="3" ry="8.5" fill="#fffdf6" stroke="#d9d3c2" strokeWidth=".5"
        transform={`rotate(${i * 36} 30 30) translate(0 -1)`} />)}
      <circle cx="30" cy="30" r="5" fill="#e9b94a" /><circle cx="29" cy="29" r="1.6" fill="#f5d785" />
    </>;
    case "wenyi-moon": return <>
      <defs><linearGradient id={`${uid}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9bfd9" /><stop offset="1" stopColor="#f3d6c4" /></linearGradient></defs>
      <rect x="7" y="7" width="46" height="50" fill={`url(#${uid}s)`} />
      <circle cx="39" cy="20" r="6" fill="#fff8e8" />
      <path d="M7 44 L18 32 L25 38 L34 27 L53 43 L53 57 L7 57Z" fill="#8f86a8" />
      <path d="M7 50 L16 43 L27 49 L38 41 L53 50 L53 57 L7 57Z" fill="#665e80" />
    </>;
    case "kraft-horn": return <>
      <rect x="7" y="7" width="46" height="50" fill="#d8b98c" />
      <circle cx="26" cy="30" r="9" fill="none" stroke="#5b3a22" strokeWidth="3" />
      <path d="M33 25 L45 18 L47 34 L35 31Z" fill="#5b3a22" />
      <path d="M14 34 L18 30" stroke="#5b3a22" strokeWidth="3" strokeLinecap="round" />
      <path d="M10 50 H50" stroke="#5b3a22" strokeWidth=".8" strokeDasharray="2 2" />
    </>;
    case "kraft-lighthouse": return <>
      <rect x="7" y="7" width="46" height="50" fill="#e6d2ab" />
      <path d="M30 18 L18 12 L18 24Z M30 18 L44 11 L44 25Z" fill="#f4e6b8" opacity=".9" />
      <path d="M26 20 H34 L36 48 H24Z" fill="#f6efe2" />
      <path d="M25.6 26 H34.4 L34.9 33 H25.1Z M24.7 39 H35.3 L35.8 46 H24.2Z" fill="#a8492f" />
      <rect x="27" y="15" width="6" height="5" fill="#5b3a22" /><path d="M26 15 L30 11 L34 15Z" fill="#a8492f" />
      <path d="M7 48 Q14 45 20 48 T33 48 T46 48 T53 47 V57 H7Z" fill="#7d8f8c" />
    </>;
    case "cool-plane": return <>
      <rect x="7" y="7" width="46" height="50" fill="#dce8f1" />
      <path d="M11 49 Q22 44 24 37" stroke="#7c9bbb" strokeWidth="1" strokeDasharray="2 2.5" fill="none" />
      <path d="M22 36 L49 16 L34 44 L30 35Z" fill="#fff" stroke="#5e7fa3" strokeWidth="1" strokeLinejoin="round" />
      <path d="M30 35 L49 16 L27 40Z" fill="#c4d6e6" stroke="#5e7fa3" strokeWidth="1" strokeLinejoin="round" />
      <circle cx="16" cy="17" r="3" fill="#fff" opacity=".8" /><circle cx="20" cy="16" r="4" fill="#fff" opacity=".8" />
    </>;
    case "cool-whale": return <>
      <rect x="7" y="7" width="46" height="50" fill="#cfe5e3" />
      <path d="M7 44 Q17 40 27 44 T53 43 V57 H7Z" fill="#9cc8c4" />
      <path d="M14 36 C14 27 24 23 33 25 C40 26 44 30 46 27 L50 22 L49 31 C47 36 42 40 32 40 C22 41 14 40 14 36Z" fill="#4f7c9a" />
      <path d="M16 37 C24 39 34 39 42 35" stroke="#dcecf2" strokeWidth="1.4" fill="none" />
      <circle cx="21" cy="31" r="1.2" fill="#fff" />
      <path d="M22 22 C21 18 18 16 16 16 M22 22 C23 18 26 16 28 16" stroke="#6fa3c0" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </>;
    case "lace-bow": return <>
      <rect x="7" y="7" width="46" height="50" fill="#fbe2e6" />
      {Array.from({ length: 5 }, (_, i) => <circle key={i} cx={12 + i * 9} cy="13" r="1.5" fill="#fff" stroke="#e8bcc4" strokeWidth=".5" />)}
      <path d="M30 31 C22 22 13 24 14 31 C15 38 23 37 30 31Z M30 31 C38 22 47 24 46 31 C45 38 37 37 30 31Z" fill="#e7a3b1" stroke="#c9798b" strokeWidth="1" />
      <path d="M28 33 L22 49 L26 47 L28 51Z M32 33 L38 49 L34 47 L32 51Z" fill="#e7a3b1" stroke="#c9798b" strokeWidth=".8" />
      <circle cx="30" cy="31" r="3.4" fill="#d88b9c" />
    </>;
    default: return <>
      <rect x="7" y="7" width="46" height="50" fill="#fdeef0" />
      <path d="M30 40 C26 46 22 50 18 53 M30 40 C32 47 34 51 36 54" stroke="#7f9e78" strokeWidth="1.3" fill="none" />
      <path d="M24 47 C18 46 16 43 15 40 C20 40 23 43 24 47Z M34 47 C40 45 42 42 43 39 C38 39 35 42 34 47Z" fill="#94b48b" />
      <circle cx="30" cy="28" r="11" fill="#e88d9f" />
      <path d="M30 28 m-7 0 a7 7 0 1 1 7 7 a5 5 0 1 1 -5 -6 a3 3 0 1 1 3 3" fill="none" stroke="#b9566e" strokeWidth="1.3" />
    </>;
  }
}

export function Stamp({ id, size = 52, className = "" }: { id: string; size?: number; className?: string }) {
  const uid = useSvgId();
  const holes: ReactNode[] = [];
  for (let x = 3; x <= 57; x += 6) holes.push(<circle key={`t${x}`} cx={x} cy="0" r="2.2" />, <circle key={`b${x}`} cx={x} cy="72" r="2.2" />);
  for (let y = 3; y <= 69; y += 6) holes.push(<circle key={`l${y}`} cx="0" cy={y} r="2.2" />, <circle key={`r${y}`} cx="60" cy={y} r="2.2" />);
  const value = { wenyi: "80分", kraft: "1.20", cool: "航空 2元", lace: "80分" }[id.split("-")[0]] || "80分";
  return <svg className={`mail-stamp ${className}`} viewBox="0 0 60 72" width={size} height={size * 1.2} aria-hidden>
    <defs>
      <mask id={`${uid}m`}><rect width="60" height="72" fill="#fff" /><g fill="#000">{holes}</g></mask>
      <filter id={`${uid}d`} x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy=".8" stdDeviation=".8" floodOpacity=".25" /></filter>
    </defs>
    <g filter={`url(#${uid}d)`}>
      <rect width="60" height="72" fill="#fffdf8" mask={`url(#${uid}m)`} />
    </g>
    <StampArt id={id} uid={uid} />
    <rect x="7" y="7" width="46" height="50" fill="none" stroke="#0002" strokeWidth=".6" />
    <text x="30" y="66" textAnchor="middle" fontSize="6.4" fill="#6b5f52" fontFamily="serif">{value}</text>
  </svg>;
}

/* ---------------- 信封 ---------------- */

function Postmark({ x, y, color, label }: { x: number; y: number; color: string; label: string }) {
  return <g transform={`translate(${x} ${y}) rotate(-12)`} fill="none" stroke={color} opacity=".72">
    <circle r="21" strokeWidth="1.4" /><circle r="16" strokeWidth=".8" />
    <text y="3" textAnchor="middle" fontSize="8" fill={color} stroke="none" fontFamily="serif">{label}</text>
    <path d="M24 -8 q8 -4 16 0 t16 0 t16 0 M24 0 q8 -4 16 0 t16 0 t16 0 M24 8 q8 -4 16 0 t16 0 t16 0" strokeWidth="1.2" />
  </g>;
}

export function Envelope({ id, stamp, from, to, date, className = "" }: {
  id: string; stamp: string; from?: string; to?: string; date?: string; className?: string;
}) {
  const uid = useSvgId();
  const tone = {
    wenyi: { base: "#f5eedf", flap: "#ede3cf", line: "#cbbd9f", ink: "#5c5040" },
    kraft: { base: "#c79d6e", flap: "#b98f61", line: "#8e6740", ink: "#3f2a18" },
    cool: { base: "#eef3f7", flap: "#e1e9f0", line: "#a9bccd", ink: "#3d566e" },
    lace: { base: "#fbeef0", flap: "#f6e0e4", line: "#e4b9c2", ink: "#7a4d58" },
  }[id as "wenyi"] || { base: "#f5eedf", flap: "#ede3cf", line: "#cbbd9f", ink: "#5c5040" };
  const scallops: ReactNode[] = [];
  if (id === "lace") for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const pts = [[t * 160, t * 104], [320 - t * 160, t * 104]];
    pts.forEach(([cx, cy], k) => scallops.push(<circle key={`${i}-${k}`} cx={cx} cy={cy} r="7" />));
  }
  return <svg className={`mail-envelope ${className}`} viewBox="0 0 320 200" role="img" aria-label="信封">
    <defs>
      <filter id={`${uid}n`} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency={id === "kraft" ? ".9 .04" : ".85"} numOctaves="3" seed="7" result="t" />
        <feColorMatrix in="t" type="matrix" values={id === "kraft" ? "0 0 0 0 .25  0 0 0 0 .16  0 0 0 0 .07  0 0 0 .32 0" : "0 0 0 0 .4  0 0 0 0 .35  0 0 0 0 .3  0 0 0 .12 0"} result="c" />
        <feComposite in="c" in2="SourceGraphic" operator="in" />
      </filter>
      <pattern id={`${uid}air`} width="28" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="7" height="28" fill="#6f8fb3" /><rect x="14" width="7" height="28" fill="#8cc7b5" />
      </pattern>
      <filter id={`${uid}s`}><feDropShadow dx="0" dy="2" stdDeviation="2.5" floodOpacity=".18" /></filter>
    </defs>
    <g filter={`url(#${uid}s)`}><rect x="2" y="2" width="316" height="196" rx="6" fill={tone.base} /></g>
    <rect x="2" y="2" width="316" height="196" rx="6" fill={tone.base} filter={`url(#${uid}n)`} />
    {id === "cool" && <path fillRule="evenodd" fill={`url(#${uid}air)`} d="M2 8 a6 6 0 0 1 6 -6 H312 a6 6 0 0 1 6 6 V192 a6 6 0 0 1 -6 6 H8 a6 6 0 0 1 -6 -6Z M11 11 V189 H309 V11Z" />}
    <path d="M6 6 L160 108 L314 6" fill={tone.flap} stroke={tone.line} strokeWidth="1" opacity=".95" />
    <path d="M6 194 L128 98 M314 194 L192 98" stroke={tone.line} strokeWidth=".8" opacity=".7" />
    {id === "lace" && <g fill="#fffafb" stroke="#e7c3cb" strokeWidth=".6">{scallops}</g>}
    {id === "lace" && <g fill="#fff" stroke="#e2c6cc" strokeWidth=".5">{Array.from({ length: 9 }, (_, i) => <circle key={i} cx={40 + i * 30} cy={176} r="2.6" />)}</g>}
    {id === "kraft" && <g stroke="#ecdcb6" strokeWidth="3" fill="none" strokeLinecap="round">
      <path d="M2 128 H318" /><path d="M118 2 V198" />
      <path d="M2 128 H318 M118 2 V198" stroke="#a88a5c" strokeWidth="1" strokeDasharray="3 3" />
      <path d="M118 128 c-16 -16 -26 -2 -12 6 M118 128 c16 -16 26 -2 12 6 M118 128 l-8 20 M118 128 l10 18" stroke="#ecdcb6" strokeWidth="2.4" />
    </g>}
    {id === "wenyi" && <g transform="translate(160 108)">
      <path d="M-18 -2 C-20 -14 -8 -21 2 -19 C14 -19 21 -9 19 2 C18 14 8 20 -2 19 C-14 19 -20 10 -18 -2Z" fill="#8c2f34" />
      <circle r="12" fill="none" stroke="#6e2027" strokeWidth="1.4" />
      {Array.from({ length: 6 }, (_, i) => <ellipse key={i} cx="0" cy="-5" rx="2.4" ry="5" fill="#a8434a" transform={`rotate(${i * 60})`} />)}
      <circle r="2.4" fill="#6e2027" />
      <path d="M-34 60 q-6 -18 4 -34 M-30 44 q-9 -2 -12 -9 M-31 36 q7 -5 6 -12" stroke="#a6906a" strokeWidth="1.2" fill="none" opacity=".7" transform="translate(-60 -16)" />
    </g>}
    {id === "lace" && <g transform="translate(160 106)">
      <path d="M0 0 C-12 -14 -26 -10 -24 0 C-22 10 -10 8 0 0Z M0 0 C12 -14 26 -10 24 0 C22 10 10 8 0 0Z" fill="#eaa9b6" stroke="#c9798b" />
      <path d="M-2 2 L-10 22 M2 2 L10 22" stroke="#c9798b" strokeWidth="3" strokeLinecap="round" />
      <circle r="4" fill="#fff6f7" stroke="#c9798b" />
    </g>}
    {id === "cool" && <text x="24" y="40" fontSize="11" letterSpacing="2" fill="#5e7fa3" fontFamily="sans-serif" fontWeight="700">航空 · AIR MAIL</text>}
    <svg x="250" y="18" width="52" height="62" viewBox="0 0 60 72"><Stamp id={stamp} size={60} /></svg>
    {id !== "lace" && <Postmark x={248} y={70} color={id === "kraft" ? "#3f2a18" : id === "cool" ? "#3d566e" : "#7a5a4a"} label={date || "邮 局"} />}
    <g fill={tone.ink} fontFamily="'ZhiSong','Songti SC',serif">
      {to && <text x="150" y="158" fontSize="17">{to} 收</text>}
      {from && <text x="306" y="186" fontSize="12" textAnchor="end" opacity=".8">寄自 {from}</text>}
    </g>
    <path d="M140 166 H290" stroke={tone.line} strokeWidth=".8" />
  </svg>;
}

/* ---------------- 信纸点缀 ---------------- */

function Lace({ side, uid }: { side: "top" | "bottom" | "left" | "right"; uid: string }) {
  const vertical = side === "left" || side === "right";
  const tile = <pattern id={`${uid}${side}`} width="24" height="22" patternUnits="userSpaceOnUse">
    {/* 镂空：evenodd 把小孔挖成真的透明 */}
    <path fillRule="evenodd" fill="#fffaf8" stroke="#ead2d6" strokeWidth=".6"
      d="M0 0 H24 V10 A12 12 0 0 1 0 10Z M12 10 m-3.2 0 a3.2 3.2 0 1 0 6.4 0 a3.2 3.2 0 1 0 -6.4 0Z M4.5 4 m-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0Z M19.5 4 m-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0Z M12 17 m-1.3 0 a1.3 1.3 0 1 0 2.6 0 a1.3 1.3 0 1 0 -2.6 0Z" />
  </pattern>;
  return <svg className={`lp-lace lp-lace-${side}`} aria-hidden preserveAspectRatio="none">
    <defs>{tile}</defs>
    <g transform={side === "bottom" ? "scale(1 -1) translate(0 -22)" : ""}>
      {vertical ? <rect width="22" height="100%" fill={`url(#${uid}${side})`} style={{ transformOrigin: "11px 11px" }} />
        : <rect width="100%" height="22" fill={`url(#${uid}${side})`} />}
    </g>
  </svg>;
}

function Sprig({ className, color = "#a8956b" }: { className: string; color?: string }) {
  return <svg className={className} viewBox="0 0 120 160" aria-hidden>
    <g fill="none" stroke={color} strokeLinecap="round">
      <path d="M60 158 C58 120 64 80 56 30" strokeWidth="1.4" />
      {[[58, 120, -1], [60, 100, 1], [58, 80, -1], [58, 60, 1], [57, 44, -1]].map(([x, y, d], i) =>
        <path key={i} d={`M${x} ${y} c${d * 14} -4 ${d * 22} -14 ${d * 24} -24 c${-d * 12} 2 ${-d * 20} 10 ${-d * 24} 24`} fill={color} fillOpacity=".18" strokeWidth="1" />)}
    </g>
    <g fill={color} fillOpacity=".3">
      {Array.from({ length: 6 }, (_, i) => <ellipse key={i} cx="56" cy="20" rx="4" ry="9" transform={`rotate(${i * 60} 56 28)`} />)}
    </g>
  </svg>;
}

export function PaperDecor({ paper }: { paper: string }) {
  const uid = useSvgId();
  switch (paper) {
    case "wenyi-ivory": return <>
      <span className="lp-wash lp-wash-tr" /><Sprig className="lp-sprig lp-sprig-br" />
    </>;
    case "wenyi-petal": return <>
      <span className="lp-wash lp-wash-bl" />
      <Sprig className="lp-sprig lp-sprig-tl" color="#b07f86" />
      <svg className="lp-petals" viewBox="0 0 100 60" aria-hidden>{[[12, 20, 20], [30, 8, -30], [52, 30, 60], [74, 12, 10], [88, 40, -50]].map(([x, y, r], i) =>
        <ellipse key={i} cx={x} cy={y} rx="5" ry="2.6" fill="#d9a3a8" opacity=".4" transform={`rotate(${r} ${x} ${y})`} />)}</svg>
    </>;
    case "kraft-lined": return <svg className="lp-inkstamp" viewBox="0 0 100 100" aria-hidden>
      <g fill="none" stroke="#6b3b22" opacity=".42" transform="rotate(-14 50 50)">
        <circle cx="50" cy="50" r="44" strokeWidth="3" strokeDasharray="60 3 30 2" /><circle cx="50" cy="50" r="34" strokeWidth="1.2" />
        <text x="50" y="47" textAnchor="middle" fontSize="13" fill="#6b3b22" stroke="none" fontFamily="serif">echo 邮局</text>
        <text x="50" y="64" textAnchor="middle" fontSize="9" fill="#6b3b22" stroke="none" fontFamily="serif" letterSpacing="2">POST</text>
      </g>
    </svg>;
    case "kraft-twine": return <>
      <svg className="lp-twine" viewBox="0 0 200 120" aria-hidden preserveAspectRatio="none">
        <path d="M0 96 L200 8" stroke="#efe0bb" strokeWidth="5" /><path d="M0 96 L200 8" stroke="#a7875a" strokeWidth="1.2" strokeDasharray="3 3" />
        <path d="M0 106 L200 18" stroke="#efe0bb" strokeWidth="4" opacity=".8" />
      </svg>
      <span className="lp-tag">寄</span>
    </>;
    case "cool-airmail": return <span className="lp-airmail-label">航空 · AIR MAIL</span>;
    case "cool-mint": return <svg className="lp-flake" viewBox="0 0 100 100" aria-hidden>
      <g stroke="#7fb3a6" strokeWidth="2" strokeLinecap="round" opacity=".35">
        {Array.from({ length: 6 }, (_, i) => <g key={i} transform={`rotate(${i * 60} 50 50)`}><path d="M50 50 V10 M50 24 l-8 -8 M50 24 l8 -8 M50 36 l-6 -6 M50 36 l6 -6" /></g>)}
      </g>
    </svg>;
    case "lace-cream": return <>
      <Lace side="top" uid={uid} /><Lace side="bottom" uid={uid} />
      <svg className="lp-bow" viewBox="0 0 60 40" aria-hidden>
        <path d="M30 18 C20 4 6 8 8 18 C10 28 22 26 30 18Z M30 18 C40 4 54 8 52 18 C50 28 38 26 30 18Z" fill="#efb8c3" stroke="#d08796" />
        <path d="M28 20 L20 38 M32 20 L40 38" stroke="#d08796" strokeWidth="3" strokeLinecap="round" /><circle cx="30" cy="18" r="4" fill="#fff4f6" stroke="#d08796" />
      </svg>
    </>;
    case "lace-pearl": return <>
      <Lace side="top" uid={uid} />
      <svg className="lp-pearls" viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden>
        <path d="M0 4 Q150 40 300 4" fill="none" stroke="#e7cdd2" strokeWidth=".8" />
        {Array.from({ length: 21 }, (_, i) => { const t = i / 20; const y = 4 + 36 * t * (1 - t) * 2 * .5 * 2; return <circle key={i} cx={t * 300} cy={y} r="3.6" fill="#fffdfb" stroke="#e5ccd1" strokeWidth=".6" />; })}
      </svg>
    </>;
    default: return null;
  }
}

const LINED = new Set(["wenyi-ivory", "kraft-lined", "cool-airmail", "lace-cream", "lace-pearl"]);
const paperClass = (paper: string) => `lp lp-${paper} lp-set-${paper.split("-")[0]}${LINED.has(paper) ? " lp-lined" : ""}`;

/** 一张信纸：底色 / 纹理 / 横线由 CSS 画，点缀由 PaperDecor 画 */
export function Paper({ paper, children, className = "" }: { paper: string; children: ReactNode; className?: string }) {
  return <div className={`${paperClass(paper)} ${className}`}>
    <PaperDecor paper={paper} />
    <div className="lp-inner">{children}</div>
  </div>;
}

/** 小色块预览（选信纸用） */
export function PaperSwatch({ paper }: { paper: string }) {
  return <div className={`${paperClass(paper)} lp-swatch`} aria-hidden><PaperDecor paper={paper} /><i /><i /><i /></div>;
}
