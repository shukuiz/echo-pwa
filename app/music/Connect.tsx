"use client";

import { useEffect, useState } from "react";
import { musicPost } from "@/lib/music-api";

export default function Connect({ connected }: { connected: () => void }) {
  const [attempt, setAttempt] = useState(0), [image, setImage] = useState(""), [label, setLabel] = useState("");
  const [refresh, setRefresh] = useState(false);
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout>;
    setImage(""); setRefresh(false); setLabel("正在生成二维码…");
    async function begin() {
      const { key } = await musicPost<{ key: string }>("login/qr/key");
      if (!live) return;
      const { image } = await musicPost<{ image: string }>("login/qr/create", { key });
      if (!live) return;
      setImage(image); setLabel("等待扫码…");
      async function poll() {
        const { code } = await musicPost<{ code: number }>("login/qr/check", { key });
        if (!live) return;
        if (code === 803) { connected(); return; }
        if (code === 800) { setLabel("二维码已过期"); setRefresh(true); return; }
        setLabel(code === 802 ? "已扫码，请在网易云确认" : "等待扫码…");
        timer = setTimeout(() => void poll().catch(fail), 2000);
      }
      timer = setTimeout(() => void poll().catch(fail), 2000);
    }
    function fail(e: Error) { if (live) { setLabel(e.message); setRefresh(true); } }
    void begin().catch(fail);
    return () => { live = false; clearTimeout(timer); };
  }, [connected, attempt]);
  return <><p className="cm-description">用网易云音乐 App 扫码，登录状态保存在你自己的服务器。</p>
    <div className="cm-qr">{image && <img src={image} alt="网易云登录二维码" />}</div>
    <p className="cm-empty" role="status">{label}</p>{refresh && <button className="cm-primary" onClick={() => setAttempt(a => a + 1)}>刷新二维码</button>}</>;
}
