import type { Msg } from "@/lib/model";

export default function CallCard({ m, name, onOpen }: { m: Msg; name: string; onOpen?: () => void }) {
  const call = m.call;
  if (!call) return null;
  return <div className={`ec-callrow ${call.dir === "out" ? "me" : ""}`}>
    <button type="button" data-cssg className="g ec-callcard press" onClick={onOpen} aria-label={call.missed ? "回拨" : "看通话记录"}>
      <span className={`ec-ci ${call.missed ? "miss" : call.dir === "out" ? "out" : "in"}`}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">{call.dir === "out" ? <path d="M7 17L17 7M9 7h8v8" /> : <path d="M17 7L7 17M7 9v8h8" />}</svg>
      </span>
      <span className="ec-cc">
        <b>{call.dir === "out" ? `你打给 ${name}` : `${name} 打来的电话`}</b>
        <small className={call.missed ? "miss" : ""}>{call.missed ? "未接" : `${m.text} · 点开看记录`}</small>
      </span>
      {call.missed && <span className="ec-callback">回拨</span>}
    </button>
  </div>;
}
