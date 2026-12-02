"use client";

import { useState } from "react";
import { IconChevron } from "@/components/Icons";
import { useBeauty } from "@/lib/beauty";
import type { InnerVoiceStyle } from "@/lib/inner-voice-style";
import { compileInnerVoiceStyle } from "@/lib/inner-voice-template";
import { charNameOf, useStore } from "@/lib/store";

function Paper({ text, style, at, preview }: { text: string; style: InnerVoiceStyle; at?: number; preview: boolean }) {
  const { settings } = useStore();
  const { css, template } = compileInnerVoiceStyle(style);
  if (!css && !template) return <p className="ec-inner-voice-paper">{text}</p>;

  const date = new Date(at ?? NaN);
  const time = preview ? "21:08" : Number.isFinite(date.getTime())
    ? `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    : "";
  return (
    <div className="iv-note-frame">
      {css && <style>{css}</style>}
      {template ? <div className="iv-note iv-note-custom iv-note-template"
        dangerouslySetInnerHTML={{ __html: template.render({ text, name: charNameOf(settings), time }) }} />
        : <p className="iv-note iv-note-custom">{text}</p>}
    </div>
  );
}

export default function InnerVoiceNote({ text, at, previewStyle }: { text: string; at?: number; previewStyle?: InnerVoiceStyle }) {
  const { b } = useBeauty();
  const [open, setOpen] = useState(false);
  const style = previewStyle ?? b.innerVoiceStyle;
  const preview = previewStyle !== undefined;
  return (
    <details className="ec-inner-voice" open={preview || undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary data-onwp>
        心声 <IconChevron size={13} />
      </summary>
      {style && (open || preview) ? <Paper text={text} at={at} style={style} preview={preview} />
        : <p className="ec-inner-voice-paper">{text}</p>}
    </details>
  );
}
