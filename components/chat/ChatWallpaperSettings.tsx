"use client";

import { useState } from "react";
import { NativeSheet } from "@/components/NativePage";
import { useBeauty, type ChatWallpaper } from "@/lib/beauty";
import { storeDesktopWallpaper } from "@/lib/desktop-images";
import { delBlobs } from "@/lib/idb";

export function ChatWallpaperSettings({ onClose }: { onClose: () => void }) {
  const { b, setB } = useBeauty();
  const wall = b.chatWallpaper;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const update = (patch: Partial<ChatWallpaper>) => setB(current => ({ chatWallpaper: { ...current.chatWallpaper, ...patch } }));
  async function pick(file?: File) {
    if (!file || saving) return;
    setSaving(true);
    setError("");
    try {
      const imageKey = await storeDesktopWallpaper(file);
      update({ mode: "image", imageKey });
      if (wall.imageKey) void delBlobs([wall.imageKey]).catch(() => {});
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  return <NativeSheet title="聊天壁纸" onClose={onClose}>
    <label className="chat-wall-setting">壁纸
      <select value={wall.mode} onChange={e => update({ mode: e.target.value as ChatWallpaper["mode"] })}>
        <option value="desktop">跟随桌面</option>
        <option value="image">自定义图片</option>
        <option value="color">纯色</option>
      </select>
    </label>
    {wall.mode === "image" && <label className="chat-wall-setting">选择图片
      <input type="file" accept="image/*" disabled={saving} onChange={e => void pick(e.target.files?.[0])} />
    </label>}
    {wall.mode === "color" && <label className="chat-wall-setting">纯色
      <input type="color" value={wall.color} onChange={e => update({ color: e.target.value })} />
    </label>}
    <label className="chat-wall-setting">暗度
      <input type="range" min="0" max="80" value={wall.dim} onChange={e => update({ dim: +e.target.value })} />
      <output>{wall.dim}%</output>
    </label>
    <label className="chat-wall-setting">模糊
      <input type="range" min="0" max="30" value={wall.blur} onChange={e => update({ blur: +e.target.value })} />
      <output>{wall.blur}px</output>
    </label>
    {error && <p role="alert">{error}</p>}
  </NativeSheet>;
}
