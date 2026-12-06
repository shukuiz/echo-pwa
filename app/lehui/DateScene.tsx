import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import Image from "next/image";
import { ApiError } from "@/lib/api";
import type { LehuiSceneState } from "@/lib/lehui-types";
import { cleanDateText, lehuiApi, lehuiErrorMessage, lehuiReply, lehuiSceneOptions, sceneReply, type DateTurn, type RecordChat, type StoryTurn, type WorldDraft } from "@/lib/lehui";
import type { WindowModel } from "@/lib/window-model";
import { Entry, Icon, Topbar } from "./Parts";
import { RecordArt, SceneArt } from "./SceneArt";
import type { DateAudio } from "./useDateAudio";

const trainSpots = [
  { name: "车窗", x: 29, y: 34 },
  { name: "窗外灯光", x: 75, y: 48 },
  { name: "座位", x: 24, y: 76 },
  { name: "耳机", x: 75, y: 79 },
];
const trainArtSize = { width: 420, height: 480 };
type Size = { width: number; height: number };
type Point = { x: number; y: number };
const hotspotSize = 42;
type Spark = { id: number; x: number; y: number };
type Attempt = { text: string; hotspot: string };
const spotHintKey = "echo-lehui-spot-hint-v1";

function hotspotPositions(spots: Point[], art: Size, scene: Size, area: Size & { top: number; left: number }) {
  const scale = Math.max(scene.width / art.width, scene.height / art.height);
  const left = (scene.width - art.width * scale) / 2 - area.left;
  const top = (scene.height - art.height * scale) / 2 - area.top;
  const limit = (value: number, size: number) => {
    const margin = Math.min(size / 2, Math.max(size * .06, hotspotSize / 2));
    return Math.max(margin, Math.min(size - margin, value));
  };
  const placed: Point[] = [];
  for (const spot of spots) {
    const x = limit(left + art.width * scale * spot.x / 100, area.width);
    const y = limit(top + art.height * scale * spot.y / 100, area.height);
    const fits = (point: Point) => placed.every(other => Math.hypot(point.x - other.x, point.y - other.y) >= hotspotSize);
    let point = { x, y };
    if (!fits(point)) {
      // 裁切可能让几个点落在同一位置，沿边挪开一点，让每个点都能按到。
      const nearby = placed.flatMap(other => [
        { x, y: limit(other.y - hotspotSize, area.height) }, { x, y: limit(other.y + hotspotSize, area.height) },
        { x: limit(other.x - hotspotSize, area.width), y }, { x: limit(other.x + hotspotSize, area.width), y },
      ]);
      point = nearby.filter(fits).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0] || point;
    }
    placed.push(point);
  }
  return placed;
}

function Notes({ spark }: { spark: Spark }) {
  return <div className="particles" aria-hidden="true">
    {Array.from({ length: 15 }, (_, index) => {
      const angle = index * 2.39996, radius = 28 + (index * 43) % 76;
      const style = {
        "--left": `${spark.x}px`, "--top": `${spark.y}px`, "--size": `${index % 3 === 0 ? 17 : 3 + index % 4}px`,
        "--dx": `${Math.cos(angle) * radius}px`, "--dy": `${Math.sin(angle) * radius - 22}px`,
        "--turn": `${index * 23 - 110}deg`, "--life": `${630 + index * 32}ms`,
      } as CSSProperties;
      return <span key={index} className="spark" style={style}>{index % 3 === 0 ? <Icon name="note" /> : <i />}</span>;
    })}
  </div>;
}

