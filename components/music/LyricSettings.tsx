"use client";

import { NativeSwitch } from "@/components/NativePage";
import { GIcon } from "@/components/glass/Wall";
import { LYRIC_COLORS, updateLyricPreferences, useLyricPreferences } from "@/lib/lyric-preferences";

export function LyricSettings() {
  const prefs = useLyricPreferences();
  return <div className="lyric-settings">
    <div className="lyric-setting-row"><GIcon n="music-list" s={17} /><b>悬浮歌词</b>
      <NativeSwitch label="悬浮歌词" checked={prefs.enabled} onChange={enabled => updateLyricPreferences({ enabled })} /></div>
    <div className="lyric-setting-row"><GIcon n="palette" s={17} /><span>进度颜色</span>
      <div className="lyric-colors">{(Object.keys(LYRIC_COLORS) as (keyof typeof LYRIC_COLORS)[]).map(color => (
        <button key={color} type="button" aria-label={color} aria-pressed={prefs.color === color}
          onClick={() => updateLyricPreferences({ color })}><i style={{ background: LYRIC_COLORS[color] }} /><small>{color}</small></button>
      ))}</div></div>
    <label className="lyric-setting-row"><GIcon n="pen" s={17} /><span>字号</span>
      <input aria-label="歌词字号" type="range" min={12} max={23} value={prefs.size}
        onChange={event => updateLyricPreferences({ size: event.currentTarget.valueAsNumber })} /><small>{prefs.size}</small></label>
    <div className="lyric-setting-row"><GIcon n="lock" s={17} /><span>锁定歌词<small>点歌词时留在当前页面</small></span>
      <NativeSwitch label="锁定歌词" checked={prefs.locked} onChange={locked => updateLyricPreferences({ locked })} /></div>
    <div className="lyric-setting-row"><GIcon n="link" s={17} /><span>跟随悬浮球<small>关闭后可以单独拖动歌词</small></span>
      <NativeSwitch label="跟随悬浮球" checked={prefs.follow} onChange={follow => updateLyricPreferences({ follow })} /></div>
  </div>;
}
