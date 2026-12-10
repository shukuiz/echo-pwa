"use client";

// 全局只挂一份：CSS 壁纸底 + WebGL 画布，跟着美化设置和壁纸走。
// 绘制与读盘只在客户端执行。
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { desktopColors } from "@/lib/desktop-color";
import { useBeauty } from "@/lib/beauty";
import { blobUrl } from "@/lib/idb";
import { whilePageVisible } from "@/lib/page-visibility";
import { engine, GLASS_NOTE_EVENT } from "./engine";

export const DEFAULT_WP = "/wallpapers/default.jpg";
export const DESKTOP_WP = "/wallpapers/desktop.jpg";

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

export default function GlassRoot() {
  const ref = useRef<HTMLCanvasElement>(null);
  const wall = useRef<HTMLDivElement>(null);
  const { b, ready, cloudReady } = useBeauty();
  const path = usePathname();
  const desktop = path === "/";
  const chat = path === "/chat";
  const waitingForCloud = chat && !b.savedAt && !cloudReady;
  const { mode, dim, blur, color, imageKey } = b.chatWallpaper;
  const { tint, referenceWall } = b.desktop;
  const fallback = desktop && referenceWall ? DESKTOP_WP : DEFAULT_WP;
  const userWallpaperKey = b.wallpaperKey === null ? undefined : b.wallpaperKey ?? "wp:user";
  const decodedWallpaper = useRef<{ url: string; image: HTMLImageElement }>();
  const [note, setNote] = useState("");
  // 液态玻璃退到省电时的轻提示：几秒后自己消失，点一下也能关
  useEffect(() => {
    let stop: (() => void) | undefined;
    const on = (e: Event) => {
      setNote(String((e as CustomEvent).detail || ""));
      stop?.();
      stop = whilePageVisible(() => {
        const t = window.setTimeout(() => { setNote(""); stop?.(); stop = undefined; }, 5200);
        return () => clearTimeout(t);
      });
    };
    window.addEventListener(GLASS_NOTE_EVENT, on);
    return () => { window.removeEventListener(GLASS_NOTE_EVENT, on); stop?.(); };
  }, []);

  useBeforePaint(() => {
    if (!ref.current || !wall.current) return;
    engine.init(ref.current, wall.current);
    return () => engine.dispose();
  }, []);
  useBeforePaint(() => {
    const html = document.documentElement;
    for (const [key, value] of Object.entries(desktopColors(tint))) html.style.setProperty(key, String(value));
    html.classList.toggle("desk-wall", desktop);
    html.classList.toggle("desk-wall-blur", desktop && tint.wallpaperBlur && tint.wallpaperBlurPx > 0 && !tint.reduceTransparency);
    html.classList.toggle("desk-wall-color", desktop && tint.wallpaperTint);
    return () => html.classList.remove("desk-wall", "desk-wall-blur", "desk-wall-color");
  }, [desktop, tint]);
  useEffect(() => {
    const html = document.documentElement;
    if (!desktop) return;
    const unwatch = engine.watchWallpaper((wallpaper) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(wallpaper, 0, 0, 16, 16);
      const { data } = ctx.getImageData(0, 0, 16, 16);
      let light = 0, neutral = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if ((r + g + b) / 3 >= 175) light++;
        if (Math.max(r, g, b) - Math.min(r, g, b) < 18) neutral++;
      }
      html.classList.toggle("desk-light", light > 190 && neutral > 190);
      html.classList.toggle("desk-chat-bright", light >= 128);
    });
    return () => { unwatch(); html.classList.remove("desk-light", "desk-chat-bright"); };
  }, [desktop]);
  useBeforePaint(() => {
    if (!chat || !ready) return;
    const html = document.documentElement;
    html.classList.toggle("echo-chat-wall", waitingForCloud || mode !== "desktop" || dim > 0 || blur > 0);
    html.style.setProperty("--echo-chat-wall-dim", String(dim / 100));
    html.style.setProperty("--echo-chat-wall-blur", blur + "px");
    return () => html.classList.remove("echo-chat-wall");
  }, [chat, dim, blur, mode, ready, waitingForCloud]);
  useBeforePaint(() => { if (ready) engine.setLook(b); }, [b, ready]);
  useBeforePaint(() => {
    if (chat) return () => { delete document.documentElement.dataset.chatWallpaperReady; };
  }, [chat]);
  useBeforePaint(() => {
    if (!ready) return;
    const html = document.documentElement;
    let current = true;
    let frame = 0;
    // 在本机图片读取或解码期间沿用页面背景。图片不可用时也能进入聊天。
    html.style.setProperty("--chat-loading-color", mode === "color" ? color : "var(--ds-solid)");
    if (waitingForCloud) return () => { html.style.removeProperty("--chat-loading-color"); };
    const reveal = () => {
      engine.prepareChatAppearance();
      html.dataset.chatWallpaperReady = "";
    };
    const deadline = chat ? window.setTimeout(reveal, 3500) : undefined;
    const decode = async (url: string) => {
      if (decodedWallpaper.current?.url === url) return decodedWallpaper.current;
      const image = new Image();
      image.src = url;
      await image.decode();
      return { url, image };
    };
    const show = async (url: string) => {
      if (!current) return;
      if (!chat) { engine.setWallpaper(url); return; }
      const decoded = await decode(url).catch(() => url === fallback ? undefined : decode(fallback).catch(() => undefined));
      if (!current) return;
      decodedWallpaper.current = decoded;
      engine.setWallpaper(decoded?.url ?? fallback, decoded?.image);
      frame = window.requestAnimationFrame(() => {
        window.clearTimeout(deadline);
        reveal();
      });
    };
    const clean = () => {
      current = false;
      window.clearTimeout(deadline);
      html.style.removeProperty("--chat-loading-color");
      window.cancelAnimationFrame(frame);
    };
    if (chat && mode === "color") {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 2;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 2, 2);
        void show(canvas.toDataURL());
        return clean;
      }
    }
    const key = chat && mode === "image" && imageKey ? imageKey : b.wp === "user" ? userWallpaperKey : undefined;
    if (!key) void show(fallback);
    else void blobUrl(key).then(async url => {
      const next = url || (key !== userWallpaperKey && b.wp === "user" && userWallpaperKey ? await blobUrl(userWallpaperKey) : null);
      return show(next || fallback);
    }).catch(() => show(fallback));
    return clean;
  }, [b.wp, userWallpaperKey, ready, fallback, chat, mode, color, imageKey, waitingForCloud]);
  // 霞鹜新致宋只在选中时才下载
  useEffect(() => {
    if (!ready || b.font !== "song" || b.songOrig || document.getElementById("zhisong-face")) return;
    const st = document.createElement("style");
    st.id = "zhisong-face";
    st.textContent = `@font-face{font-family:"ZhiSong";src:url("/fonts/zhisong.woff2") format("woff2");font-display:swap;}`;
    document.head.appendChild(st);
    // 字体到了之后字形宽度会变，重新算一次布局相关的东西
    (document as Document & { fonts?: FontFaceSet }).fonts?.load('16px "ZhiSong"').then(() => engine.invalidate()).catch(() => {});
  }, [b.font, b.songOrig, ready]);

  return (
    <>
      <div id="g-wall" ref={wall} aria-hidden />
      <canvas id="g-canvas" ref={ref} aria-hidden />
      {note && <button type="button" className="glass-note" role="status" onClick={() => setNote("")}>{note}</button>}
    </>
  );
}
