"use client";
import { Suspense, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { IconBack, IconChevron, IconCode, IconFolder, IconPlus } from "@/components/Icons";
import { NativeSheet } from "@/components/NativePage";
import { RoomColorEditor } from "@/components/music/room-style/RoomColorEditor";
import { RoomPreview } from "@/components/music/room-style/RoomPreview";
import { RoomThemeDirectory } from "@/components/music/room-style/RoomThemeDirectory";
import { saveRoomShelf, useRoomShelf } from "@/components/music/room-style/RoomSurface";
import { useCloudPlayer } from "@/lib/cloud-player";
import { activePreset, addPreset, builtins, cssLimit, deletePreset, isBuiltin, renamePreset, replacePreset, type RoomPreset, type RoomShelf, type RoomTheme } from "@/lib/room-style";
import { sendThemeFile, themeJson } from "@/lib/room-style-archive";
import { scopedCss } from "@/lib/scoped-css";
import { useStore } from "@/lib/store";
import "../music.css";
import "./style.css";

const home = "/music/room-style";
const views = { color: "自由选色", css: "替换 CSS", export: "导出 CSS 全目录" };
type View = keyof typeof views;
const href = (v: View) => home + "?view=" + v;
type Dialog = { kind: "new"; note?: string } | { kind: "menu" | "rename" | "delete"; preset: RoomPreset };
const dots = <svg width="22" height="20" viewBox="0 0 24 20" aria-hidden>{[4, 12, 20].map(x => <circle key={x} cx={x} cy="10" r="1.5" fill="currentColor"/>)}</svg>;

function StyleRow({ target, icon, sub }: { target: View; icon: ReactNode; sub: string }) {
  return <Link className="rs-row" href={href(target)}>{icon}<span><b>{views[target]}</b><small>{sub}</small></span><IconChevron size={14}/></Link>;
}
function Editor({ shelf }: { shelf: RoomShelf }) {
  const params = useSearchParams(), router = useRouter();
  const value = params.get("view");
  const view = value && Object.hasOwn(views, value) ? value as View : null;
  const { toast } = useStore();
  const { color: accent } = useCloudPlayer();
  const preset = activePreset(shelf);
  const [draft, setDraft] = useState<RoomTheme | null>(null);
  const theme = draft ? { ...draft, name: preset.name } : preset;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [name, setName] = useState("");
  const cssFile = useRef<HTMLInputElement>(null);
  function save(next: RoomShelf, message?: string) {
    try { saveRoomShelf(next); setDraft(null); setDialog(null); if (message) toast(message); return true; }
    catch (e) { toast((e as Error).message); return false; }
  }
  function saveAs(note?: string) { setName(preset.name + " 副本"); setDialog({ kind: "new", note }); }
  function apply() {
    if (isBuiltin(preset.id)) { saveAs("内置预设保留原样。给这份样式取个名字就能使用。"); return; }
    save(replacePreset(shelf, preset.id, theme), "已应用到一起听房间");
  }
  function submitName() {
    try {
      if (dialog?.kind === "new") save(addPreset(shelf, { ...theme, name }), "新预设已启用");
      if (dialog?.kind === "rename") save(renamePreset(shelf, dialog.preset.id, name), "预设已重命名");
    } catch (e) { toast((e as Error).message); }
  }
  async function readCss(file: File) {
    try {
      if (file.size > cssLimit * 4) throw new Error("CSS 文件过长");
      const css = await file.text();
      if (css.length > cssLimit) throw new Error("CSS 文件过长");
      setDraft({ ...theme, css });
    } catch (e) { toast((e as Error).message); }
  }
  function importPreset(imported: RoomTheme) {
    if (save(addPreset(shelf, imported), "预设已导入并启用")) router.push(home);
  }
  const title = view ? views[view] : "聊天室样式";
  return <div className="cm-app rs-app" style={{ "--music-ac": accent } as CSSProperties}><div className="rs-page">
    <header className="rs-header"><Link href={view ? home : "/music?view=together"} aria-label={view ? "返回聊天室样式" : "返回一起听"}><IconBack size={20}/></Link>
      <h1>{title}</h1><button aria-label="预设操作" onClick={() => setDialog({ kind: "menu", preset })}>{dots}</button></header>
    <main className="rs-main">
      {!view && <>
        <section><h2>我的预设</h2><div className="rs-group">
          {[...builtins, ...shelf.presets].map(p => <div className="rs-preset" key={p.id}>
            <button className="rs-preset-select" aria-pressed={shelf.active === p.id} onClick={() => save({ ...shelf, active: p.id })}>
              <span className="rs-dots" aria-hidden>{[p.colors.background, p.colors.mine, p.colors.accent === "music" ? accent : p.colors.accent].map((color, i) =>
                <i key={i} style={{ background: color }} />)}</span>
              <b>{p.name}</b>{shelf.active === p.id && <small>使用中</small>}</button>
            <button className="rs-more" aria-label={p.name + "的菜单"} onClick={() => setDialog({ kind: "menu", preset: p })}>{dots}</button>
          </div>)}
        </div>
        <div className="rs-pair"><button className="rs-primary" onClick={() => saveAs()}><IconPlus size={15}/>保存为新预设</button>
          <button className="rs-secondary" onClick={apply}>覆盖当前预设</button></div></section>
        <section><h2>自定义</h2><div className="rs-group">
          <StyleRow target="color" icon={<span className="rs-dots rs-mini-dots"><i/><i/><i/></span>} sub="背景、气泡、文字和播放器"/>
          <StyleRow target="css" icon={<IconCode size={19}/>} sub="粘贴或导入，实时预览"/>
          <StyleRow target="export" icon={<IconFolder size={19}/>} sub="配置、样式和素材"/>
        </div></section>
        <RoomPreview theme={theme}/>
      </>}
      {view === "color" && <><RoomPreview theme={theme}/><RoomColorEditor theme={theme} accent={accent} onChange={setDraft} onApply={apply}/></>}
      {view === "css" && <><RoomPreview theme={theme}/><section className="rs-css">
        <h2>自定义 CSS</h2><label className="rs-muted" htmlFor="room-custom-css">用 .room-mine、.room-echo 和 .room-player 调整气泡和播放条。</label>
        <textarea id="room-custom-css" spellCheck={false} autoCapitalize="off" maxLength={cssLimit} placeholder={".room-mine {\n  border-radius: 18px;\n}"}
          value={theme.css} onChange={e => setDraft({ ...theme, css: e.target.value })}/>
        {theme.css.trim() && !scopedCss(theme.css, "room") && <p className="rs-muted" role="status">未找到可应用的房间样式</p>}
        <div className="rs-pair"><button className="rs-secondary" onClick={() => cssFile.current?.click()}>导入 .css 文件</button>
          <button className="rs-secondary" onClick={() => setDraft({ ...theme, css: "" })}>恢复默认</button></div>
        <input type="file" hidden ref={cssFile} accept=".css,text/css" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readCss(f); }}/>
        <button className="rs-primary" onClick={apply}>应用 CSS</button></section></>}
      {view === "export" && <RoomThemeDirectory theme={theme} onImport={importPreset} notify={toast}/>}
    </main>
    {dialog && <NativeSheet title={dialog.kind === "menu" ? dialog.preset.name : dialog.kind === "delete" ? "删除预设" : dialog.kind === "rename" ? "重命名" : "保存为新预设"} onClose={() => setDialog(null)}>
      <div className="rs-sheet">{dialog.kind === "menu" ? <>
        {!isBuiltin(dialog.preset.id) && <button onClick={() => { setName(dialog.preset.name); setDialog({ kind: "rename", preset: dialog.preset }); }}>重命名</button>}
        <button onClick={() => {
          void sendThemeFile(new File([themeJson(dialog.preset)], "theme.json", { type: "application/json" })).catch(e => toast(e.message));
          setDialog(null);
        }}>导出 theme.json</button>
        {!isBuiltin(dialog.preset.id) && <button onClick={() => setDialog({ kind: "delete", preset: dialog.preset })}>删除预设</button>}
        <Link href={href("export")} onClick={() => setDialog(null)}>备份与导入</Link>
      </> : dialog.kind === "delete" ? <><p>从这台手机删除「{dialog.preset.name}」？</p>
        <button onClick={() => save(deletePreset(shelf, dialog.preset.id), "已删除预设")}>确认删除</button></>
        : <form onSubmit={e => { e.preventDefault(); submitName(); }}>
          {dialog.kind === "new" && dialog.note && <p>{dialog.note}</p>}
          <label>预设名称<input maxLength={64} autoFocus value={name} onChange={e => setName(e.target.value)} /></label>
          <button className="rs-primary" disabled={!name.trim()}>保存</button>
        </form>}</div>
    </NativeSheet>}
  </div></div>;
}

function StyleEditor() {
  const shelf = useRoomShelf();
  return <Editor key={shelf.active} shelf={shelf}/>;
}
export default function Page() { return <Suspense><StyleEditor/></Suspense>; }
