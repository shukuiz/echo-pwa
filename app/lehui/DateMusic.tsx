import { useMemo, type CSSProperties } from "react";
import { useRegisterBallMusic } from "@/components/ball/BallMusicSlot";
import type { WorldDraft } from "@/lib/lehui";
import { Icon } from "./Parts";
import { RecordArt } from "./SceneArt";
import type { DateAudio } from "./useDateAudio";

type Props = { world: WorldDraft; train: boolean; audio: DateAudio };

export function Volume({ label, value, change, unlock }: { label: string; value: number; change: (value: number) => void; unlock: () => void }) {
  return <label className="date-volume">
    <span>{label}</span><output aria-hidden="true">{value}%</output>
    <input type="range" min={0} max={100} value={value} aria-label={label}
      style={{ "--date-volume": `${value}%` } as CSSProperties}
      onPointerUp={unlock} onChange={event => change(event.target.valueAsNumber)} />
  </label>;
}

function MusicControls({ world, train, audio }: Props) {
  const playing = ["song", "ambience", "loading"].includes(audio.status);
  const playbackNote = audio.status === "loading" ? "正在载入背景音乐…"
    : audio.blocked && audio.status === "paused" ? "点播放键打开声音"
    : audio.fallback ? "网易云暂不可播，正在使用内置氛围音乐"
    : !audio.song && !world.song ? "内置氛围音乐" : "";

  return <div className="date-music">
    <div className="date-music-track">
      <div className="date-music-art"><RecordArt world={world} /></div>
      <div className="date-music-title"><strong>{audio.song?.name || world.song?.name || world.name}</strong><small>单曲循环</small></div>
      <button type="button" className="date-music-play" aria-label={playing ? "暂停背景音乐" : "播放背景音乐"}
        onClick={() => audio.toggle(world, train)}><Icon name={playing ? "pause" : "play"} /></button>
    </div>
    {playbackNote && <small className="date-music-note" role="status">{playbackNote}</small>}
    <Volume label="背景音乐" value={audio.musicVolume} change={audio.setMusicVolume} unlock={audio.unlock} />
    <Volume label="人声" value={audio.voiceVolume} change={audio.setVoiceVolume} unlock={audio.unlock} />
  </div>;
}

export default function DateMusic({ world, train, audio }: Props) {
  const music = useMemo(() => <MusicControls world={world} train={train} audio={audio} />, [world, train, audio]);
  useRegisterBallMusic(music);
  return null;
}
