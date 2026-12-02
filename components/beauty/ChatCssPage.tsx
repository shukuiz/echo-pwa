"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { NativePage } from "@/components/NativePage";
import { useUndo } from "@/components/useUndo";
import { loadChatCss, updateChatCss } from "@/lib/chat-css";
import { StyleEditor, StyleFileImport } from "./StyleEditor";

export default function ChatCssPage() {
  const [store, setStore] = useState(loadChatCss);
  const [editor, setEditor] = useState(store.draft);
  const [notice, setNotice] = useState("");
  const undo = useUndo();
  const [deleting, setDeleting] = useState<string[]>([]);
  const visible = store.presets.filter(({ id }) => !deleting.includes(id));
  const pendingImport = useRef<FileReader | null>(null);

  function change(action: Parameters<typeof updateChatCss>[0], message: string, syncEditor = false) {
    try {
      const next = updateChatCss(action);
      setStore(next);
      if (syncEditor) {
        pendingImport.current?.abort();
        setEditor(next.draft);
      }
      setNotice(message);
    } catch {
      setNotice("没存上，请检查浏览器能否保存本机数据，或腾一点空间再试。");
    }
  }

  function savePreset() {
    const name = window.prompt("给当前已应用的样式起个名字")?.trim();
    if (!name) return;
    const overwrite = loadChatCss().presets.some((preset) => preset.name === name);
    if (overwrite && !window.confirm(`已经有「${name}」了，要覆盖它吗？`)) return;
    change({ type: "save", name, overwrite }, `已保存「${name}」`);
  }

  return (
    <NativePage title="聊天美化" back="/beauty" backLabel="美化" footer={undo.notice}>
      <section className="cs-page">
        <p>只作用于聊天页，写坏了点「停用」就回来。</p>
        <StyleEditor id="chat-css-editor" label="自定义 CSS" value={editor} onChange={setEditor}
          placeholder={".ec-page {\n  --ec-bubble-r: 16px;\n}"} />
        <div className="cs-actions">
          <button type="button" onClick={() => change({ type: "apply", css: editor }, "已应用")}>应用</button>
          <button type="button" onClick={savePreset}>保存为预设</button>
          <StyleFileImport formats={["css"]} pending={pendingImport} onImport={setEditor} onNotice={setNotice} />
          <button type="button" onClick={() => change({ type: "disable" }, "已停用", true)}>停用</button>
        </div>
        <p className="cs-notice" role="status">{notice || (editor !== store.draft ? "编辑框里的改动还未应用。" : "")}</p>
        <h2 className="cs-label">本机预设</h2>
        {visible.length ? (
          <ul className="cs-presets">
            {visible.map((preset) => (
              <li className="cs-preset" key={preset.id}>
                <button type="button" aria-pressed={store.activeId === preset.id}
                  onClick={() => change({ type: "select", id: preset.id }, `已切换到「${preset.name}」`, true)}>{preset.name}</button>
                <button type="button" aria-label={`删除「${preset.name}」`}
                  onClick={() => {
                    const id = preset.id;
                    setDeleting((ids) => [...ids, id]);
                    const release = () => setDeleting((ids) => ids.filter((key) => key !== id));
                    undo.enqueue({
                      label: "已删除聊天样式预设", restore: release,
                      commit: () => { change({ type: "delete", id }, `已删除「${preset.name}」`); release(); },
                    });
                  }}>×</button>
              </li>
            ))}
          </ul>
        ) : <p className="cs-empty">还没有预设。</p>}
        <Link className="cs-chat" href="/chat">去看聊天页 →</Link>
      </section>
    </NativePage>
  );
}
