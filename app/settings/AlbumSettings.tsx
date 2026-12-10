"use client";

import { useEffect, useState } from "react";
import { NativeSwitch } from "@/components/NativePage";
import { albumSettings, albumSetSettings, type AlbumSettings as Settings } from "@/lib/api";
import "./album-settings.css";

export default function AlbumSettings() {
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    albumSettings().then(value => { if (live) setSettings(value); }).catch(() => {
      if (live) setError("相册互动需要新版后端");
    });
    return () => { live = false; };
  }, []);
  async function update(change: Partial<Settings>) {
    setBusy(true); setError("");
    try { setSettings(await albumSetSettings(change)); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  if (!settings) return error ? <p role="status" className="px-4 py-3">{error}</p> : null;
  return <div className="album-settings">
    <div><span>相册互动<small>祂可以请求看图，也可以发来祂存的照片</small></span>
      <NativeSwitch label="相册互动" checked={settings?.enabled === true} disabled={!settings || busy} onChange={enabled => update({ enabled })} /></div>
    <div><span>偶尔聊起旧截图<small>每天最多提一次</small></span>
      <NativeSwitch label="偶尔聊起旧截图" checked={settings?.reminisce === true} disabled={!settings?.enabled || busy} onChange={reminisce => update({ reminisce })} /></div>
    {error && <p role="status">{error}</p>}
  </div>;
}
