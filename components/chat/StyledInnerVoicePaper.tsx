"use client";

import { useMemo } from "react";
import type { compileInnerVoiceStyle } from "@/lib/inner-voice-template";
import { charNameOf, useStore } from "@/lib/store";

export default function StyledInnerVoicePaper({ text, compiled, at, preview }: {
  text: string; compiled: ReturnType<typeof compileInnerVoiceStyle>; at?: number; preview: boolean;
}) {
  const { settings } = useStore();
  const { css, template } = compiled;
  const name = charNameOf(settings);
  const date = new Date(at ?? NaN);
  const time = preview ? "21:08" : Number.isFinite(date.getTime())
    ? `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    : "";
  const html = useMemo(() => template ? template.render({ text, name, time }) : "", [template, text, name, time]);
  if (!css && !template) return <p className="ec-inner-voice-paper">{text}</p>;

  return (
    <div className="iv-note-frame">
      {css && <style>{css}</style>}
      {template ? <div className="iv-note iv-note-custom iv-note-template"
        dangerouslySetInnerHTML={{ __html: html }} />
        : <p className="iv-note iv-note-custom">{text}</p>}
    </div>
  );
}
