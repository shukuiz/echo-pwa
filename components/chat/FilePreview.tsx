"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { api } from "@/lib/api";
import { GIcon } from "@/components/glass/Wall";
import { collectDownload, fileCardKind, fileExtension as extOf, fileSize, fileNameParts } from "@/lib/file-card";
import { playBlob, seekVoice, stopPlaying, voicePlaybackState } from "@/lib/wav";
import { markdownToDocx } from "@/lib/docx";
import { getBlob, putBlob } from "@/lib/idb";
import { charNameOf, useStore } from "@/lib/store";
import { MiniMarkdown } from "@/lib/mini-md";

type PreviewFile = { name: string; text?: string; from: "me" | "ta"; blob?: Blob; chars?: number };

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

/** 发附件时把抽出来的文字存一份在本机，刷新后还能点开看 */
export async function keepFileText(key: string, text: string) {
  if (!text) return;
  try {
    await putBlob(key, new Blob([text], { type: "text/plain;charset=utf-8" }));
  } catch {}
}

async function loadFileText(key: string): Promise<string> {
  try {
    const blob = await getBlob(key);
    return blob ? await blob.text() : "";
  } catch {
    return "";
  }
}

export const fileKey = (msgId: string, i: number) => `file:${msgId}:${i}`;

export const fileBlobKey = (key: string) => key + ":original";

async function originalFile(key?: string) {
  return key ? getBlob(fileBlobKey(key)) : null;
}

function FileGlyph({ name }: { name: string }) {
  const { ext, preview } = fileCardKind(name);
  return <svg aria-hidden className="file-card-icon" viewBox="0 0 40 48" fill="none">
    <path d="M5 1h20l12 12v30a4 4 0 0 1-4 4H5a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4" fill="var(--fc-tint)" />
    <path d="M25 1v8a4 4 0 0 0 4 4h8" fill="currentColor" opacity=".19" />
    {ext === "zip" ? <path d="M17 8h4v3h-4zm0 6h4v3h-4zm0 6h4v3h-4zm-1 7h6v5h-6z" fill="currentColor" />
      : preview === "audio" ? <path d="M12 22v9m5-13v17m5-14v11m5-14v17" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      : <path d="M10 19h17m-17 5h15m-15 5h12" stroke="currentColor" opacity=".78" strokeWidth="1.8" strokeLinecap="round" />}
    <text x="19" y="41" textAnchor="middle" fontSize="8.5" fill="currentColor" fontWeight="700">{ext.slice(0, 5).toUpperCase() || "FILE"}</text>
  </svg>;
}

const wave = [7,11,18,13,21,14,26,18,24,11,24,15,23,8,16,20,26,13,9,17,14,23,11,8,18,13,26,12,7];

function FileAudio({ blob, onError }: { blob: Blob; onError: (error: string) => void }) {
  const owner = useRef({});
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState({ currentTime: 0, duration: 0 });
  const position = useRef(0);
  const [peaks, setPeaks] = useState(wave);
  const lifecycle = useRef({ request: 0 });
  useEffect(() => {
    const key = owner.current;
    const state = lifecycle.current;
    return () => { state.request++; stopPlaying(key); };
  }, []);
  useEffect(() => {
    if (typeof OfflineAudioContext === "undefined" || blob.size > 8 * 1024 * 1024) return;
    let active = true;
    let context: OfflineAudioContext;
    try { context = new OfflineAudioContext(1, 1, 44100); } catch { return; }
    void blob.arrayBuffer().then(bytes => context.decodeAudioData(bytes)).then(buffer => {
      if (!active) return;
      const samples = buffer.getChannelData(0);
      if (!samples.length) return;
      const step = Math.max(1, Math.floor(samples.length / wave.length));
      const values = wave.map((_, i) => {
        let peak = 0;
        for (let j = i * step; j < Math.min(samples.length, (i + 1) * step); j += Math.max(1, Math.floor(step / 256))) {
          peak = Math.max(peak, Math.abs(samples[j]));
        }
        return peak;
      });
      const highest = Math.max(.001, ...values);
      setPeaks(values.map(value => 4 + 22 * value / highest));
      setClock(previous => ({ ...previous, duration: buffer.duration }));
    }).catch(() => {});
    return () => { active = false; };
  }, [blob]);
  useEffect(() => {
    if (!playing) return;
    const interval = setInterval(() => {
      const next = voicePlaybackState(owner.current);
      if (next.duration) setClock(next);
    }, 100);
    return () => clearInterval(interval);
  }, [playing]);
  function toggle() {
    const ticket = ++lifecycle.current.request;
    if (playing) {
      position.current = voicePlaybackState(owner.current).currentTime;
      stopPlaying(owner.current);
      setPlaying(false);
      return;
    }
    setPlaying(true);
    void playBlob(blob, owner.current, position.current).catch(error => {
      if (ticket === lifecycle.current.request) onError(error.message);
    }).finally(() => {
      if (ticket !== lifecycle.current.request) return;
      position.current = 0;
      setClock(prev => ({ ...prev, currentTime: 0 }));
      setPlaying(false);
    });
  }
  const time = Math.floor(clock.duration || 0);
  return <div className="file-card-audio">
    <button type="button" onClick={toggle} aria-label={playing ? "暂停附件" : "播放附件"}><GIcon n={playing ? "music-pause" : "music-play"} s={17} /></button>
    <label className="file-card-wave">
      {peaks.map((height, i) => <i key={i} style={{ height, opacity: i / peaks.length <= clock.currentTime / (clock.duration || 1) ? 1 : .45 }} />)}
      <input type="range" aria-label="附件播放进度" min={0} max={clock.duration || 1} step="any" value={clock.currentTime} disabled={!clock.duration}
        onChange={event => {
          const seconds = event.currentTarget.valueAsNumber;
          seekVoice(seconds, owner.current);
          position.current = seconds;
          setClock({ ...clock, currentTime: seconds });
        }} />
    </label>
    <span>{Math.floor(time / 60)}:{String(time % 60).padStart(2, "0")}</span>
  </div>;
}

