"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { NativePage } from "@/components/NativePage";
import InnerVoiceNote from "@/components/chat/InnerVoiceNote";
import { useBeauty } from "@/lib/beauty";
import { DEFAULT_INNER_VOICE_STYLE, readInnerVoiceStyle, type InnerVoiceStyle } from "@/lib/inner-voice-style";
import { compileInnerVoiceStyle } from "@/lib/inner-voice-template";
import { StyleEditor, StyleFileImport, type StyleFormat } from "./StyleEditor";

const EXAMPLE = "刚刚看见窗外的云，想起你说过喜欢这样的傍晚。\n\n想把今天这点温柔折起来，留给你。";
const EDITORS = {
  css: { label: "自定义 CSS", placeholder: ".iv-note {\n  background: #fff1f4;\n  border-radius: 12px;\n}", mime: "text/css" },
  html: { label: "HTML 模板", placeholder: '<article class="letter">\n  <header>{{name}} · {{time}}</header>\n  <div>{{content}}</div>\n</article>', mime: "text/html" },
};

function download(text: string, format: StyleFormat) {
  const url = URL.createObjectURL(new Blob([text], { type: `${EDITORS[format].mime};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `echo-inner-voice.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function InnerVoiceStylePage() {
  const { b, ready, save } = useBeauty();
  const applied = b.innerVoiceStyle ?? DEFAULT_INNER_VOICE_STYLE;
  const [draft, setDraft] = useState<InnerVoiceStyle | null>(null);
  const editor = draft ?? applied;
  const [format, setFormat] = useState<StyleFormat>("css");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const pendingImport = useRef<FileReader | null>(null);
  const validated = useMemo(() => readInnerVoiceStyle(editor), [editor]);
  const template = validated?.html.trim() ? compileInnerVoiceStyle(validated).template : undefined;
  const missingContent = !!validated?.html.trim() && !template;
  const exportText = format === "html" ? template?.source : editor.css.trim() ? editor.css : undefined;
  const dirty = editor.css !== applied.css || editor.html !== applied.html;

  function edit(value: string, kind: StyleFormat) {
    setDraft((current) => ({ ...(current ?? applied), [kind]: value }));
    setNotice("");
  }

  async function apply(style: InnerVoiceStyle, reset = false) {
    pendingImport.current?.abort();
    setSaving(true);
    try {
      const result = await save({ innerVoiceStyle: style });
      if (result.local) {
        setDraft(null);
        const message = reset ? "已恢复默认。" : "已应用。";
        setNotice(result.cloud === "ok" ? message : `${message}已存到本机，云端备份稍后再试。`);
      } else {
        setNotice("没存上，请检查浏览器能否保存本机数据，或腾一点空间再试。");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <NativePage title="心声纸条" back="/beauty" backLabel="美化">
      <section className="cs-page">
        <div>
          <h2 className="cs-label">实时预览</h2>
          <InnerVoiceNote text={EXAMPLE} previewStyle={validated ?? DEFAULT_INNER_VOICE_STYLE} />
        </div>
        <div className="cs-preset" role="group" aria-label="编辑格式">
          <button type="button" aria-pressed={format === "css"} onClick={() => setFormat("css")}>CSS</button>
          <button type="button" aria-pressed={format === "html"} onClick={() => setFormat("html")}>HTML</button>
        </div>
        {format === "css" ? <p>CSS 只作用在纸条里，用 <code>.iv-note</code> 给整张纸条换样式。</p>
          : <p>把 <code>{"{{content}}"}</code> 放在段落容器里，<code>{"{{name}}"}</code> 和 <code>{"{{time}}"}</code> 会显示角色名和时间。可以在模板里写 <code>{"<style>"}</code>。</p>}
        <StyleEditor id="inner-voice-editor" label={EDITORS[format].label} placeholder={EDITORS[format].placeholder}
          value={editor[format]} disabled={!ready || saving} onChange={(value) => edit(value, format)} />
        <div className="cs-actions">
          <button type="button" disabled={!ready || saving || !validated || missingContent} onClick={() => validated && void apply(validated)}>应用</button>
          <StyleFileImport formats={["css", "html"]} pending={pendingImport} disabled={!ready || saving} onNotice={setNotice}
            onImport={(text, kind) => { setFormat(kind); edit(text, kind); }} />
          <button type="button" disabled={!exportText} onClick={() => exportText && download(exportText, format)}>导出 {format.toUpperCase()}</button>
          <button type="button" disabled={!ready || saving} onClick={() => void apply(DEFAULT_INNER_VOICE_STYLE, true)}>恢复默认</button>
        </div>
        <p className="cs-notice" role="status">{!validated ? "CSS 和 HTML 合计超过 200 KB，请缩小后再应用。"
          : missingContent ? "请在 HTML 模板的正文位置放入 {{content}}。"
          : notice || (dirty ? "编辑框里的改动还未应用。" : "")}</p>
        <Link className="cs-chat" href="/chat">去看聊天页 →</Link>
      </section>
    </NativePage>
  );
}
