// 加载中的灰色占位条：只用当前文字颜色的浅灰，跟随明暗模式，不引入新颜色。
export function Skeleton({ rows = 3, className = "" }: { rows?: number; className?: string }) {
  return <div className={`echo-skel ${className}`} role="status" aria-label="加载中" aria-busy="true">
    {Array.from({ length: rows }, (_, i) => <span key={i} className="echo-skel-row" style={{ width: `${[92, 76, 84, 64, 88][i % 5]}%` }} />)}
  </div>;
}