function Dialogue({ text, entryId, audio, unavailable, streaming }: {
  text: string; entryId: string; audio: DateAudio; unavailable: () => void; streaming?: boolean;
}) {
  return <>{sceneReply(text).map((part, index) => {
    const line = part.text.replace(/^[「“]|[」”]$/g, "").trim();
    if (!part.spoken || !line) return <p key={index}>{part.text}</p>;
    if (streaming && !/[」”]$/.test(part.text)) return <p key={index} className="dialogue">{part.text}</p>;
    const id = `${entryId}-${index}`;
    const active = audio.speech?.id === id;
    return <button key={index} type="button" className="dialogue" aria-pressed={active}
      onClick={() => audio.voiceReady ? void audio.say(id, line) : unavailable()}>
      {part.text}{active && audio.speech?.playing && <Icon name="note" />}
    </button>;
  })}</>;
}

export default function DateScene({ world, worldId, train, model, who, audio, back }: {
  world: WorldDraft; worldId?: string; train: boolean; model?: WindowModel; who: string; audio: DateAudio; back: () => void;
}) {
  const [turns, setTurns] = useState<StoryTurn[]>([]);
  const [pending, setPending] = useState<StoryTurn>();
  const [choice, setChoice] = useState<string>();
  const [sceneState, setSceneState] = useState<LehuiSceneState>({ spots: world.spots });
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [pictureSize, setPictureSize] = useState<Size>();
  const [geometry, setGeometry] = useState<{ canvas: DOMRect; area: DOMRect }>();
  const [spark, setSpark] = useState<Spark>();
  const [sound, setSound] = useState(false);
  const [reading, setReading] = useState(false);
  const [voiceHint, setVoiceHint] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(!!worldId);
  // 回复中途断线（比如切后台）时，后端照样会写完存好；先去接回，接不回才报错。
  const [reconnecting, setReconnecting] = useState(false);
  const [failed, setFailed] = useState<Attempt>();
  const [spotHint, setSpotHint] = useState(false);
  const check = useRef<Attempt & { count: number; message: string }>();
  const story = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const hotspotArea = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);
  const request = useRef<AbortController>();
  const attemptedOptions = useRef(false);
  // 想选项时她也能先说话。Codex 一次只能跑一件事，撞上了就等选项想完再发这一句。
  const optionsDone = useRef<Promise<void>>();
  const optionPolls = useRef(0);
  const selectedModel = useRef(model);
  const [recovery, setRecovery] = useState(0);
  const sparkId = useRef(0);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { selectedModel.current = model; }, [model]);
  useEffect(() => {
    try { setSpotHint(!localStorage.getItem(spotHintKey)); } catch {}
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const saved = worldId ? await lehuiApi.story(worldId, controller.signal) : undefined;
        if (controller.signal.aborted || request.current) return;
        if (saved) {
          const { turns, busy, ...state } = saved;
          setTurns(turns);
          setSceneState(state);
          setRestoring(busy);
          if (busy) {
            timer = setTimeout(refresh, 1200);
            return;
          }
          const attempt = check.current;
          if (attempt) {
            check.current = undefined;
            setReconnecting(false);
            setPending(undefined);
            const last = turns.at(-1);
            if (!(turns.length > attempt.count && last?.text === attempt.text && last.reply)) {
              setError(attempt.message);
              setFailed({ text: attempt.text, hotspot: attempt.hotspot });
            }
          }
        }
        if (saved?.spotOptions || attemptedOptions.current || (!train && !world.imageId)) return;
        attemptedOptions.current = true;
        setLoadingOptions(true);
        let finish = () => {}, settled = false;
        optionsDone.current = new Promise<void>(resolve => { finish = resolve; });
        controller.signal.addEventListener("abort", () => {
          // 想到一半被打断（比如接回断线）时，下次再想一遍。
          if (!settled) attemptedOptions.current = false;
          finish();
        }, { once: true });
        const initial = await lehuiSceneOptions(worldId ? { worldId } : { draft: world },
          selectedModel.current, controller.signal).finally(() => {
            settled = true;
            finish();
            if (!controller.signal.aborted) optionsDone.current = undefined;
          });
        if (controller.signal.aborted) return;
        // 别处（比如上次没等完就退出）还在想这张唱片的选项：后端先回空的，过几秒再来拿。
        if (worldId && !initial.spotOptions && (train || initial.spots?.length) && optionPolls.current < 20) {
          optionPolls.current++;
          attemptedOptions.current = false;
          timer = setTimeout(refresh, 3000);
        }
        // 想选项期间她已经聊过一轮的话，那一轮带回的选项更新，别被旧的盖掉。
        setSceneState(current => (current.spotOptionsStoryCount ?? -1) > (initial.spotOptionsStoryCount ?? -1)
          ? { ...initial, spotOptions: current.spotOptions, spotOptionsStoryCount: current.spotOptionsStoryCount } : initial);
        if (!initial.spots?.length && !train && world.imageId) {
          setError("暂时没能从背景找到剧情点，可以先自己写个动作。");
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (worldId && cause instanceof ApiError && cause.status === 409) {
          setRestoring(true);
          timer = setTimeout(refresh, 1200);
          return;
        }
        setRestoring(false);
        const attempt = check.current;
        if (attempt) {
          check.current = undefined;
          setReconnecting(false);
          setPending(undefined);
          setError(attempt.message);
          setFailed({ text: attempt.text, hotspot: attempt.hotspot });
          return;
        }
        setError(lehuiErrorMessage(cause, "暂时拿不到行动选项，可以先自己写个动作。"));
      } finally {
        if (!controller.signal.aborted) setLoadingOptions(false);
      }
    };
    // Running after the effect is installed also avoids starting duplicate
    // preview requests if React cleans up the effect during mounting.
    void Promise.resolve().then(() => { if (!controller.signal.aborted) void refresh(); });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [worldId, world, train, recovery]);

  useLayoutEffect(() => {
    const canvas = scene.current, area = hotspotArea.current;
    if (!canvas || !area) return;
    const measure = () => setGeometry({ canvas: canvas.getBoundingClientRect(), area: area.getBoundingClientRect() });
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    observer.observe(area);
    const visual = window.visualViewport;
    let frame = 0;
    const scroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    visual?.addEventListener("scroll", scroll);
    measure();
    return () => {
      observer.disconnect();
      visual?.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  useLayoutEffect(() => {
    if (story.current && stickToEnd.current) story.current.scrollTop = story.current.scrollHeight;
  }, [turns, pending, restoring, reconnecting, error, reading]);

  // 键盘弹起、剧情区变矮时，原来在底部就继续贴着最新一句。
  useEffect(() => {
    const node = story.current;
    if (!node) return;
    const observer = new ResizeObserver(() => { if (stickToEnd.current) node.scrollTop = node.scrollHeight; });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function sceneContext(): Pick<DateTurn, "worldId" | "draft" | "recent"> {
    if (worldId) return { worldId };
    const recent = turns.slice(-6).flatMap<RecordChat>(turn => [
      { role: "user", text: turn.hotspot ? `（热点：${turn.hotspot}）${turn.text}` : turn.text },
      { role: "echo", text: turn.reply },
    ]);
    return { draft: { ...world, spots: sceneState.spots }, recent };
  }

  function pickSpot(event: MouseEvent<HTMLButtonElement>, name: string) {
    const bounds = scene.current?.getBoundingClientRect();
    const button = event.currentTarget.getBoundingClientRect();
    if (bounds) setSpark({
      id: ++sparkId.current,
      x: (event.detail ? event.clientX : button.left + button.width / 2) - bounds.left,
      y: (event.detail ? event.clientY : button.top + button.height / 2) - bounds.top,
    });
    setChoice(current => current === name ? undefined : name);
    if (spotHint) {
      setSpotHint(false);
      try { localStorage.setItem(spotHintKey, "1"); } catch {}
    }
  }

  const busy = !!pending || restoring || reconnecting;

  async function send(text: string, hotspot = choice || "", fromInput = false) {
    const value = text.trim();
    if (!value || request.current || busy) return;
    const controller = new AbortController();
    request.current = controller;
    const turn = { text: value, hotspot, reply: "", at: Date.now() };
    if (fromInput) setInput("");
    setError("");
    setFailed(undefined);
    stickToEnd.current = true;
    setPending(turn);
    try {
      const attempt = () => lehuiReply({ ...sceneContext(), mode: worldId ? "date" : "preview", text: value, hotspot }, model, controller.signal,
        reply => setPending({ ...turn, reply }),
        state => { if (!controller.signal.aborted) setSceneState(current => ({ ...current, ...state })); });
      let reply: string;
      try { reply = await attempt(); }
      catch (cause) {
        const waiting = optionsDone.current;
        if (!waiting || !(cause instanceof ApiError) || cause.status !== 409) throw cause;
        await waiting;
        if (controller.signal.aborted) return;
        reply = await attempt();
      }
      if (controller.signal.aborted) return;
      setTurns(history => [...history, { ...turn, reply }]);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = lehuiErrorMessage(cause, "这句没发出去");
      if (worldId) {
        check.current = { text: value, hotspot, count: turns.length, message };
        setReconnecting(true);
        setRecovery(attempt => attempt + 1);
      } else {
        setError(message);
        setFailed({ text: value, hotspot });
      }
    } finally {
      // 接回期间保留已经收到的半句，等确认存好再换成正式的剧情。
      if (!controller.signal.aborted && !check.current) setPending(undefined);
      if (request.current === controller) request.current = undefined;
    }
  }

  const playing = ["song", "ambience", "loading"].includes(audio.status);
  let musicNote = "单曲循环";
  if (audio.status === "loading") musicNote = "正在载入背景音乐…";
  else if (audio.blocked && audio.status === "paused") musicNote = "没出声？点右边的播放键";
  else if (audio.fallback) musicNote = "网易云暂不可播 · 内置氛围音乐";
  else if (!audio.song) musicNote = "内置氛围音乐 · 单曲循环";
  else if (audio.status === "paused") musicNote = "已暂停 · 单曲循环";

  const spots = train && !world.imageId ? trainSpots : sceneState.spots || [];
  const artSize = world.imageId ? pictureSize : trainArtSize;
  const positions = artSize && geometry ? hotspotPositions(spots, artSize, geometry.canvas, {
    width: geometry.area.width, height: geometry.area.height,
    top: geometry.area.top - geometry.canvas.top, left: geometry.area.left - geometry.canvas.left,
  }) : undefined;
  const optionSpot = choice ?? spots.find(spot => sceneState.spotOptions?.[spot.name]?.length)?.name;
  const options = [...new Set((optionSpot ? sceneState.spotOptions?.[optionSpot] || [] : []).map(cleanDateText).filter(Boolean))];
  const showVoiceHint = () => setVoiceHint(true);

  return <section className="screen date" aria-label="约会现场" data-reading={reading || undefined}>
    <div className="scene" ref={scene}>
      {world.imageId ? <Image className="date-picture" alt="" src={lehuiApi.image(world.imageId)} fill unoptimized
        onLoad={event => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth && naturalHeight) setPictureSize({ width: naturalWidth, height: naturalHeight });
        }} /> : <SceneArt animated />}
      {spark && <Notes key={spark.id} spark={spark} />}
    </div>
    <div className="date-view">
      <div className="date-shade" aria-hidden="true" />
      <Topbar title={world.name} back={back} dark right={!worldId && <span className="preview-tag">试听</span>} />
      <div className="hotspots" ref={hotspotArea} hidden={reading}>
        {artSize && spots.map((spot, index) => <button key={spot.name} className="hotspot" type="button"
          style={{
            left: positions?.[index].x ?? `${spot.x}%`, top: positions?.[index].y ?? `${spot.y}%`,
            "--delay": `${index * .29}s`,
          } as CSSProperties}
          aria-label={spot.name} aria-expanded={choice === spot.name}
          onClick={event => pickSpot(event, spot.name)} />)}
      </div>
      <button className="date-reader-toggle" type="button" aria-label={reading ? "收起整屏阅读" : "放大正文"}
        aria-expanded={reading} aria-controls="lehui-date-story" onClick={() => setReading(value => !value)}>
        <Icon name={reading ? "shrink" : "expand"} />
      </button>
      <div className="date-overlay">
        <div className="story" id="lehui-date-story" tabIndex={0} ref={story} onScroll={event => {
          const node = event.currentTarget;
          stickToEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 36;
        }} aria-label="约会剧情">
          <div className="story-copy">
            {reconnecting ? <p className="feedback" role="status">连接晃了一下，正在接回…</p>
              : restoring && <p className="feedback" role="status">正在接回上次的约会…</p>}
            {spotHint && spots.length > 0 && !restoring && !reading && <p className="spot-hint">点画面里的亮点，看看能做什么</p>}
            {loadingOptions && <p className="feedback" role="status">正在想可以做些什么…</p>}
            {!restoring && !turns.length && <div className="story-entry">
              <Dialogue text={train ? "他往窗边挪了挪，拍了拍旁边的座位。\n「这边。耳机线没那么长。」" : world.intro || world.description}
                entryId="intro" audio={audio} unavailable={showVoiceHint} />
            </div>}
            {(pending ? [...turns, pending] : turns).map((turn, index) => <div key={`${turn.at}-${index}`} className="story-entry">
              <p className="self">{cleanDateText(turn.text)}</p>
              {turn.reply ? <Dialogue text={turn.reply} entryId={`${turn.at}-${index}`} streaming={turn === pending}
                audio={audio} unavailable={showVoiceHint} /> : <p role="status">{who}正在想…</p>}
            </div>)}
          </div>
        </div>
        <div className="date-composer">
          {voiceHint && !audio.voiceReady && <small className="voice-hint" role="status">到「设置 → 语音」接通 MiniMax 后，就能听台词</small>}
          {error && <div className={`date-error${failed ? " retry" : ""}`} role="alert">
            <p>{error}</p>
            {failed && <button type="button" disabled={busy} onClick={() => void send(failed.text, failed.hotspot)}>再试一次</button>}
          </div>}
          {options.length > 0 ? <div className="date-options" aria-label="可选行动">{options.map(option =>
            <button key={option} type="button" disabled={busy} onClick={() => void send(option, optionSpot)}>{option}</button>)}</div>
            : choice && !restoring && !loadingOptions && <p className="action-status">可以先自己写个动作。</p>}
          <div className="date-dock">
            <div className="player">
              <div className="player-art"><RecordArt world={world} /></div>
              <div className="song-info"><strong>{audio.song?.name || world.song?.name || world.name}</strong><small>{musicNote}</small></div>
              <Icon className="loop" name="loop" />
              <button className="circle" aria-label="声音" aria-expanded={sound} onClick={() => { audio.unlock(); setSound(!sound); }}><Icon name="sliders" /></button>
              <button className="circle play" aria-label={playing ? "暂停背景音乐" : "播放背景音乐"} onClick={() => audio.toggle(world, train)}><Icon name={playing ? "pause" : "play"} /></button>
            </div>
            <Entry value={input} onChange={setInput} submit={() => void send(input, undefined, true)} placeholder="或者自己说…" label={`和${who}说句话，或做个动作`} disabled={busy} />
          </div>
          {sound && <div className="sound">
            <h2>声音</h2>
            <label><span>背景音乐</span><input type="range" min="0" max="100" value={audio.musicVolume} onChange={event => audio.setMusicVolume(event.target.valueAsNumber)} /><output>{audio.musicVolume}%</output></label>
            <label><span>人声</span><input type="range" min="0" max="100" value={audio.voiceVolume} onChange={event => audio.setVoiceVolume(event.target.valueAsNumber)} /><output>{audio.voiceVolume}%</output></label>
          </div>}
        </div>
      </div>
    </div>
  </section>;
}
