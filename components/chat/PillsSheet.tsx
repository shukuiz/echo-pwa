"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { NativeSheet } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { api, type Pill } from "@/lib/api";

export default function PillsSheet({ attached, onAttach, onClose }: {
  attached: Pill[]; onAttach: (pills: Pill[]) => void; onClose: () => void;
}) {
  const [catalog, setCatalog] = useState<Pill[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(() => attached.map(pill => pill.id));
  useEffect(() => {
    const controller = new AbortController();
    api.getPills(controller.signal).then(setCatalog).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  const picked = selected.flatMap(id => catalog?.find(pill => pill.id === id) ?? []);
  const conflicts = [["P008", "P009"], ["P010", "P012"]].some(pair => pair.every(id => selected.includes(id)));

  return createPortal(
    <NativeSheet title="吃药" onClose={onClose} className="pills-sheet">
      <p className="pills-sheet-hint">只给下一条发送的消息使用。</p>
      <div className="pills-sheet-list" role="group" aria-label="药丸">
        {catalog?.map(pill => {
          const checked = selected.includes(pill.id);
          return <button key={pill.id} type="button" className="pills-option" aria-pressed={checked} title={pill.when}
            onClick={() => setSelected(ids => checked ? ids.filter(id => id !== pill.id) : [...ids, pill.id])}>
            <span className="pills-option-copy"><strong>{pill.name}</strong><span>{pill.when}</span></span>
            <span className="pills-option-check" aria-hidden="true">{checked && <GIcon n="check" s={15} w={2.5} />}</span>
          </button>;
        })}
        {(!catalog?.length || failed) && <p className="pills-sheet-hint" role="status">
          {failed ? "药丸列表暂时读不到，请确认新版 Echo 后端已接通。" : catalog ? "暂时没有药丸。" : "正在读取药丸…"}
        </p>}
      </div>
      {conflicts && <p className="pills-sheet-hint" role="status">选中的药丸可能有冲突。</p>}
      <button type="button" className="pills-attach" disabled={!picked.length} onClick={() => onAttach(picked)}>挂上</button>
    </NativeSheet>, document.body,
  );
}
