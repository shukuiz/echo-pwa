"use client";

import { useEffect, useState } from "react";
import { setBackgroundContinuous } from "@/lib/background-audio";
import { Toggle } from "@/components/Chrome";

export function BackgroundAudioSetting() {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    try { setEnabled(localStorage.getItem("echo-background-continuous-v1") !== "0"); } catch {}
  }, []);
  return <div className="flex items-center justify-between gap-3 px-4 py-3">
    <span><b className="block text-[15px]">后台连续播放</b><small className="text-[12px] text-mute">歌曲播放时保持切歌空档不断开</small></span>
    <Toggle label="后台连续播放" on={enabled} onChange={(value) => { setEnabled(value); setBackgroundContinuous(value); }} />
  </div>;
}
