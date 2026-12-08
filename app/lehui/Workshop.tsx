import { useEffect, useRef, useState, type FormEvent } from "react";
import { lehuiApi, lehuiErrorMessage, lehuiReply, workshopReady, workshopVisible, type World, type WorldDraft } from "@/lib/lehui";
import type { WorkshopChange, WorkshopDraft, WorkshopField } from "@/lib/lehui-types";
import type { WindowModel } from "@/lib/window-model";
import { charNameOf, useStore } from "@/lib/store";
import { Icon } from "./Parts";
import { LehuiImage } from "./LehuiImage";
import { developing, ImageCard, MusicSheet, PlotSpots, SongCard, Vinyl, WorkshopSheet } from "./WorkshopCards";

const fieldLabels = { name: "世界", intro: "引言", description: "场景" };
const limits = { name: 60, intro: 600, description: 2500 };
const sides = [["name", "song", "intro"], ["description", "imageId"]] as const;
const labels = { ...fieldLabels, song: "歌曲", imageId: "背景" };

type Panel = "song" | "imageId" | WorkshopField;
const optional = new Set<Panel>(["song", "imageId", "intro"]);

function fieldValue(world: WorldDraft | undefined, field: Panel) {
  if (field === "song") return world?.song ? `${world.song.name} · 单曲循环` : "";
  return world?.[field] || "";
}

function Check({ checked }: { checked: boolean }) {
  return <span className={`work-check${checked ? " checked" : ""}`} aria-hidden="true">
    {checked && <Icon name="check" />}
  </span>;
}

function RecordList({ world, count, expanded, toggle, edit }: {
  world?: WorldDraft; count: number; expanded: boolean; toggle: () => void; edit: (field: Panel) => void;
}) {
  return <section className={`work-list${expanded ? " expanded" : ""}`} aria-label="唱片清单">
    <button className="work-list-toggle" type="button" aria-expanded={expanded} aria-controls="work-record-sides" onClick={toggle}>
      {!expanded && <Check checked={count > 0} />}
      <span>这张唱片 · {count}/5 已定</span>
      {expanded ? <span>收起</span> : <Icon name="down" />}
    </button>
    <div id="work-record-sides" hidden={!expanded || !world}>
      {sides.map((side, index) => <div key={index}>
        <p className="work-side">SIDE {index === 0 ? "A" : "B"}</p>
        {side.map(field => <button key={field} className="work-list-item" type="button" onClick={() => edit(field)}>
          <Check checked={!!world?.[field]} />
          <span>{labels[field]}</span>
          {field === "imageId" && world?.imageId
            ? <span className="work-list-image"><i style={{ backgroundImage: `url("${lehuiApi.image(world.imageId)}")` }} />已选</span>
            : <span className={!world?.[field] ? "empty" : ""}>{fieldValue(world, field) || (optional.has(field) ? "可选，没有就用默认的" : "还在想…")}</span>}
        </button>)}
      </div>)}
    </div>
  </section>;
}

