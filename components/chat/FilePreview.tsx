"use client";
// 文件预览：发出去的附件、TA 发来的文件都能点开看。正文在手机本地（IndexedDB），不上传第二次
import { useEffect, useState } from "react";
import { getBlob, putBlob } from "@/lib/idb";

export type PreviewFile = { name: string; text?: string; from: "me" | "ta"; who?: string; key?: string; chars?: number };

const extOf = (name: string) => (name.split(".").pop() || "").slice(0, 4).toUpperCase() || "TXT";
const extColor = (ext: string) =>
  ext === "PDF" ? "#d65b5b" : ext.startsWith("DOC") ? "#4d7cc7" : ext === "MD" ? "#5f8f86" : ext === "JSON" ? "#8b74b8" : "#7d8799";

/** 发附件时把抽出来的文字存一份在本机，刷新后还能点开看 */
export async function keepFileText(key: string, text: string) {
  if (!text) return;
  try { await putBlob(key, new Blob([text], { type: "text/plain;charset=utf-8" })); } catch {}
}
export async function loadFileText(key: string): Promise<string> {
  try { const b = await getBlob(key); return b ? await b.text() : ""; } catch { return ""; }
}
export const fileKey = (msgId: string, i: number) => `file:${msgId}:${i}`;

/** 聊天里的文件小卡片 */
export function FileChip({ name, sub, onOpen, mine }: { name: string; sub: string; onOpen: () => void; mine?: boolean }) {
  const ext = extOf(name);
  return (
    <button type="button" onClick={onOpen} className={`ec-file press g flex w-[230px] max-w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left ${mine ? "ml-auto" : ""}`} data-cssg>
      <span className="grid h-10 w-9 shrink-0 place-items-center rounded-md text-[10px] font-semibold text-white" style={{ background: extColor(ext) }}>{ext}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-ink">{name}</span>
        <span className="block truncate text-[12px] text-mute">{sub}</span>
      </span>
    </button>
  );
}

export default function FilePreview({ file, onClose, toast }: { file: PreviewFile; onClose: () => void; toast: (m: string) => void }) {
  const [text, setText] = useState(file.text || "");
  const [loading, setLoading] = useState(!file.text && !!file.key);

  useEffect(() => {
    if (file.text || !file.key) return;
    let alive = true;
    loadFileText(file.key).then((t) => { if (alive) { setText(t); setLoading(false); } });
    return () => { alive = false; };
  }, [file]);

  function download() {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = /\.(txt|md|json)$/i.test(file.name) ? file.name : `${file.name}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function share() {
    try {
      const f = new File([text], /\.(txt|md|json)$/i.test(file.name) ? file.name : `${file.name}.txt`, { type: "text/plain" });
      if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: file.name });
      else { await navigator.clipboard.writeText(text); toast("复制好了"); }
    } catch {}
  }

  const ext = extOf(file.name);
  return (
    <>
      <div className="gmask" onClick={onClose} />
      <div className="gsheet on ec-fpv" role="dialog" aria-label={`预览 ${file.name}`}>
        <div className="flex items-start gap-3 px-5 pt-1">
          <span className="mt-0.5 grid h-11 w-10 shrink-0 place-items-center rounded-lg text-[11px] font-semibold text-white" style={{ background: extColor(ext) }}>{ext}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-semibold">{file.name}</p>
            <p className="text-[12px] text-mute">{file.from === "me" ? "你发的" : `${file.who || "TA"} 发来的`}{text ? ` · ${[...text].length} 字` : ""}</p>
          </div>
          <button type="button" className="gbtn sm" onClick={share} disabled={!text}>{file.from === "me" ? "分享" : "存到手机"}</button>
        </div>
        <div className="ec-fpv-page mx-4 mb-4 mt-3">
          {loading ? <p className="py-10 text-center text-mute">正在打开…</p>
            : text ? <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-[23px]">{text}</pre>
            : <p className="py-10 text-center text-[14px] text-mute">这个文件的正文没留在这台手机上（以前的版本发的附件不存原文）</p>}
        </div>
        {!!text && <button type="button" className="gbtn mx-4 mb-4" onClick={download}>下载</button>}
      </div>
    </>
  );
}
