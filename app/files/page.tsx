"use client";

import { fileKindLabel, type FileItem, type FileKind } from "@/lib/model";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { NativeChevron, NativeEmpty, NativeIcon, NativePage, NativeSegments, NativeSheet } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import { GIcon } from "@/components/glass/Wall";
import { peekRead } from "@/lib/read-cache";
import { api } from "@/lib/api";
import { useStore, CharName } from "@/lib/store";

type Tab = "all" | "text" | "miniapp";
type FileRow = Omit<FileItem, "content"> & { content?: string };
const tabs: { value: Tab; label: string }[] = [
  { value: "all", label: "全部" }, { value: "text", label: "预设 / 世界书" }, { value: "miniapp", label: "小应用" },
];
const inTab = (kind: FileKind, tab: Tab) => tab === "all" || (tab === "miniapp" ? kind === "miniapp" : kind === "preset" || kind === "worldbook");
const icons: Record<FileKind, string> = { miniapp: "code", preset: "doc", worldbook: "book", script: "code" };

export default function FilesPage() {
  return <Suspense><Files /></Suspense>;
}

function Files() {
  const { files, set, toast } = useStore();
  const undo = useUndo();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>("all");
  const [remote, setRemote] = useState<FileRow[]>(() => peekRead<{ files: FileRow[] }>("/api/files")?.files ?? []);
  const [open, setOpen] = useState<FileRow | null>(null);
  const [content, setContent] = useState<string>();
  const [error, setError] = useState("");
  const openedLink = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.listFiles().then(({ files }) => { if (alive) setRemote(files || []); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const all = useMemo(() => {
    const byId = new Map<string, FileRow>(remote.map((file) => [file.id, file]));
    files.forEach((file) => byId.set(file.id, file));
    return [...byId.values()].sort((a, b) => b.at - a.at);
  }, [files, remote]);
  const list = all.filter((file) => inTab(file.kind, tab));

  useEffect(() => {
    const id = params.get("open");
    if (!id || id === openedLink.current) return;
    const file = all.find((entry) => entry.id === id);
    if (file) { openedLink.current = id; setOpen(file); }
  }, [params, all]);

  useEffect(() => {
    setContent(open?.content);
    setError("");
    if (!open || open.content !== undefined) return;
    let alive = true;
    api.getFile(open.id).then((file) => { if (alive) setContent(file.content); })
      .catch((e) => { if (alive) setError((e as Error).message || "文件读取失败"); });
    return () => { alive = false; };
  }, [open]);

  function remove(file: FileRow) {
    const local = files.find((item) => item.id === file.id);
    const cloud = remote.find((item) => item.id === file.id);
    if (local) set("files", (items) => items.filter((item) => item.id !== file.id));
    if (cloud) setRemote((items) => items.filter((item) => item.id !== file.id));
    setOpen(null);
    undo.enqueue({
      label: "已删除文件",
      commit: async () => { if (cloud) await api.deleteFile(file.id); },
      restore: () => {
        if (local) set("files", (items) => items.some((item) => item.id === file.id) ? items : [...items, local]);
        if (cloud) setRemote((items) => items.some((item) => item.id === file.id) ? items : [...items, cloud]);
      },
      onError: (e) => toast((e as Error).message || "文件删除失败"),
    });
  }

  return <NativePage title="文件柜" sub={<><CharName /> 写好的预设、世界书和小应用</>} footer={undo.notice}>
    <NativeSegments label="文件类型" value={tab} options={tabs} onChange={setTab} />
    <h2 className="ios-group-title">{list.length} 个文件</h2>
    {!list.length ? <NativeEmpty icon="folder" title={all.length ? "这个分类还没有文件" : "还没有文件"} /> :
      <div className="ios-group">
        {list.map((file) => <div key={file.id} className="ios-file-row">
          <button onClick={() => setOpen(file)}>
            <NativeIcon name={icons[file.kind]} file />
            <span className="ios-row-text">{file.name}<small>{fileKindLabel[file.kind]} · {new Date(file.at).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} · {file.via}</small></span>
            <NativeChevron />
          </button>
        </div>)}
      </div>}
    {open && <NativeSheet title={open.name} onClose={() => setOpen(null)}>
      <p className="ios-caption mb-2">{fileKindLabel[open.kind]} · 由 {open.via} 生成</p>
      {error ? <p role="alert">{error}</p> : <pre className="ios-file-content">{content ?? "正在读取…"}</pre>}
      <div className="ios-actions">
        <button disabled={content === undefined} className="ios-text-button" onClick={async () => {
          try { await navigator.clipboard.writeText(content ?? ""); toast("已复制"); } catch { toast("复制失败"); }
        }}><GIcon n="copy" s={18} />复制内容</button>
        <button className="ios-text-button" onClick={() => remove(open)}><GIcon n="trash" s={18} />删除</button>
      </div>
    </NativeSheet>}
  </NativePage>;
}
