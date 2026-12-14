"use client";

import { useEffect, useRef, useState } from "react";
import { parseStickerMarkers, stickerKey } from "@/lib/sticker-contract";
import { expressionContext, readStickerBackup, receiveStickerMessage, saveStickerMedia, updateStickerMediaError, useStickers, type Sticker } from "@/lib/stickers";

import { blobDataUrl, downloadSticker, prepareStickerImage } from "@/lib/sticker-import";
import { readImageBytes, readStickerBlob, recoverStickerImage, type ImageVariant } from "@/lib/sticker-storage";

import { useStore } from "@/lib/store";
import { currentConnection } from "@/lib/window-model";
import type { VisionModel } from "@/lib/vision";

const MAX_GRID_DECODES = 4;
let gridDecodes = 0;
const waiting = new Set<() => void>();

function takeGridSlot(start: () => void) {
  let reserved = false;
  const enter = () => { gridDecodes++; reserved = true; start(); };
  if (gridDecodes < MAX_GRID_DECODES) enter();
  else waiting.add(enter);
  return () => {
    waiting.delete(enter);
    if (!reserved) return;
    reserved = false;
    gridDecodes--;
    const next = waiting.values().next().value;
    if (next) { waiting.delete(next); next(); }
  };
}

type Art = Pick<Sticker, "name"> & Partial<Sticker> & { blob?: Blob; still?: Blob };

export function StickerImage({ sticker, className, preview = false, grid = false }: {
  sticker: Art; className?: string; preview?: boolean; grid?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const { id, url: source, mediaRevision, preview: stillInfo, blob, still, hash } = sticker;
  const preferStill = grid || preview;
  const variant: ImageVariant = preferStill && stillInfo ? "still" : "original";

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let inView = typeof IntersectionObserver === "undefined";
    const sync = () => setVisible(inView && !document.hidden);
    const observer = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    }) : undefined;
    observer?.observe(node);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);

  useEffect(() => {
    const node = img.current;
    if (!visible || !node) return;
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl = "";
    let finish: ((ok: boolean) => void) | undefined;
    let decodingTimeout: ReturnType<typeof setTimeout> | undefined;
    const revoke = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = "";
    };
    const clear = () => {
      node.onload = node.onerror = null;
      node.removeAttribute("src");
      revoke();
    };
    const display = async (data: Blob) => {
      // Keep a small, static thumbnail per visible grid tile. GIFs without a
      // saved first frame are decoded only while holding a grid slot.
      const thumbnail = grid && (data.type === "image/gif" ? (await prepareStickerImage(data, signal)).still : data);
      const inline = thumbnail ? await blobDataUrl(thumbnail) : undefined;
      return new Promise<boolean>((resolve) => {
        clear();
        if (signal.aborted) { resolve(false); return; }
        finish = (ok) => {
          clearTimeout(decodingTimeout);
          node.onload = node.onerror = null;
          finish = undefined;
          if (!ok) clear();
          else node.onerror = () => { if (!signal.aborted) setRetry((n) => n + 1); };
          resolve(ok);
        };
        try {
          if (!inline) objectUrl = URL.createObjectURL(data);
          node.onload = () => finish?.(true);
          node.onerror = () => finish?.(false);
          decodingTimeout = setTimeout(() => finish?.(false), 10_000);
          node.src = inline || objectUrl;
        } catch { finish?.(false); }
      });
    };
    const local = async (retryVariant = variant) => id
      ? await readStickerBlob(id, retryVariant) || (retryVariant === "still" ? await readStickerBlob(id) : undefined)
      : (preferStill ? still || blob : blob);
    const run = async () => {
      setFailed(false);
      const first = await local().catch(() => undefined);
      if (signal.aborted) return;
      if (first && await display(first).catch(() => false)) {
        if (id && !signal.aborted) await updateStickerMediaError(id, mediaRevision, false);
        return;
      }
      let replacement: { blob: Blob; still?: Blob } | undefined;
      const tryReplacement = async (load: () => Promise<typeof replacement>) => {
        replacement = await load();
        return preferStill ? replacement?.still || replacement?.blob : replacement?.blob;
      };
      const recovered = await recoverStickerImage(() => local("original"), () => tryReplacement(async () => {
        if (source) return prepareStickerImage(await downloadSticker(source, signal), signal);
      }), () => tryReplacement(async () => {
        if (id) return readStickerBackup({ id, hash }, signal);
      }), (data) => display(data).catch(() => false), () => !signal.aborted);
      if (signal.aborted) return;
      setFailed(!recovered);
      if (recovered && replacement && id) {
        const { blob, still } = replacement;
        const images = { original: await readImageBytes(blob), still: still && await readImageBytes(still) };
        if (!signal.aborted) await saveStickerMedia(id, images, { id, url: source, hash, mediaRevision });
      } else if (id) {
        await updateStickerMediaError(id, mediaRevision, !recovered);
      }
    };
    const start = () => { void run().catch(() => { if (!signal.aborted && !node.hasAttribute("src")) setFailed(true); }).finally(() => release?.()); };
    const release = grid ? takeGridSlot(start) : (start(), undefined);
    return () => {
      controller.abort();
      finish?.(false);
      clear();
      release?.();
    };
  }, [id, source, hash, mediaRevision, blob, still, variant, visible, preferStill, grid, retry]);

  useEffect(() => {
    const button = ref.current?.closest("button");
    if (!failed || !button || !id) return;
    const again = (event: Event) => { event.preventDefault(); event.stopPropagation(); setRetry((n) => n + 1); };
    button.addEventListener("click", again, true);
    const previousLabel = button.getAttribute("aria-label");
    button.setAttribute("aria-label", "加载失败，点一下重试");
    return () => {
      button.removeEventListener("click", again, true);
      if (previousLabel === null) button.removeAttribute("aria-label");
      else button.setAttribute("aria-label", previousLabel);
    };
  }, [failed, id]);

  return <span className={`ep-sticker-art ${className || ""}`} ref={ref}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img ref={img} hidden={!visible || failed} style={!visible || failed ? { display: "none" } : undefined} alt={sticker.name} draggable={false} decoding="async" />
    {visible && failed && (id && !grid && !preview && !ref.current?.closest("button")
      ? <button type="button" onClick={() => setRetry((n) => n + 1)}>加载失败 · 点一下重试</button>
      : <small>{id ? "加载失败 · 点一下重试" : "加载失败"}</small>)}
  </span>;
}

export function useMessageExpression(message: { id?: string | null; role: string; text?: string | null; sticker?: boolean; stickerLabel?: { id?: string }; expression?: string; status?: string | null }, chatModel?: VisionModel, capture = false) {
  const { settings, toast } = useStore();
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
  const receivedId = candidate?.id;
  const fallbackConnection = chatModel?.connection || currentConnection(settings);
  const fallbackModel = chatModel?.model || settings.model;
  useEffect(() => {
    if (capture || !id || !receivedId) return;
    void receiveStickerMessage(id, receivedId, { recognize: message.role === "user", fallback: { connection: fallbackConnection, model: fallbackModel }, toast });
  }, [id, receivedId, fallbackConnection, fallbackModel, toast, capture, message.role]);
  return { text: parsed.text, sticker: found || candidate, unavailable: message.sticker && !found };
}
