"use client";

import { useEffect, useRef, type ChangeEvent, type MutableRefObject } from "react";
import "./chat-css.css";

export type StyleFormat = "css" | "html";
const MAX_IMPORT_BYTES = 200 * 1024;
const FILE_TYPES = { css: ".css,text/css", html: ".html,text/html" };

export function StyleEditor({ id, label, value, placeholder, onChange, disabled }: {
  id: string; label: string; value: string; placeholder: string;
  onChange: (value: string) => void; disabled?: boolean;
}) {
  return (
    <>
      <label className="cs-label" htmlFor={id}>{label}</label>
      <textarea id={id} className="cs-editor" spellCheck={false} autoCapitalize="off"
        value={value} placeholder={placeholder} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </>
  );
}

export function StyleFileImport({ formats, pending, onImport, onNotice, disabled }: {
  formats: readonly StyleFormat[]; pending: MutableRefObject<FileReader | null>;
  onImport: (text: string, format: StyleFormat) => void; onNotice: (message: string) => void; disabled?: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => pending.current?.abort(), [pending]);

  function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    pending.current?.abort();
    const format = formats.find((kind) => file.name.toLowerCase().endsWith(`.${kind}`));
    if (!format) {
      onNotice(`请选择 ${formats.map((kind) => `.${kind}`).join(" 或 ")} 文件。`);
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      onNotice("文件超过 200 KB，请缩小后再导入。");
      return;
    }
    const reader = new FileReader();
    pending.current = reader;
    reader.onload = () => {
      onImport(String(reader.result ?? ""), format);
      onNotice("已填入编辑框，点「应用」后才会生效。");
    };
    reader.onerror = () => onNotice("没能读到这个文件，请重试。");
    reader.onloadend = () => {
      if (pending.current === reader) pending.current = null;
    };
    reader.readAsText(file);
  }

  return (
    <>
      <button type="button" disabled={disabled} onClick={() => fileInput.current?.click()}>导入</button>
      <input ref={fileInput} type="file" accept={formats.map((kind) => FILE_TYPES[kind]).join(",")} hidden onChange={importFile} />
    </>
  );
}
