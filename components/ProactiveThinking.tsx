import { GIcon } from "@/components/glass/Wall";
import type { ProactiveThinking as Thinking } from "@/lib/model";

export function ProactiveThinking({ thinking }: { thinking?: Thinking }) {
  if (!thinking?.tags?.length || !thinking.summary) return null;
  return <details className="proactive-thinking">
    <summary><span className="proactive-thinking-closed">查看思考过程 <GIcon n="right" s={13} /></span>
      <span className="proactive-thinking-open"><GIcon n="clock" s={15} />思考过程 <small>收起 <GIcon n="right" s={13} /></small></span>
    </summary>
    <div className="proactive-thinking-tags">{thinking.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
    <p>{thinking.summary}</p>
  </details>;
}