export function FileChip({ name, mine, bytes, chars, cacheKey, text, fileId, excerpt, toast }: {
  name: string; mine?: boolean; bytes?: number; chars?: number; cacheKey?: string; text?: string;
  fileId?: string; excerpt?: string; toast?: (message: string) => void;
}) {
  const { ext, preview, label } = fileCardKind(name);
  const [expanded, setExpanded] = useState(false);
  const [previewing, setPreviewing] = useState<PreviewFile>();
  const [audioBlob, setAudioBlob] = useState<Blob | null>();
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{ read: number; total: number }>();
  const job = useRef<AbortController>();
  const waitingPreview = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; job.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!expanded || preview !== "audio") return;
    let active = true;
    void originalFile(cacheKey).then(blob => { if (active) setAudioBlob(blob); });
    return () => { active = false; };
  }, [cacheKey, expanded, preview]);

  const loadText = async () => text || (fileId ? await api.getFile(fileId).then(file => file.content).catch(() => "") : "") ||
    (cacheKey ? await loadFileText(cacheKey) : "") || excerpt || "";
  async function openPreview() {
    if (waitingPreview.current) return;
    waitingPreview.current = true;
    setError("");
    try {
      let blob = preview === "pdf" || preview === "image" ? await originalFile(cacheKey) : null;
      if (preview === "pdf" && blob) {
        if (!(await blob.slice(0, 1024).text()).includes("%PDF-")) throw new Error("这个文件无法作为 PDF 打开");
        blob = blob.slice(0, blob.size, "application/pdf");
      }
      const content = blob ? undefined : await loadText();
      if (!blob && !content) throw new Error("这台设备上没有可预览的文件");
      if (mounted.current) setPreviewing({ name, blob: blob ?? undefined, text: content, from: mine ? "me" : "ta", chars });
    } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally { waitingPreview.current = false; }
  }

  async function download() {
    if (job.current) { job.current.abort(); return; }
    const controller = new AbortController();
    job.current = controller;
    setError("");
    setProgress({ read: 0, total: bytes ?? 0 });
    try {
      const source = await originalFile(cacheKey);
      const content = source ? "" : await loadText();
      controller.signal.throwIfAborted();
      if (!source && (!content || !(preview === "text" || preview === "pdf" || fileId))) throw new Error("这台设备上没有可下载的原文件");
      const file = source ? new File([source], name, { type: source.type }) : buildFile(name, content);
      let lastPaint = 0;
      const blob = await collectDownload(file.stream(), controller.signal, read => {
        const now = performance.now();
        if (now - lastPaint >= 40) {
          lastPaint = now;
          setProgress({ read, total: file.size });
        }
      }, file.type);
      controller.signal.throwIfAborted();
      downloadFile(new File([blob], file.name, { type: blob.type }));
      setCompleted(true);
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) setError((e as Error).message || "下载失败，请重试");
    } finally {
      job.current = undefined;
      if (mounted.current) setProgress(undefined);
    }
  }

  const { head, tail } = fileNameParts(name);
  const size = bytes ?? (text ? new TextEncoder().encode(text).length : undefined);
  const percent = progress?.total ? Math.min(100, Math.floor(progress.read * 100 / progress.total)) : 0;
  return <div className={`ec-file file-card ${mine ? "mine" : ""}`}>
    <button type="button" className="file-card-head" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <FileGlyph name={name} />
      <span className="file-card-info">
        <span className="file-card-name" title={name} aria-label={name}><span>{head}</span><span>{tail}</span></span>
        <small>{size === undefined ? (chars === undefined ? "" : `${chars} 字 · `) : fileSize(size) + " · "}{label}
          {completed && !expanded && <GIcon n="check" s={13} />}</small>
      </span>
    </button>
    {expanded && <div className="file-card-detail">
      {preview === "audio" && (audioBlob ? <FileAudio blob={audioBlob} onError={setError} /> :
        <small role="status">{audioBlob === null ? "这台设备上没有原音频" : "正在读取音频…"}</small>)}
      {progress && ext === "zip" && <div className="file-card-download-progress">
        <progress max={progress.total || 1} value={progress.total ? progress.read : undefined} aria-label="下载进度" />
        <small><span>{fileSize(progress.read)}{progress.total ? " / " + fileSize(progress.total) : ""}</span><span>{percent}%</span></small>
      </div>}
      <div className="file-card-actions">
        {preview !== "audio" && <button type="button" disabled={!preview && !(fileId && !ext)} onClick={() => void openPreview()}>
          <GIcon n="eye" s={16} />预览</button>}
        <button type="button" className={completed ? "done" : "primary"} disabled={completed} onClick={() => void download()}>
          <GIcon n={completed ? "check" : progress ? "close" : "download"} s={16} />{completed ? "已下载" : progress ? "取消下载" : "下载"}</button>
      </div>
      {error && <small role="alert">{error}</small>}
    </div>}
    {previewing && createPortal(<FilePreview file={previewing} onClose={() => setPreviewing(undefined)} toast={toast || setError} />, document.body)}
  </div>;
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

