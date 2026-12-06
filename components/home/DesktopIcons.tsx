"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { APPS, APPIDS, type AppId } from "@/lib/beauty";
import { desktopName, type AppIcon, type DesktopIcons, type FolderTile } from "@/lib/desktop";
import { squareIcon, storeIcon } from "@/lib/desktop-images";
import { delBlobs, useBlobUrl } from "@/lib/idb";
import { GIcon } from "@/components/glass/Wall";
import { ServerIcon } from "@/components/server/ServerVisuals";

export function DesktopGlyph({ name, size, weight }: { name: string; size: number; weight: number }) {
  return name === "server" ? <ServerIcon size={size} weight={weight} /> : <GIcon n={name} s={size} w={weight} />;
}

export function AppFace({ app, icon, preview, mini = false }: { app: AppId; icon?: AppIcon; preview?: string; mini?: boolean }) {
  const saved = useBlobUrl(icon?.image);
  const url = preview || (icon?.image ? saved : null);
  return (
    <span className={`${mini ? "desk-mini-icon" : "desk-icon"} ${url && icon?.followTint !== false ? "desk-image-tinted" : ""}`}>
      {url ? <><img src={url} alt="" draggable={false} /><span className="desk-image-color" /><span className="desk-image-shade" /></>
        : <DesktopGlyph name={APPS[app].i} size={mini ? 11 : 30} weight={2.6} />}
    </span>
  );
}

export function FolderFace({ apps, icons }: { apps: FolderTile["apps"]; icons: DesktopIcons }) {
  return <span className="desk-icon desk-folder-face" aria-hidden><span>
    {apps.slice(0, 9).map(({ id, app }) => <AppFace key={id} app={app} icon={icons[app]} mini />)}
  </span></span>;
}

function IconSheet({ title, tall, onClose, children }: { title: string; tall?: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <>
    <button className="desk-dim" aria-label="关闭面板" onClick={onClose} />
    <div ref={ref} tabIndex={-1} className={`desk-sheet ${tall ? "desk-sheet-tall" : ""}`} role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="desk-grab" />{children}
    </div>
  </>;
}

function SheetHeader({ title, done, onClose, onDone, disabled }: { title: string; done: string; onClose: () => void; onDone: () => void; disabled?: boolean }) {
  return <header className="desk-sheet-head">
    <button onClick={onClose} disabled={disabled}>取消</button><h2>{title}</h2><button onClick={onDone} disabled={disabled}>{done}</button>
  </header>;
}

function ImageSwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <label className="desk-sheet-row">{label}<input className="desk-switch" type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>;
}

function usePreviews(files: readonly File[]) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = files.map((file) => URL.createObjectURL(file));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  return urls;
}

export function ImportIcons({ files, order, onClose, onSave, onError }: {
  files: File[]; order: AppId[]; onClose: () => void; onSave: (icons: DesktopIcons) => void; onError: (text: string) => void;
}) {
  const [apps, setApps] = useState<(AppId | "")[]>(() => files.map((_, i) => order[i] ?? ""));
  const [followTint, setFollow] = useState(true);
  const [crop, setCrop] = useState(true);
  const [busy, setBusy] = useState(false);
  const urls = usePreviews(files);
  async function save() {
    if (busy) return;
    setBusy(true);
    const added: string[] = [];
    try {
      const icons: DesktopIcons = {};
      for (const [index, app] of apps.entries()) {
        if (!app) continue;
        const image = await storeIcon(await squareIcon(files[index], crop));
        added.push(image);
        icons[app] = { image, followTint };
      }
      onSave(icons);
    } catch {
      await delBlobs(added);
      onError("图标导入失败，请检查图片格式和可用空间");
      setBusy(false);
    }
  }
  return <IconSheet title="批量导入图标" tall onClose={busy ? () => {} : onClose}>
    <SheetHeader title="批量导入图标" done={busy ? "导入中…" : "全部应用"} onClose={onClose} onDone={save} disabled={busy} />
    <p className="desk-sheet-help">已选 {files.length} 张 · 按顺序配给应用，点应用名可以更换</p>
    <div className="desk-import">
      {files.map((file, index) => <div key={index} className="desk-import-tile">
        <div className={`desk-thumb ${crop ? "" : "fit"}`}>{urls[index] && <img src={urls[index]} alt={file.name} />}<span>{index + 1}</span></div>
        <select aria-label={`第 ${index + 1} 张图片对应的应用`} value={apps[index]} disabled={busy} onChange={(e) => {
          const target = e.target.value as AppId | "";
          setApps((old) => old.map((app, i) => i === index ? target : target && app === target ? old[index] : app));
        }}>
          <option value="">跳过</option>
          {order.map((app) => <option key={app} value={app}>{APPS[app].n}</option>)}
        </select>
      </div>)}
    </div>
    <div className="desk-sheet-group">
      <ImageSwitch label="导入后跟随染色" checked={followTint} onChange={setFollow} />
      <ImageSwitch label="裁成圆角方形" checked={crop} onChange={setCrop} />
      <div className="desk-sheet-row">没配上的应用<span>保留原来的图标</span></div>
    </div>
  </IconSheet>;
}

