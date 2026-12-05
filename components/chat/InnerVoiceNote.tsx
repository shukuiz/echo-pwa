"use client";

import { lazy, Suspense, useState } from "react";
import { IconChevron } from "@/components/Icons";
import { useBeauty } from "@/lib/beauty";
import type { InnerVoiceStyle } from "@/lib/inner-voice-style";

const StyledInnerVoicePaper = lazy(() => import("./StyledInnerVoicePaper").catch(() => ({
  default: ({ text }: { text: string }) => <p className="ec-inner-voice-paper">{text}</p>,
})));

export default function InnerVoiceNote({ text, at, previewStyle, expanded = false }: { expanded?: boolean; text: string; at?: number; previewStyle?: InnerVoiceStyle }) {
  const { b } = useBeauty();
  const [open, setOpen] = useState(false);
  const style = previewStyle ?? b.innerVoiceStyle;
  const preview = previewStyle !== undefined;
  const paper = <p className="ec-inner-voice-paper">{text}</p>;
  return (
    <details className="ec-inner-voice" open={expanded || preview || undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary data-onwp>
        心声 <IconChevron size={13} />
      </summary>
      {style && (style.css.trim() || style.html.trim()) && (expanded || open || preview) ? (
        <Suspense fallback={paper}><StyledInnerVoicePaper text={text} at={at} style={style} preview={preview} /></Suspense>
      ) : paper}
    </details>
  );
}