function FilePreview({ file, onClose, toast }: { file: PreviewFile; onClose: () => void; toast: (m: string) => void }) {
  const { settings } = useStore();
  const text = file.text || "";
  const ext = extOf(file.name);
  const [blobUrl, setBlobUrl] = useState("");
  useEffect(() => {
    if (!file.blob) return;
    const url = URL.createObjectURL(file.blob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file.blob]);
  const chars = text ? Array.from(text).length : file.chars;
  const source = file.from === "me" ? "你发的" : `${charNameOf(settings)} 发来的`;

  async function exportFile(preferShare: boolean) {
    try {
      const output = file.blob ? new File([file.blob], file.name, { type: file.blob.type }) : buildFile(file.name, text);
      const data = { files: [output], title: output.name };
      if (ext === "pdf" && !file.blob) toast("PDF 先存成 md 啦");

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
          <span className="file-preview-icon"><FileGlyph name={file.name} /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-semibold text-ink" title={file.name}>{file.name}</p>
            <p className="truncate whitespace-nowrap text-[12px] text-mute">
              {source}{chars === undefined ? "" : ` · ${chars} 字`}
            </p>
          </div>
          <button type="button" className="gbtn sm w-auto shrink-0 whitespace-nowrap" style={{ width: "auto" }} onClick={() => void exportFile(true)} disabled={!text && !file.blob}>
            {file.from === "me" ? "分享" : "存到手机"}
          </button>
        </div>
        <div className="ec-fpv-page mx-4 mb-4 mt-3 min-w-0">
          {blobUrl ? (ext === "pdf" ? <><iframe title={file.name} src={blobUrl} className="file-preview-pdf" /><a href={blobUrl} target="_blank" rel="noopener noreferrer">单独打开 PDF</a></> : <Image unoptimized width={640} height={480} className="file-preview-image" src={blobUrl} alt={file.name} />) : text ? (isMarkdown(ext) || isWord(ext)
              ? <MiniMarkdown text={text} />
              : <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-[23px]">{text}</pre>)
            : <p className="py-10 text-center text-[14px] text-mute">这个文件的正文没留在这台手机上（以前的版本发的附件不存原文）</p>}
        </div>
        {(!!text || file.blob) && <button type="button" className="gbtn mx-4 mb-4" onClick={() => void exportFile(isIOS())}>下载</button>}
      </div>
    </>
  );
}