export function EditIcon({ app, icon, onClose, onSave, onError }: {
  app: AppId; icon?: AppIcon; onClose: () => void; onSave: (next: AppIcon) => void; onError: (text: string) => void;
}) {
  const [draft, setDraft] = useState<AppIcon>(icon || {});
  const [files, setFiles] = useState<File[]>([]);
  const urls = usePreviews(files);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const image = files[0] ? await storeIcon(await squareIcon(files[0])) : draft.image;
      onSave({ name: desktopName(draft.name) || undefined, image, followTint: draft.followTint !== false });
    } catch {
      onError("图标保存失败，请试试另一张图片");
      setBusy(false);
    }
  }
  return <IconSheet title="编辑图标" onClose={busy ? () => {} : onClose}>
    <SheetHeader title="编辑图标" done={busy ? "保存中…" : "完成"} onClose={onClose} onDone={save} disabled={busy} />
    <div className="desk-edit-preview">
      <AppFace app={app} icon={draft} preview={urls[0]} />
      <div className="desk-sheet-group">
        <label className="desk-sheet-row">名字<input aria-label="图标名称" value={draft.name || ""} maxLength={40} placeholder={APPS[app].n} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="desk-sheet-row desk-file-label">图片<span>从相册换 ›</span><input type="file" accept="image/*" onChange={(e) => { if (e.target.files?.[0]) setFiles([e.target.files[0]]); }} /></label>
      </div>
    </div>
    <div className="desk-sheet-group">
      <ImageSwitch label="跟随桌面染色" checked={draft.followTint !== false} onChange={(followTint) => setDraft({ ...draft, followTint })} />
      <button className="desk-sheet-row" onClick={() => { setFiles([]); setDraft({}); }}>恢复默认图标<span>恢复</span></button>
    </div>
  </IconSheet>;
}

export function FolderPanel({ tile, icons, onClose, onRename, onLaunch, onPress, onEject, onEdit }: {
  tile: FolderTile; icons: DesktopIcons; onClose: () => void; onRename: (name: string) => void;
  onLaunch: (app: AppId) => void; onEject: (id: string) => void; onEdit: (app: AppId) => void;
  /** 手指按下就调用：用来提前取这个 App 的首屏数据 */
  onPress?: (app: AppId) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const start = useRef<{ id: string; x: number; y: number; t: number } | null>(null);
  const [ghost, setGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  const suppress = useRef(false);
  const [moves, setMoves] = useState(false);
  const [name, setName] = useState(tile.folder.name);
  const dragging = tile.apps.find((app) => app.id === ghost?.id);

  function up(e: PointerEvent<HTMLButtonElement>, app: AppId) {
    const p = start.current;
    start.current = null;
    setGhost(null);
    if (!p) return;
    const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y) > 9;
    const rect = panel.current?.getBoundingClientRect();
    if (moved && rect && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) onEject(p.id);
    if (!moved && Date.now() - p.t > 500) onEdit(app);
    suppress.current = moved || Date.now() - p.t > 500;
  }
  return <>
    <button className="desk-dim" aria-label="关闭文件夹" onClick={onClose} />
    <div className="desk-folder" role="dialog" aria-modal="true" aria-label={tile.folder.name} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <label className="desk-folder-name">
        <span className="desk-folder-name-field">
          <span aria-hidden>{name || "文件夹"}</span>
          <input aria-label="文件夹名称" maxLength={40} value={name} onChange={(e) => setName(e.target.value)}
          onBlur={() => { const next = desktopName(name, "文件夹"); setName(next); onRename(next); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        </span>
        <GIcon n="pen" s={16} />
      </label>
      <div ref={panel} className="desk-folder-panel">
        {tile.apps.map(({ app, id }) => <div key={id} className="desk-folder-app">
          <button className="desk-app" aria-label={icons[app]?.name || APPS[app].n} onPointerDown={(e) => {
            onPress?.(app);
            suppress.current = false;
            start.current = { id, x: e.clientX, y: e.clientY, t: Date.now() };
            e.currentTarget.setPointerCapture(e.pointerId);
          }} onPointerMove={(e) => {
            const p = start.current;
            if (p?.id === id && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 9) setGhost({ id, x: e.clientX, y: e.clientY });
          }} onPointerUp={(e) => up(e, app)} onPointerCancel={() => { start.current = null; setGhost(null); }}
            onClick={() => { if (!suppress.current) onLaunch(app); suppress.current = false; }}>
            <AppFace app={app} icon={icons[app]} /><span className="desk-label">{icons[app]?.name || APPS[app].n}</span>
          </button>
          {moves && <button className="desk-eject" onClick={() => onEject(id)}>移到桌面</button>}
        </div>)}
      </div>
      <button className="desk-folder-hint" onClick={() => setMoves(!moves)} aria-expanded={moves}>点名字改名 · 拖出去就移出文件夹</button>
      {dragging && ghost && <div className="desk-folder-ghost" style={{ left: ghost.x, top: ghost.y }}><AppFace app={dragging.app} icon={icons[dragging.app]} /></div>}
    </div>
  </>;
}

export function orderedApps(items: { app: AppId }[]) {
  return [...new Set([...items.map(({ app }) => app), ...APPIDS])];
}