export default function Workshop({ worldId, model, hidden, back, preview, publish }: {
  worldId: string; model?: WindowModel; hidden: boolean;
  back: () => void; preview: (draft: WorldDraft, train: boolean) => void; publish: (world: World) => void;
}) {
  const [draft, setDraft] = useState<WorkshopDraft>();
  const [input, setInput] = useState("");
  const [sending, setSending] = useState("");
  // 回复一边写一边显示成临时气泡，写完再换成后端存好的草稿。
  const [streaming, setStreaming] = useState("");
  const [task, setTask] = useState<"load" | "chat" | "change" | "save" | undefined>("load");
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [editValue, setEditValue] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const lifecycle = useRef<AbortController>();
  const working = useRef(true);
  const selectedModel = useRef(model);
  const conversation = useRef<HTMLDivElement>(null);
  const latestImageCard = useRef<HTMLElement | null>(null);
  const world = draft?.world;
  const messages = draft?.messages;
  const count = draft?.count || 0;
  const latestImage = [...(messages || [])].reverse().find(row => row.type === "image" && row.scene === world?.description);
  const image = latestImage?.type === "image" ? latestImage : undefined;
  const activeImage = messages?.some(row => row.type === "image" && developing(row));
  const locked = !!task || !!draft?.busy;
  const opening = !messages?.some(row => row.type !== "text" || row.role === "user") && count === 0;
  const [heightKey, setHeightKey] = useState(0);
  const [savedPrompt, setSavedPrompt] = useState<{ id: string; text: string }>();

  useEffect(() => { selectedModel.current = model; }, [model]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => setHeightKey(viewport.height);
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    lifecycle.current = controller;
    setTask("load");
    working.current = true;
    lehuiApi.workshop(worldId, signal).then(async initial => {
      if (signal.aborted) return;
      setDraft(initial);
      if (initial.messages.length || initial.busy) return;
      setTask("chat");
      try {
        await lehuiReply({ mode: "workshop", workshopId: worldId, opening: true }, selectedModel.current, signal,
          text => { if (!signal.aborted) setStreaming(workshopVisible(text)); });
      } catch {
        // The backend saves a short greeting when the selected model is unavailable.
      }
      if (!signal.aborted) {
        setDraft(await lehuiApi.workshop(worldId, signal).finally(() => setStreaming("")));
      }
    }).catch(cause => {
      if (!signal.aborted) setError(lehuiErrorMessage(cause, "暂时打不开唱片工坊"));
    }).finally(() => {
      if (signal.aborted) return;
      working.current = false;
      setTask(undefined);
    });
    return () => controller.abort();
  }, [worldId, loadAttempt]);

  useEffect(() => {
    if (task || hidden || (!draft?.busy && !activeImage)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        const next = await lehuiApi.workshop(worldId, controller.signal);
        if (!controller.signal.aborted && !working.current) setDraft(next);
      } catch {
        if (!controller.signal.aborted) timer = setTimeout(update, 2500);
      }
    };
    timer = setTimeout(update, 1200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [activeImage, draft, hidden, task, worldId]);

  const selectedImageId = world?.imageId;
  useEffect(() => {
    if (panel !== "imageId" || !selectedImageId) return;
    const controller = new AbortController();
    lehuiApi.imagePrompt(selectedImageId, controller.signal).then(result => {
      if (!controller.signal.aborted) setSavedPrompt({ id: selectedImageId, text: result.prompt });
    }).catch(() => {});
    return () => controller.abort();
  }, [panel, selectedImageId]);

  const lastMessage = messages?.at(-1);
  const scrollKey = lastMessage?.type === "image" ? `${lastMessage.id}-${lastMessage.status}` : lastMessage?.id;
  useEffect(() => {
    const log = conversation.current;
    if (!hidden && log) log.scrollTop = log.scrollHeight;
  }, [scrollKey, sending, streaming, task, hidden, heightKey]);

  async function work(kind: "chat" | "change" | "save", action: (signal: AbortSignal) => Promise<void>) {
    const signal = lifecycle.current?.signal;
    if (!signal || signal.aborted || working.current || draft?.busy) return;
    working.current = true;
    setError("");
    setTask(kind);
    try { await action(signal); }
    catch (cause) {
      if (!signal.aborted) setError(lehuiErrorMessage(cause, "这一步没完成，请重试"));
    } finally {
      if (!signal.aborted) {
        working.current = false;
        setTask(undefined);
      }
    }
  }

  async function reply(signal: AbortSignal, text?: string) {
    try {
      await lehuiReply({ mode: "workshop", workshopId: worldId, text }, selectedModel.current, signal,
        value => { if (!signal.aborted) setStreaming(workshopVisible(value)); });
    } catch (cause) {
      if (!signal.aborted) {
        const next = await lehuiApi.workshop(worldId, signal).catch(() => undefined);
        setStreaming("");
        if (next) setDraft(next);
        if (text && !next?.messages.slice(messages?.length || 0).some(row => row.type === "text" && row.role === "user" && row.text === text)) {
          setInput(value => value || text);
        }
      }
      throw cause;
    }
    if (!signal.aborted) setDraft(await lehuiApi.workshop(worldId, signal).finally(() => setStreaming("")));
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    void work("chat", async signal => {
      setInput("");
      setSending(text);
      try { await reply(signal, text); }
      finally { if (!signal.aborted) setSending(""); }
    });
  }

  function change(action: WorkshopChange) {
    void work("change", async signal => {
      const next = await lehuiApi.changeWorkshop(worldId, action, selectedModel.current, signal);
      if (signal.aborted) return;
      setDraft(next);
      setPanel(undefined);
      if (action.action === "song" && next.count < 5) {
        setTask("chat");
        await reply(signal);
      }
    });
  }

  function edit(field: Panel) {
    setError("");
    setPanel(field);
    if (field !== "song" && field !== "imageId") setEditValue(world?.[field] || "");
  }

  const { settings } = useStore();
  const who = charNameOf(settings);
  const dismiss = () => { setPanel(undefined); setError(""); };
  const draw = () => change({ action: "image" });

  return <section className="screen workshop" aria-label="唱片工坊" hidden={hidden}>
    <header className="work-top">
      <button type="button" className="work-back" aria-label="返回" onClick={back}><Icon name="back" /></button>
      <Vinyl className="work-header-disc" sticker={world?.imageId ? lehuiApi.image(world.imageId) : undefined} />
      <div className="work-title"><h1>{world?.name || "唱片工坊"}</h1>
        <span>{worldId === "new" ? "新唱片" : "编辑中"} · {count}/5 已定</span></div>
      <span className="work-memory"><Icon name="private" />不进记忆</span>
    </header>
    <RecordList world={world} count={count} expanded={expanded} toggle={() => setExpanded(value => !value)} edit={edit} />
    <div ref={conversation} className={`work-log${opening && !expanded ? " opening" : ""}`}
      role="log" aria-label="唱片工坊对话">
      {messages?.map((row, index) => {
        if (row.type === "song") return <SongCard key={row.id} song={row.song} />;
        if (row.type === "image") {
          const active = latestImage?.id === row.id;
          return <ImageCard key={row.id} image={row} active={active} locked={locked}
            selected={row.status === "done" && row.imageId === world?.imageId} draw={draw}
            cardRef={active ? node => { latestImageCard.current = node; } : undefined}
            accept={() => change({ action: "accept", cardId: row.id })} />;
        }
        const prior = messages[index - 1];
        const label = prior?.type !== "text" || prior.role !== "echo";
        return <div className={`work-turn ${row.role}`} key={row.id}>
          {row.role === "echo" && label && <span className="work-who">{who}</span>}
          <p className="work-bubble">{row.text}</p>
        </div>;
      })}
      {sending && <div className="work-turn user"><p className="work-bubble">{sending}</p></div>}
      {streaming && <div className="work-turn echo work-streaming">
        {(lastMessage?.type !== "text" || lastMessage.role !== "echo" || !!sending) && <span className="work-who">{who}</span>}
        {streaming.split(/\n+/).map(line => line.trim()).filter(Boolean).map((line, index) =>
          <p key={index} className="work-bubble">{line}</p>)}
      </div>}
      {!streaming && (task === "chat" || draft?.busy) && <span className="work-typing" role="status" aria-label={`${who}正在想`}><i /><i /><i /></span>}
      {task === "load" && <p className="work-sheet-note" role="status">正在打开唱片工坊…</p>}
    </div>
    {error && !panel && <p className="work-error" role="alert">{error}
      {!draft && !task && <button type="button" onClick={() => { setError(""); setLoadAttempt(value => value + 1); }}>重试</button>}
    </p>}
    {draft?.canRetry && !locked && <div className="work-retry">
      <button type="button" onClick={() => void work("chat", reply)}>让{who}再回一次</button>
    </div>}
    <div className="work-bottom">
      {workshopReady(world) && world && count < 5 && <p className="work-optional">歌和背景可以先空着：没歌就放内置氛围音乐，没图就用默认画面</p>}
      {workshopReady(world) && world && <div className="work-finish">
        <button type="button" className="outline" disabled={locked} onClick={() => preview(world, worldId === "last-train")}>
          <Icon name="play" />试听约会
        </button>
        <button type="button" className="solid" disabled={locked} onClick={() => void work("save", async signal => {
          const saved = await lehuiApi.publishWorkshop(worldId, signal);
          if (!signal.aborted) publish(saved);
        })}><Icon name="shelf" />{task === "save" ? "正在保存…" : "放上唱片架"}</button>
      </div>}
      <form className="work-composer" onSubmit={send}>
        <button type="button" className={`work-round${world?.song ? "" : " labeled"}`} aria-label={`放一首歌给${who}`} disabled={!draft || locked}
          onClick={() => edit("song")}><Icon name="needle" />{!world?.song && <span aria-hidden="true">放首歌</span>}</button>
        <input aria-label={`和${who}一起想想…`} placeholder={`和${who}一起想想…`} value={input} maxLength={2500}
          enterKeyHint="send" onChange={event => setInput(event.target.value)} />
        <button type="submit" className="work-round work-send" aria-label="发送" disabled={!draft || locked || !input.trim()}><Icon name="up" /></button>
      </form>
    </div>
    {panel === "song" && <MusicSheet who={who} dismiss={dismiss} locked={locked} error={error}
      shareSong={song => change({ action: "song", ...song })} />}
    {panel === "imageId" && <WorkshopSheet title="背景" dismiss={dismiss}>
      {world?.imageId && <div className="work-selected-image">
        <LehuiImage imageId={world.imageId} alt="已选乐会背景" />
      </div>}
      {!world?.imageId && messages?.some(row => row.type === "image" && row.status === "done") &&
        <p className="work-sheet-note">可以回到工坊对话，从以前的图卡片里重新选一张。</p>}
      <PlotSpots spots={world?.spots} />
      {savedPrompt?.id === selectedImageId && savedPrompt?.text && <details className="work-prompt">
        <summary>查看这张图的提示词</summary>
        <p>{savedPrompt.text}</p>
      </details>}
      {!world?.description && <p className="work-sheet-note">先定下场景，就可以画背景了。</p>}
      {error && <p className="work-error" role="alert">{error}</p>}
      <div className="work-image-actions">
        {world?.imageId && <button type="button" className="outline" disabled={locked} onClick={() => change({ action: "clear-image" })}>取消选用</button>}
        {latestImage && <button type="button" className="outline" onClick={() => {
          dismiss();
          requestAnimationFrame(() => latestImageCard.current?.scrollIntoView({ block: "nearest" }));
        }}>看图卡片</button>}
        <button type="button" className="solid" disabled={locked || !world?.description || !!(image && developing(image))}
          onClick={draw}>{world?.imageId || latestImage ? "换一张" : "画一张"}</button>
      </div>
    </WorkshopSheet>}
    {panel && panel !== "song" && panel !== "imageId" && <WorkshopSheet title={fieldLabels[panel]} dismiss={dismiss}>
      <form className="work-edit" onSubmit={event => { event.preventDefault(); change({ action: "field", field: panel, value: editValue }); }}>
        <textarea aria-label={fieldLabels[panel]} value={editValue} onChange={event => setEditValue(event.target.value)}
          maxLength={limits[panel]} rows={panel === "name" ? 1 : 3} />
        {error && <p className="work-error" role="alert">{error}</p>}
        <button type="submit" className="solid" disabled={locked}>保存</button>
      </form>
    </WorkshopSheet>}
  </section>;
}
