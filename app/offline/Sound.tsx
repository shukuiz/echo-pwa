import { useRef, useEffect, useState } from "react";
import { useDateAudio } from "../lehui/useDateAudio";
import { Volume } from "../lehui/DateMusic";
import { musicGet } from "@/lib/music-api";
import type { Song, SongList } from "@/lib/cloud-music";
import { apiUrl, jsonFetch } from "@/lib/api";
import type { Settings } from "./settings";
import type { Scene } from "./scene";
import { speakableBlock, proseBlocks, type ProseBlock } from "./presentation";

type Mix = Settings["audio"];
const moods = { neutral: "静谧", happy: "欢欣", sad: "低落" };
const library = "/api/offline/rooms/bed/";
async function track(key: string, signal: AbortSignal) {
  const files = await jsonFetch<Record<string, string>>(library + "manifest.json", { signal });
  if (!files[key]) throw Error("声音素材未部署");
  const r = await fetch(apiUrl(library + files[key]), { signal });
  if (!r.ok) throw Error("音源暂时不可用");
  return r;
}
export function useSound(
  mix: Mix,
  scene: Scene,
  mood: string,
  warn: (text: string) => void,
  displayRules: Settings["displayRules"] = [],
) {
  const [round, advance] = useState(0);
  const cursor = useRef(new Map<string, number>());
  const [currentMood, setMood] = useState("");
  const audio = useDateAudio(() => advance((n) => n + 1)),
    [active, set] = useState(false),
    ctx = useRef<AudioContext>();
  const [near, approach] = useState(false);
  const group = mood === "happy" ? "happy" : mood === "angry" || mood === "sad" ? "sad" : "neutral";
  const level = mix.muted ? 0 : mix.master / 100;
  function unlock() {
    if (!ctx.current) ctx.current = new AudioContext();
    void ctx.current.resume();
    audio.unlock();
    set(true);
  }
  useEffect(
    () => () => {
      void ctx.current?.close();
      ctx.current = undefined;
    },
    [],
  );
  const latest = useRef({
    group: group as keyof typeof moods,
    id: mix.lists[group],
    audio,
    unlock,
    warn,
    effect,
  });
  latest.current = { group, id: mix.lists[group], audio, unlock, warn, effect };
  useEffect(() => {
    if (mix.music && !active) latest.current.unlock();
  }, [mix.music, active]);
  // Only a natural end samples the latest playlist and emotion again.
  useEffect(() => {
    if (!active || !mix.music) return;
    const request = new AbortController();
    const { signal } = request;
    const { group, id, audio, warn } = latest.current;
    async function start() {
      const songs = id ? await musicGet<Song[]>("playlist/track/all", { id }, signal).catch(() => []) : [];
      if (signal.aborted) return;
      const i = cursor.current.get(id) || 0;
      const song = songs.length ? songs[i % songs.length] : null;
      if (song) cursor.current.set(id, i + 1);
      setMood(moods[group]);
      await audio.start(
        { song, name: moods[group], imageId: "", description: "", intro: "" },
        false,
        async (signal) => (await track(group, signal)).blob(),
      );
    }
    void start().catch(() => {
      if (!signal.aborted) warn("音乐暂时不可用");
    });
    return () => {
      request.abort();
      audio.stopMusic();
    };
  }, [active, mix.music, round]);
  const volume = level * mix.bgm * (audio.speech?.playing ? 0.23 : 1);
  useEffect(() => {
    if (active) latest.current.audio.mix("music", volume, 0.4);
  }, [volume, active]);
  useEffect(() => {
    if (active) latest.current.audio.mix("voice", level * mix.voice, 0.08);
  }, [level, mix.voice, active]);
  const env =
    scene.weather === "rain"
      ? "rain"
      : scene.weather === "snow" || scene.weather === "wind"
        ? "wind"
        : scene.props?.fountainOn
          ? "water"
          : (scene.room === "bed" && scene.props?.fireOn !== false) ||
              (scene.props?.candlesOn !== false && scene.room === "wt")
            ? "fire"
            : "";
  const envGain = useRef<GainNode>();
  useEffect(() => {
    const context = ctx.current;
    if (!context || !mix.ambient || !active || !env) return;
    const request = new AbortController();
    const src = context.createBufferSource(),
      node = context.createGain(),
      pan = context.createStereoPanner();
    pan.pan.value = env === "fire" ? 0.36 : -0.28;
    envGain.current = node;
    src.connect(pan).connect(node).connect(context.destination);
    void track(env, request.signal)
      .then((r) => r.arrayBuffer())
      .then((b) => context.decodeAudioData(b))
      .then((buf) => {
        if (request.signal.aborted) return;
        src.buffer = buf;
        src.loop = true;
        src.start();
      })
      .catch(() => {
        if (!request.signal.aborted) warn("环境音暂时不可用");
      });
    return () => {
      request.abort();
      src.disconnect();
      if (src.buffer) src.stop();
      node.disconnect();
    };
  }, [env, mix.ambient, active, warn]);
  useEffect(() => {
    if (envGain.current && ctx.current)
      envGain.current.gain.setTargetAtTime(
        ((level * mix.environment) / 100) * (near ? 1 : 0.6),
        ctx.current.currentTime,
        0.25,
      );
  }, [level, mix.environment, near, active, env, mix.ambient]);
  const lastRoom = useRef(scene.room);
  function effect(kind: "door" | "step") {
    const context = ctx.current;
    if (!context || !mix.ambient || mix.muted || !active) return;
    const request = new AbortController();
    void track(kind, request.signal)
      .then((r) => r.arrayBuffer())
      .then((b) => context.decodeAudioData(b))
      .then((buffer) => {
        if (context.state === "closed") return;
        const node = context.createGain();
        node.gain.value = (level * mix.environment) / 100;
        node.connect(context.destination);
        for (let i = 0; i < (kind === "step" ? 3 : 1); i++) {
          const src = context.createBufferSource();
          src.buffer = buffer;
          src.connect(node);
          src.onended = () => src.disconnect();
          src.start(context.currentTime + i * 0.38);
        }
      })
      .catch(() => {});
  }
  useEffect(() => {
    if (lastRoom.current === scene.room) return;
    lastRoom.current = scene.room;
    approach(false);
    latest.current.effect("door");
    latest.current.effect("step");
  }, [scene.room]);
  async function speak(text: string | ProseBlock, id?: string) {
    unlock();
    const lines = (typeof text === "string" ? proseBlocks(text, displayRules) : [text])
      .filter((block) => block.kind === "dialogue")
      .map((block, i) => ({
        line: speakableBlock(block),
        key: typeof text === "string" ? dialogueId(id, i, block.text) : id || block.text,
      }))
      .filter((item) => item.line);
    if (!lines.length) return warn("这一段没有可朗读的日语台词");
    if (!audio.voiceConfigLoaded) return warn("正在读取语音设置，请稍后再点一次 ♪");
    if (audio.voiceConfigError) return warn("读取语音设置失败，请检查网络后再点一次 ♪");
    if (!audio.voiceConfig.enabled) return warn("请先在设定册 → 接口 → 语音开启语音");
    if (!audio.voiceConfig.hasKey) return warn("语音已开启，但还没有填写语音 Key");
    if (typeof text === "string" && lines.some((item) => item.key === audio.speech?.id))
      return audio.stopVoice();
    async function read(i: number) {
      const { line, key } = lines[i];
      const result = await audio.say(key, line, i + 1 < lines.length ? () => void read(i + 1) : undefined);
      if (result === "blocked") warn("浏览器拦截了播放，请再点一次 ♪ 重试");
      else if (result === "failed") warn("语音接口请求失败，请检查网络和语音设置后重试");
      else if (result === "unavailable") warn("语音播放器尚未就绪，请再点一次 ♪ 重试");
    }
    await read(0);
  }
  function key(note: number) {
    unlock();
    const c = ctx.current!;
    const sound = c.createOscillator(),
      envelope = c.createGain();
    sound.frequency.value = 261.63 * 2 ** (note / 12);
    sound.type = "triangle";
    sound.connect(envelope).connect(c.destination);
    envelope.gain.value = 0.18 * level;
    envelope.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 1.45);
    sound.start();
    sound.stop(c.currentTime + 1.5);
  }
  return {
    unlock,
    active,
    speak,
    approach,
    effect,
    key,
    playing: !!audio.speech?.playing,
    speech: audio.speech,
    failedId: audio.failedId,
    paused: audio.status === "paused" || audio.blocked,
    loading: audio.status === "loading" || audio.status === "idle",
    toggleMusic: () => {
      unlock();
      if (audio.status === "paused" || audio.blocked) audio.resumeMusic();
      else audio.pauseMusic();
    },
    mood: currentMood || moods[group],
    blocked: audio.blocked,
    track: (!audio.fallback && audio.song?.name) || "内置纯音乐",
  };
}
export function dialogueId(source: string | undefined, index: number, text: string) {
  return source + ":" + index + ":" + text;
}
export function Wave() {
  return (
    <span className="of-wave" aria-hidden>
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
export function MusicBar({ sound }: { sound: ReturnType<typeof useSound> }) {
  return (
    <button
      className="of-music-bar"
      disabled={sound.loading}
      aria-label={sound.paused ? "继续背景音乐" : "暂停背景音乐"}
      onClick={sound.toggleMusic}
    >
      <Wave />
      <span>
        背景音乐 · {sound.mood} · {sound.track}
      </span>
      {sound.loading ? "载入中" : sound.paused ? "▶ 继续" : "Ⅱ"}
    </button>
  );
}
export function Sound({
  sound,
  mix,
  change,
  close,
}: {
  sound: ReturnType<typeof useSound>;
  mix: Mix;
  change: (v: Mix) => void;
  close: () => void;
}) {
  const [lists, set] = useState<SongList[]>([]);
  useEffect(() => {
    musicGet<SongList[]>("user/playlist").then(set, () => set([]));
  }, []);
  return (
    <aside className="of-book">
      <nav>
        <button onClick={close}>完成</button>
      </nav>
      <h1>声音</h1>
      <button className="of-primary" onClick={sound.blocked ? sound.toggleMusic : sound.unlock}>
        {sound.active && !sound.blocked ? "已开启声音 · " + sound.track : "轻点开始"}
      </button>
      <div className="of-group of-entry">
        {(
          [
            ["一键静音", "muted"],
            ["情绪音乐", "music"],
            ["环境音", "ambient"],
            ["自动朗读", "auto"],
            ["只读对白", "dialogue"],
          ] as const
        ).map(([name, k]) => (
          <label key={k} className="of-row">
            <input
              type="checkbox"
              checked={mix[k]}
              onChange={(e) => {
                sound.unlock();
                change({ ...mix, [k]: e.target.checked });
              }}
            />
            {name}
          </label>
        ))}
        {(
          [
            ["总音量", "master"],
            ["音乐", "bgm"],
            ["环境", "environment"],
            ["朗读", "voice"],
          ] as const
        ).map(([label, k]) => (
          <Volume
            key={k}
            label={label}
            value={mix[k]}
            change={(v) => change({ ...mix, [k]: v })}
            unlock={sound.unlock}
          />
        ))}
      </div>
      <h2>网易云歌单 · 跟随情绪</h2>
      {!lists.length && <small>登录网易云并开放歌单后可选择。当前使用内置纯音乐。</small>}
      {Object.entries(moods).map(([k, v]) => (
        <label className="of-row" key={k}>
          {v}
          <select
            value={mix.lists[k] || ""}
            onChange={(e) => change({ ...mix, lists: { ...mix.lists, [k]: e.target.value } })}
          >
            <option value="">内置纯音乐</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      ))}
    </aside>
  );
}
