import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { actionOptions, lehuiApi, lehuiReply, sceneReply, type LehuiTurn, type RecordChat, type StoryTurn, type WorldDraft } from "@/lib/lehui";
import type { WindowModel } from "@/lib/window-model";
import { Entry, Icon, Topbar } from "./Parts";
import { RecordArt, SceneArt } from "./SceneArt";
import type { DateAudio } from "./useDateAudio";

const trainSpots = [
  { name: "车窗", x: 29, y: 34, fallback: ["在玻璃上画个圈", "听一会儿雨声"] },
  { name: "窗外灯光", x: 75, y: 48, fallback: ["一起数还亮着的窗", "指给他看最亮的一盏"] },
  { name: "座位", x: 24, y: 76, fallback: ["挨着他坐下", "把外套放在中间"] },
  { name: "耳机", x: 75, y: 79, fallback: ["分他一只耳机", "把耳机线绕好"] },
];
const customSpots = [
  { name: "远处", x: 30, y: 36, fallback: ["问他刚才在看什么", "一起看一会儿"] },
  { name: "身边", x: 72, y: 68, fallback: ["往他身边靠一点", "问他想不想换个地方坐"] },
  { name: "此刻的声音", x: 30, y: 73, fallback: ["安静听一会儿", "聊聊正在听的歌"] },
];
type Spot = typeof trainSpots[number];
type Choice = { spot: Spot; options: readonly string[] | null };
type Spark = { id: number; x: number; y: number };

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

function Dialogue({ text }: { text: string }) {
  return <>{sceneReply(text).map((part, index) =>
    <p key={index} className={part.spoken ? "dialogue" : undefined}>{part.text}</p>)}</>;
}

