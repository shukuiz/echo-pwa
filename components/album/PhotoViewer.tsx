"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { loadPhonePhoto, savePhonePhotos } from "@/lib/album";

export default function PhotoViewer({ src, label, detail, onClose, previous, next, children }: {
  src: string; label: string; detail?: ReactNode; onClose: () => void;
  previous?: () => void; next?: () => void; children?: ReactNode;
}) {
  const viewer = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const gesture = useRef({ x: 0, y: 0, distance: 0, scale: 1, offsetX: 0, offsetY: 0 });
  useEffect(() => {
    let live = true;
    setFile(undefined); setError(""); setScale(1); setOffset({ x: 0, y: 0 });
    loadPhonePhoto(src, label).then(photo => { if (live) setFile(photo); })
      .catch(() => { if (live) setError("图片暂时不可用"); });
    return () => { live = false; };
  }, [src, label]);
  useEffect(() => {
    const previous = document.activeElement;
    viewer.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const distance = (a: React.Touch, b: React.Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  return createPortal(<div ref={viewer} className="album-viewer" role="dialog" aria-modal="true" aria-label="查看图片" tabIndex={0}
    onKeyDown={e => { if (e.key === "Escape") onClose(); if (e.key === "ArrowLeft") previous?.(); if (e.key === "ArrowRight") next?.(); }}>
    <header><button onClick={onClose}>关闭</button></header>
    <div className="album-zoom" onDoubleClick={() => { setScale(scale === 1 ? 2 : 1); setOffset({ x: 0, y: 0 }); }}
      onTouchStart={e => {
        const [a, b] = Array.from(e.touches);
        if (a) gesture.current = { x: a.clientX, y: a.clientY, distance: b ? distance(a, b) : 0, scale, offsetX: offset.x, offsetY: offset.y };
      }}
      onTouchMove={e => {
        const [a, b] = Array.from(e.touches);
        const start = gesture.current;
        if (a && b && start.distance) {
          const zoom = Math.max(1, Math.min(5, start.scale * distance(a, b) / start.distance));
          setScale(zoom);
          if (zoom === 1) setOffset({ x: 0, y: 0 });
        } else if (a && !start.distance && scale > 1) {
          const limit = Math.max(e.currentTarget.clientHeight, e.currentTarget.clientWidth) * (scale - 1) / 2;
          const clamp = (v: number) => Math.min(limit, Math.max(-limit, v));
          setOffset({ x: clamp(start.offsetX + a.clientX - start.x), y: clamp(start.offsetY + a.clientY - start.y) });
        }
      }}
      onTouchEnd={e => {
        const end = e.changedTouches[0];
        const start = gesture.current;
        if (!end || start.distance || scale > 1 || e.touches.length) return;
        const x = end.clientX - start.x;
        if (Math.abs(x) > 45 && Math.abs(x) > Math.abs(end.clientY - start.y)) (x < 0 ? next : previous)?.();
      }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={label} draggable={false} style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }} />
    </div>
    <footer>
      {detail}
      {error && <p role="status">{error}</p>}
      <div className="album-actions">
        {previous && <button onClick={previous}>上一张</button>}
        {next && <button onClick={next}>下一张</button>}
        <button disabled={!file} onClick={() => file && savePhonePhotos([file]).catch(err => {
          if (err?.name !== "AbortError") setError("存到手机失败，请再试一次");
        })}>存到手机</button>
        {children}
      </div>
    </footer>
  </div>, document.body);
}
