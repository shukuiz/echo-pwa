"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { parseStickerMarkers, stickerKey } from "@/lib/sticker-contract";
import { expressionContext, recognizeOnSend, rememberStickerMessage, useStickers, type Sticker } from "@/lib/stickers";

export function StickerImage({ sticker, className, preview = false }: { sticker: Pick<Sticker, "name" | "blob" | "still">; className?: string; preview?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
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

  const image = gif && (preview || !playing) ? sticker.still || sticker.blob : sticker.blob;
  const retryImage = gif && image === sticker.blob ? sticker.still || image : image;
  useLayoutEffect(() => {
    const node = img.current;
    if (!image || !node) return;
    let attempts = 0;
    let url = URL.createObjectURL(image);
    const release = () => {
      node.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
    const retry = () => {
      release();
      if (attempts++ === 0 && retryImage) {
        url = URL.createObjectURL(retryImage);
        node.src = url;
      } else setFailed(true);
    };
    setFailed(false);
    node.addEventListener("error", retry);
    node.src = url;
    return () => { node.removeEventListener("error", retry); release(); };
  }, [image, retryImage]);
  return <span className={`ep-sticker-art ${className || ""}`} ref={ref}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {image && <img ref={img} hidden={failed} style={failed ? { display: "none" } : undefined} alt={sticker.name} draggable={false} decoding="async" />}
    {(!image || failed) && <small>加载失败</small>}
  </span>;
}

export function useMessageExpression(message: { id?: string | null; role: string; text?: string | null; sticker?: boolean; stickerLabel?: { id?: string }; expression?: string; status?: string | null }) {
  const library = useStickers();
  const input = message.text || "";
  const parsed = message.role === "echo" ? parseStickerMarkers(input, message.status === "streaming") : { text: input, name: "" };
  const expression = message.expression || parsed.name;
  const id = message.id || "";
  const localId = library.messages[id] || message.stickerLabel?.id;
  const found = localId && (message.role === "user" || message.status !== "streaming") ? library.stickers.find((s) => s.id === localId) : undefined;
  const candidate = !localId && message.status !== "streaming" && expression
    ? library.stickers.find((s) => s.id === expression || stickerKey(s.name) === stickerKey(expression)) ||
      library.stickers.find((s) => s.id === expressionContext(library).stickers.find((entry) => stickerKey(entry.name) === stickerKey(expression))?.id)
    : undefined;
  useEffect(() => {
    if (!id || !candidate) return;
    void rememberStickerMessage(id, candidate.id).then(() => recognizeOnSend(candidate.id)).catch(() => {});
  }, [id, candidate]);
  return { text: parsed.text, sticker: found || candidate, unavailable: message.sticker && !found };
}
