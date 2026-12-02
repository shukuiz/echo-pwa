"use client";

import { useEffect, useRef, useState } from "react";
import { parseStickerMarkers, stickerKey } from "@/lib/sticker-contract";
import { echoStickerSet, recognizeOnSend, rememberStickerMessage, useStickers, type Sticker } from "@/lib/stickers";

export function StickerImage({ sticker, className, preview = false }: { sticker: Pick<Sticker, "name" | "blob" | "still">; className?: string; preview?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  const [src, setSrc] = useState("");
  const gif = sticker.blob?.type === "image/gif";
  useEffect(() => {
    if (!gif || preview || !ref.current || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    const sync = () => setPlaying(visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(ref.current);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, [gif, preview]);
  const image = gif && (preview || !playing) ? sticker.still : sticker.blob;
  useEffect(() => {
    if (!image) { setSrc(""); return; }
    const url = URL.createObjectURL(image);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  return <span className={`ep-sticker-art ${className || ""}`} ref={ref}>
    {/* Browser-local Blob URLs also preserve the animated GIF bytes. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {src ? <img src={src} alt={sticker.name} draggable={false} decoding="async" loading={preview ? "eager" : "lazy"} /> : !sticker.blob ? <small>加载失败</small> : null}
  </span>;
}

export function useMessageExpression(message: { id?: string | null; role: string; text?: string | null; sticker?: boolean; expression?: string; status?: string | null }) {
  const library = useStickers();
  const input = message.text || "";
  const parsed = message.role === "echo" ? parseStickerMarkers(input, message.status === "streaming") : { text: input, name: "" };
  const expression = message.expression || parsed.name;
  const id = message.id || "";
  const localId = library.messages[id];
  const found = localId && (message.role === "user" || message.status !== "streaming") ? library.stickers.find((s) => s.id === localId) : undefined;
  const candidate = !localId && message.status !== "streaming" && expression
    ? echoStickerSet(library).find((s) => stickerKey(s.name) === stickerKey(expression)) : undefined;
  useEffect(() => {
    if (!id || !candidate) return;
    void rememberStickerMessage(id, candidate.id).then(() => recognizeOnSend(candidate.id)).catch(() => {});
  }, [id, candidate]);
  return { text: parsed.text, sticker: found || candidate, unavailable: message.sticker && !found };
}
