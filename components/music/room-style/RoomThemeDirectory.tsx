import { useRef, useState } from "react";
import { IconDownload, IconFolder } from "@/components/Icons";
import { importTheme, sendThemeFile, themeFiles, themeZip } from "@/lib/room-style-archive";
import type { RoomTheme } from "@/lib/room-style";

export function RoomThemeDirectory({ theme, onImport, notify }: { theme: RoomTheme; onImport: (theme: RoomTheme) => void; notify: (s: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [folded, setFolded] = useState<string[]>([]);
  return <section className="rs-directory">
    <h2>主题目录</h2><p className="rs-muted">{theme.name} · 配色、CSS 和素材</p>
    <div className="rs-group rs-tree" aria-label="主题文件列表">{themeFiles(theme).map(({ name }) => {
      const parts = name.replace(/\/$/, "").split("/");
      const dir = name.endsWith("/");
      if (folded.some(f => name !== f && name.startsWith(f))) return null;
      const depth = parts.length - 1;
      const label = parts.at(-1) + (dir ? "/" : "");
      const empty = /\/(images|fonts)\/$/.test(name);
      return <div key={name} style={{ paddingLeft: 12 + depth * 20 }}>
        {dir && !empty ? <button aria-expanded={!folded.includes(name)} onClick={() => setFolded(list => list.includes(name) ? list.filter(f => f !== name) : [...list, name])}>
          <span className="rs-caret">{folded.includes(name) ? "›" : "⌄"}</span><IconFolder size={17}/>{label}</button>
          : <span className="rs-leaf">{dir ? <IconFolder size={17}/> : <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden><path d="M3 1h6l4 4v12H3z M9 1v5h4" fill="none" stroke="currentColor" strokeWidth="1.35"/></svg>}{label}</span>}
      </div>;
    })}</div>
    <button className="rs-primary" onClick={() => void sendThemeFile(themeZip(theme)).catch(e => notify(e.message))}><IconDownload size={18}/>导出 ZIP</button>
    <button className="rs-secondary" onClick={() => file.current?.click()}>导入 ZIP / theme.json</button>
    <input ref={file} type="file" hidden accept=".zip,.json" onChange={async e => {
      const selected = e.target.files?.[0]; e.target.value = "";
      if (!selected) return;
      try { onImport(await importTheme(selected)); } catch (err) { notify((err as Error).message); }
    }} />
  </section>;
}
