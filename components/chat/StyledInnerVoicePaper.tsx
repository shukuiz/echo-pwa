"use client";

import type { InnerVoiceStyle } from "@/lib/inner-voice-style";
import { compileInnerVoiceStyle } from "@/lib/inner-voice-template";
import { charNameOf, useStore } from "@/lib/store";

export default function StyledInnerVoicePaper({ text, style, at, preview }: {
  text: string; style: InnerVoiceStyle; at?: number; preview: boolean;
}) {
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
