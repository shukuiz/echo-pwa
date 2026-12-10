"use client";

import { useMemo } from "react";
import { IconChevron } from "@/components/Icons";
import { useBeauty } from "@/lib/beauty";
import type { InnerVoiceStyle } from "@/lib/inner-voice-style";
import { compileInnerVoiceStyle } from "@/lib/inner-voice-template";
import StyledInnerVoicePaper from "./StyledInnerVoicePaper";

export default function InnerVoiceNote({ text, at, previewStyle, expanded = false }: { expanded?: boolean; text: string; at?: number; previewStyle?: InnerVoiceStyle }) {
  const { b } = useBeauty();
  const style = previewStyle ?? b.innerVoiceStyle;
  const preview = previewStyle !== undefined;
  // Precompile while the note is closed. The shared compiler caches by style object.
  const compiled = useMemo(() => style && (style.css.trim() || style.html.trim())
    ? compileInnerVoiceStyle(style) : undefined, [style]);
  const paper = <p className="ec-inner-voice-paper">{text}</p>;
  return (
    <details className="ec-inner-voice" open={expanded || preview || undefined}>
      <summary data-onwp>
        心声 <IconChevron size={13} />
      </summary>
      {compiled ? (
        <StyledInnerVoicePaper text={text} at={at} compiled={compiled} preview={preview} />
      ) : paper}
    </details>
  );
}