export default function DateScene({ world, worldId, train, model, audio, back }: {
  world: WorldDraft; worldId?: string; train: boolean; model?: WindowModel; audio: DateAudio; back: () => void;
}) {
  const [turns, setTurns] = useState<StoryTurn[]>([]);
  const [pending, setPending] = useState<StoryTurn>();
  const [choice, setChoice] = useState<Choice>();
  const [spark, setSpark] = useState<Spark>();
  const [sound, setSound] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(!!worldId);
  const story = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);
  const request = useRef<AbortController>();
  const optionsRequest = useRef<AbortController>();
  const [recovery, setRecovery] = useState(0);
  const sparkId = useRef(0);

  useEffect(() => () => { request.current?.abort(); optionsRequest.current?.abort(); }, []);

  useEffect(() => {
    if (!worldId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const saved = await lehuiApi.story(worldId, controller.signal);
        if (controller.signal.aborted) return;
        if (!request.current) {
          setTurns(saved.turns);
          setRestoring(saved.busy);
        }
        if (saved.busy) timer = setTimeout(refresh, 1200);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "读取上次剧情失败");
        setRestoring(false);
      }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [worldId, recovery]);

  useLayoutEffect(() => {
    if (story.current && stickToEnd.current) story.current.scrollTop = story.current.scrollHeight;
  }, [turns, pending, restoring]);

  function sceneContext(): Pick<LehuiTurn, "worldId" | "draft" | "recent"> {
    if (worldId) return { worldId };
    const recent = turns.slice(-6).flatMap<RecordChat>(turn => [
      { role: "user", text: turn.hotspot ? `（热点：${turn.hotspot}）${turn.text}` : turn.text },
      { role: "echo", text: turn.reply },
    ]);
    return { draft: world, recent };
  }

  function closeChoice() {
    optionsRequest.current?.abort();
    optionsRequest.current = undefined;
    setChoice(undefined);
  }

  async function pickSpot(event: MouseEvent<HTMLButtonElement>, spot: Spot) {
    if (pending || restoring) return;
    const bounds = scene.current?.getBoundingClientRect();
    if (bounds) setSpark({
      id: ++sparkId.current,
      x: event.detail ? event.clientX - bounds.left : bounds.width * spot.x / 100,
      y: event.detail ? event.clientY - bounds.top : bounds.height * spot.y / 100,
    });
    closeChoice();
    const controller = new AbortController();
    optionsRequest.current = controller;
    setChoice({ spot, options: null });
    const timeout = setTimeout(() => {
      if (optionsRequest.current !== controller) return;
      controller.abort();
      optionsRequest.current = undefined;
      setChoice({ spot, options: spot.fallback });
    }, 9000);
    try {
      const output = await lehuiReply({ ...sceneContext(), mode: "options", hotspot: spot.name }, model, controller.signal, () => {});
      if (optionsRequest.current === controller) setChoice({ spot, options: actionOptions(output, spot.fallback) });
    } catch {
      if (optionsRequest.current === controller) setChoice({ spot, options: spot.fallback });
    } finally {
      clearTimeout(timeout);
      if (optionsRequest.current === controller) optionsRequest.current = undefined;
    }
  }

  async function send(text: string, hotspot = choice?.spot.name || "", fromInput = false) {
    const value = text.trim();
    if (!value || request.current || restoring) return;
    closeChoice();
    audio.unlock();
    audio.stopVoice();
    const controller = new AbortController();
    request.current = controller;
    const turn = { text: value, hotspot, reply: "", at: Date.now() };
    if (fromInput) setInput("");
    setError("");
    stickToEnd.current = true;
    setPending(turn);
    try {
      const reply = await lehuiReply({ ...sceneContext(), mode: worldId ? "date" : "preview", text: value, hotspot }, model, controller.signal,
        reply => setPending({ ...turn, reply }));
      if (controller.signal.aborted) return;
      setTurns(history => [...history, { ...turn, reply }]);
      const speech = sceneReply(reply).filter(part => part.spoken).map(part => part.text.replace(/^[「“]|[」”]$/g, "")).join("\n");
      void audio.say(speech);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "这句没发出去");
      if (worldId) setRecovery(attempt => attempt + 1);
      if (fromInput) setInput(current => current || value);
    } finally {
      if (!controller.signal.aborted) setPending(undefined);
      if (request.current === controller) request.current = undefined;
    }
  }

  const playing = ["song", "ambience", "loading"].includes(audio.status);
  let musicNote = "单曲循环";
  if (audio.status === "loading") musicNote = "正在载入背景音乐…";
  else if (audio.fallback) musicNote = "网易云暂不可播 · 内置氛围音乐";
  else if (!audio.song) musicNote = "内置氛围音乐 · 单曲循环";
  else if (audio.status === "paused") musicNote = "已暂停 · 单曲循环";

  return <section className="screen date" aria-label="约会现场">
    <Topbar title={world.name} back={back} dark right={!worldId && <span className="preview-tag">试听</span>} />
    <div className="scene" ref={scene}>
      <SceneArt imageId={world.imageId} animated /><div className="scene-shade" />
      <div className="hotspots">{(train && !world.imageId ? trainSpots : customSpots).map((spot, index) =>
        <button key={spot.name} className="hotspot" type="button" disabled={!!pending || restoring}
          style={{ left: `${spot.x}%`, top: `${spot.y}%`, "--delay": `${index * .29}s` } as CSSProperties}
          aria-label={spot.name} aria-expanded={choice?.spot.name === spot.name}
          onClick={event => void pickSpot(event, spot)} />)}</div>
      {spark && <Notes key={spark.id} spark={spark} />}
      {choice && <div className="actions">
        <div className="actions-head"><strong>{choice.spot.name}</strong><button aria-label="收起行动选项" onClick={closeChoice}><Icon name="close" /></button></div>
        {choice.options ? <div className="action-list">{choice.options.map(option =>
          <button key={option} onClick={() => void send(option, choice.spot.name)}>{option}</button>)}</div> :
          <p className="action-status" role="status">正在想可以做些什么…</p>}
      </div>}
    </div>

    <div className="story" ref={story} onScroll={event => {
      const node = event.currentTarget;
      stickToEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 36;
    }} aria-label="约会剧情">
      {restoring && <p className="feedback" role="status">正在接回上次的约会…</p>}
      {!restoring && !turns.length && <div className="story-entry">
        {train ? <Dialogue text={"他往窗边挪了挪，拍了拍旁边的座位。\n「这边。耳机线没那么长。」"} /> : <p>{world.intro || world.description}</p>}
      </div>}
      {(pending ? [...turns, pending] : turns).map((turn, index) => <div key={`${turn.at}-${index}`} className="story-entry">
        <p className="self">{turn.text}</p>
        {turn.reply ? <Dialogue text={turn.reply} /> : <p role="status">他正在想…</p>}
      </div>)}
    </div>
    <div className="date-controls">
      {error && <p className="feedback" role="alert">{error}</p>}
      <div className="player">
        <div className="player-art"><RecordArt world={world} /></div>
        <div className="song-info"><strong>{audio.song?.name || world.song?.name || world.name}</strong><small>{musicNote}</small></div>
        <Icon className="loop" name="loop" />
        <button className="circle" aria-label="声音" aria-expanded={sound} onClick={() => setSound(!sound)}><Icon name="sliders" /></button>
        <button className="circle play" aria-label={playing ? "暂停背景音乐" : "播放背景音乐"} onClick={() => audio.toggle(world, train)}><Icon name={playing ? "pause" : "play"} /></button>
      </div>
      {sound && <div className="sound">
        <h2>声音</h2>
        <label><span>背景音乐</span><input type="range" min="0" max="100" value={audio.musicVolume} onChange={event => audio.setMusicVolume(event.target.valueAsNumber)} /><output>{audio.musicVolume}%</output></label>
        <label><span>人声</span><input type="range" min="0" max="100" value={audio.voiceVolume} onChange={event => audio.setVoiceVolume(event.target.valueAsNumber)} /><output>{audio.voiceVolume}%</output></label>
        {!audio.voiceReady && <small>在 Echo 设置 → 语音接通 MiniMax 后朗读他的台词</small>}
      </div>}
      <Entry value={input} onChange={setInput} submit={() => void send(input, undefined, true)} placeholder="说句话，或做个动作" disabled={!!pending || restoring} />
    </div>
  </section>;
}
