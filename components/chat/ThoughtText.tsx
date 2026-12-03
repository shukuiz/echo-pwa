"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Spinner } from "@/components/ui/spinner";

export function ThoughtText({ text, open, live = false, translate = true }: {
  text: string; open: boolean; live?: boolean; translate?: boolean;
}) {
  const box = useRef<HTMLParagraphElement>(null);
  const asked = useRef("");
  const [translation, setTranslation] = useState<{ source: string; text: string }>();
  const [loading, setLoading] = useState(false);
  const [original, setOriginal] = useState(false);
  const source = text.trim();
  const translated = translate && translation?.source === source && translation.text;

  useEffect(() => {
    if (live && open && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, live, open]);
  useEffect(() => {
    if (!translate || !open || live || !source || asked.current === source) return;
    asked.current = source;
    setLoading(true);
    void api.translateThought(source).then(result => {
      if (asked.current === source) setTranslation({ source, text: result?.text || "" });
    }).catch(() => {}).finally(() => {
      if (asked.current === source) setLoading(false);
    });
  }, [live, open, source, translate]);

  const shown = translated && !original ? translated : text;
  return <>
    <p ref={box} className={`whitespace-pre-wrap break-words ${live ? "max-h-40 overflow-y-auto" : ""}`}>
      {shown.split(/(\*\*[^*\n]+\*\*)/g).map((part, index) => /^\*\*[^*\n]+\*\*$/.test(part)
        ? <b key={index}>{part.slice(2, -2)}</b> : part.replace(/\*\*/g, ""))}
    </p>
    {!live && translate && (loading || translated) && <div className="mt-1 text-[11.5px] opacity-70" data-onwp>
      {loading ? <span className="inline-flex items-center gap-1.5"><Spinner className="size-3" aria-hidden="true" />正在翻译…</span>
        : <button type="button" className="underline underline-offset-2" onClick={() => setOriginal(!original)}>{original ? "看译文" : "看原文"}</button>}
    </div>}
  </>;
}
