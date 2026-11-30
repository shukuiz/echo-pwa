"use client";

import { useEffect, useState } from "react";
import { markdownToDocx } from "@/lib/docx";
import { getBlob, putBlob } from "@/lib/idb";
import { MiniMarkdown } from "@/lib/mini-md";

export type PreviewFile = { name: string; text?: string; from: "me" | "ta"; who?: string; key?: string; chars?: number };

const extOf = (name: string) => /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
const isMarkdown = (ext: string) => ext === "md" || ext === "markdown";
const isWord = (ext: string) => ext === "docx" || ext === "doc";

const TEXT_MIME: Readonly<Partial<Record<string, string>>> = {
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  xml: "application/xml",
  yml: "application/yaml",
  yaml: "application/yaml",
  log: "text/plain",
  srt: "application/x-subrip",
  vtt: "text/vtt",
};

export function buildFile(name: string, text: string): File {
  const ext = extOf(name);
  if (isWord(ext)) {
    const blob = markdownToDocx(text);
    return new File([blob], ext === "doc" ? name.replace(/\.doc$/i, ".docx") : name, { type: blob.type });
  }
  if (ext === "pdf") {
    return new File([text], name.replace(/\.pdf$/i, ".md"), { type: "text/markdown" });
  }
  if (isMarkdown(ext)) return new File([text], name, { type: "text/markdown" });

  const mime = Object.prototype.hasOwnProperty.call(TEXT_MIME, ext) ? TEXT_MIME[ext] : undefined;
  return new File([text], mime ? name : `${name}.txt`, { type: mime ?? "text/plain" });
}

function fileBadge(ext: string): { label: string; color: string } {
  if (isMarkdown(ext)) return { label: "MD", color: "#d99aa8" };
  if (isWord(ext)) return { label: "DOC", color: "#8a9bb8" };
  if (ext === "pdf") return { label: "PDF", color: "#c98a8a" };
  if (ext === "json") return { label: "JSON", color: "#a59ab8" };
  return { label: ext.slice(0, 4).toUpperCase() || "TXT", color: "#9aa1ad" };
}

/** 发附件时把抽出来的文字存一份在本机，刷新后还能点开看 */
export async function keepFileText(key: string, text: string) {
  if (!text) return;
  try {
    await putBlob(key, new Blob([text], { type: "text/plain;charset=utf-8" }));
  } catch {}
}

export async function loadFileText(key: string): Promise<string> {
  try {
    const blob = await getBlob(key);
    return blob ? await blob.text() : "";
  } catch {
    return "";
  }
}

export const fileKey = (msgId: string, i: number) => `file:${msgId}:${i}`;

/** 聊天里的文件小卡片 */
export function FileChip({ name, sub, onOpen, mine }: { name: string; sub: string; onOpen: () => void; mine?: boolean }) {
  const { label, color } = fileBadge(extOf(name));
  return (
    <button type="button" onClick={onOpen} className={`ec-file press g flex w-[230px] max-w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left ${mine ? "ml-auto" : ""}`} data-cssg>
      <span className="grid h-10 w-9 shrink-0 place-items-center rounded-md text-[10px] font-semibold text-white" style={{ background: color }}>{label}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-ink">{name}</span>
        <span className="block truncate text-[12px] text-mute">{sub}</span>
      </span>
    </button>
  );
}

function isIOS(): boolean {
  return /iPad|iPhone|iPod/i.test(navigator.userAgent)
    || (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);
}

function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export default function FilePreview({ file, onClose, toast }: { file: PreviewFile; onClose: () => void; toast: (m: string) => void }) {
  const [loaded, setLoaded] = useState<{ key: string; text: string } | null>(null);
  const lookupKey = file.text ? undefined : file.key;
  const localText = lookupKey && loaded?.key === lookupKey ? loaded.text : undefined;
  const loading = Boolean(lookupKey) && localText === undefined;
  const text = file.text || localText || "";
  const ext = extOf(file.name);
  const { label, color } = fileBadge(ext);
  const chars = text ? Array.from(text).length : file.chars;
  const source = file.from === "me" ? "你发的" : `${file.who || "TA"} 发来的`;

  useEffect(() => {
    if (!lookupKey) return;
    let alive = true;
    void loadFileText(lookupKey).then((value) => {
      if (alive) setLoaded({ key: lookupKey, text: value });
    });
    return () => { alive = false; };
  }, [lookupKey]);

  async function exportFile(preferShare: boolean) {
    try {
      const output = buildFile(file.name, text);
      const data = { files: [output], title: output.name };
      if (ext === "pdf") toast("PDF 先存成 md 啦");

      if (preferShare && typeof navigator.share === "function" && navigator.canShare?.(data)) {
        try {
          await navigator.share(data);
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") return;
        }
      }
      downloadFile(output);
    } catch {
      toast("文件没能保存，请再试一次");
    }
  }

  return (
    <>
      <div className="gmask" onClick={onClose} />
      <div className="gsheet on ec-fpv" role="dialog" aria-label={`预览 ${file.name}`}>
        <div className="flex min-w-0 items-center gap-3 px-5 pt-1">
          <span className="grid h-11 w-10 shrink-0 place-items-center rounded-lg text-[11px] font-semibold text-white" style={{ background: color }}>{label}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-semibold text-ink" title={file.name}>{file.name}</p>
            <p className="truncate whitespace-nowrap text-[12px] text-mute">
              {source}{chars === undefined ? "" : ` · ${chars} 字`}
            </p>
          </div>
          <button type="button" className="gbtn sm w-auto shrink-0 whitespace-nowrap" style={{ width: "auto" }} onClick={() => void exportFile(true)} disabled={!text}>
            {file.from === "me" ? "分享" : "存到手机"}
          </button>
        </div>
        <div className="ec-fpv-page mx-4 mb-4 mt-3 min-w-0">
          {loading ? <p className="py-10 text-center text-mute">正在打开…</p>
            : text ? (isMarkdown(ext) || isWord(ext)
              ? <MiniMarkdown text={text} />
              : <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-[23px]">{text}</pre>)
            : <p className="py-10 text-center text-[14px] text-mute">这个文件的正文没留在这台手机上（以前的版本发的附件不存原文）</p>}
        </div>
        {!!text && <button type="button" className="gbtn mx-4 mb-4" onClick={() => void exportFile(isIOS())}>下载</button>}
      </div>
    </>
  );
}
