import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { lehuiApi, lehuiReply, type RecordChat, type World, type WorldDraft } from "@/lib/lehui";
import type { ImageProgress } from "@/lib/lehui-types";
import type { WindowModel } from "@/lib/window-model";
import { Entry, Icon, Topbar } from "./Parts";
import { RecordArt, SceneArt } from "./SceneArt";

const blank: WorldDraft = { name: "", intro: "", description: "", song: null, imageId: "" };

function imageStatus(progress?: ImageProgress) {
  if (progress?.status === "queued") return "排队中…";
  if (progress?.status === "drawing") return progress.channel === "codex" ? "正在画，大约一两分钟" : "正在画背景…";
  return "正在写提示词…";
}

export default function Workshop({ worlds, model, hidden, back, preview, publish }: {
  worlds: World[]; model?: WindowModel; hidden: boolean;
  back: () => void; preview: (draft: WorldDraft, train: boolean) => void; publish: (world: World) => void;
}) {
  const [editing, setEditing] = useState<World>();
  const [draft, setDraft] = useState<WorldDraft>(blank);
  const [share, setShare] = useState("");
  const [candidate, setCandidate] = useState("");
  const [imagePrompt, setImagePrompt] = useState<{ imageId: string; prompt: string }>();
  const [progress, setProgress] = useState<ImageProgress>();
  const [messages, setMessages] = useState<RecordChat[]>([]);
  const [incoming, setIncoming] = useState("");
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [task, setTask] = useState<"song" | "image" | "save" | "chat">();
  const conversation = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController>();
  const imageId = candidate || draft.imageId;
  const prompt = imagePrompt?.imageId === imageId ? imagePrompt.prompt : "";

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight;
  }, [messages, incoming]);
  useEffect(() => {
    if (!imageId || imagePrompt?.imageId === imageId) return;
    const controller = new AbortController();
    lehuiApi.imagePrompt(imageId, controller.signal).then(({ prompt }) => {
      if (!controller.signal.aborted) setImagePrompt({ imageId, prompt });
    }).catch(() => {});
    return () => controller.abort();
  }, [imageId, imagePrompt?.imageId]);

  function select(world?: World) {
    setEditing(world);
    setDraft(world || blank);
    setShare("");
    setCandidate("");
    setImagePrompt(undefined);
    setMessages([]);
    setInput("");
    setError("");
  }

  async function work(kind: NonNullable<typeof task>, action: () => Promise<void>) {
    if (task) return;
    setError("");
    setTask(kind);
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "这一步没完成，请重试"); }
    finally { setTask(undefined); }
  }

  function resolveSong(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!share.trim()) return;
    void work("song", async () => {
      const song = await lehuiApi.song(share);
      setDraft(current => ({ ...current, song }));
      setShare("");
    });
  }

  function generate() {
    void work("image", async () => {
      const controller = new AbortController();
      request.current = controller;
      try {
        const image = await lehuiApi.generate(draft, messages, model, imageId, controller.signal, setProgress);
        if (controller.signal.aborted) return;
        setCandidate(image.imageId);
        setImagePrompt({ imageId: image.imageId, prompt: image.prompt });
      } catch (cause) {
        if (!controller.signal.aborted) throw cause;
      } finally {
        if (!controller.signal.aborted) setProgress(undefined);
      }
    });
  }

  function discuss() {
    const text = input.trim();
    if (!text) return;
    void work("chat", async () => {
      const controller = new AbortController();
      request.current = controller;
      setIncoming("");
      setInput("");
      const recent = messages.slice(-10);
      const next: RecordChat[] = [...messages, { role: "user", text }];
      setMessages(next);
      try {
        const reply = await lehuiReply({ mode: "workshop", draft, recent, text }, model, controller.signal, setIncoming);
        if (!controller.signal.aborted) setMessages([...next, { role: "echo", text: reply }]);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setMessages(messages);
          setInput(current => current || text);
          throw cause;
        }
      } finally {
        if (!controller.signal.aborted) setIncoming("");
      }
    });
  }

  const complete = !!draft.name.trim() && !!draft.description.trim();
  const train = editing?.id === "last-train";
  const canPublish = complete && (train || !!draft.song);

  return <section className="screen workshop" aria-label="唱片工坊" hidden={hidden}>
    <Topbar back={back} />
    <div className="work-head"><h1>唱片工坊</h1>
      <button className="pill" disabled={!!task} onClick={() => select()}><Icon name="plus" />做一张新的</button>
    </div>
    <div className="work-scroll">
      <div className="draft-list" aria-label="编辑唱片">
        {worlds.map(world => <button className="draft-row" key={world.id} aria-pressed={editing?.id === world.id} disabled={!!task} onClick={() => select(world)}>
          <RecordArt world={world} />
          <span className="draft-copy"><strong>{world.name}</strong><small>{world.song ? `《${world.song.name}》` : "唱片架上的世界"}</small></span>
          <span className="draft-tag">编辑</span>
        </button>)}
      </div>
      <div className="draft-fields">
        <label className="draft-name"><span>世界名</span><input value={draft.name} maxLength={60} placeholder="给这张唱片取个名字" onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label><span>引言</span><textarea rows={2} maxLength={600} value={draft.intro} placeholder="前奏里逐行出现，可以换行" onChange={event => setDraft({ ...draft, intro: event.target.value })} /></label>
        <label><span>场景描述</span><textarea rows={3} maxLength={2500} value={draft.description} placeholder="你们在哪里，周围能看到、听到什么？" onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
      </div>

      <form className="prompt-row" onSubmit={resolveSong}>
        <input value={share} onChange={event => setShare(event.target.value)} placeholder="粘贴网易云歌曲分享文字或链接" aria-label="网易云歌曲分享" maxLength={4000} />
        <button className="outline" disabled={!!task || !share.trim()}>{task === "song" ? "解析中…" : "解析"}</button>
      </form>
      {draft.song && <div className="song-card"><Icon name="note" /><div><strong>{draft.song.name}</strong><p>{draft.song.artists} · 背景音乐</p></div></div>}

      <div className="generator">
        <h2>一起生成世界背景</h2>
        <div className="preview-card">
          <SceneArt imageId={imageId} />
          <p role="status">{task === "image" ? imageStatus(progress) : candidate ? "看看这一张" : imageId ? "已选作贴纸和场景背景" : "默认电车场景"}</p>
        </div>
        {prompt && <details className="image-prompt" key={imageId}>
          <summary>查看这张图的提示词</summary>
          <p>{prompt}</p>
        </details>}
        <div className="preview-controls">
          <button className="outline" disabled={!!task || !complete} onClick={generate}>{candidate || draft.imageId ? "换一张" : "生成背景"}</button>
          {candidate && <button className="solid" disabled={!!task} onClick={() => { setDraft(current => ({ ...current, imageId: candidate })); setCandidate(""); }}>就用这张</button>}
          <Link href="/settings#lehui-images">生图设置</Link>
        </div>
      </div>

      <div className="work-conversation">
        <h2>一起商量细节</h2>
        {messages.length > 0 && <div className="chat" ref={conversation} aria-label="唱片工坊对话">
          {messages.map((message, index) => <p key={index} className={`bubble ${message.role === "user" ? "me" : "him"}`}>{message.text}</p>)}
          {task === "chat" && <p className="bubble him">{incoming || "他正在想…"}</p>}
        </div>}
        <Entry value={input} onChange={setInput} submit={discuss} placeholder="跟他商量下一处细节" disabled={!!task} />
      </div>
    </div>

    {error && <p className="feedback work-feedback" role="alert">{error}</p>}
    {complete && !canPublish && <p className="feedback work-feedback">解析一首网易云歌曲，就可以放上唱片架。</p>}
    <div className="work-foot">
      <button className="outline" disabled={!!task || !complete} onClick={() => preview(draft, train)}>试听约会</button>
      <button className="solid" disabled={!!task || !canPublish} onClick={() =>
        void work("save", async () => publish(await lehuiApi.save(editing?.id, draft)))}>{task === "save" ? "正在保存…" : "放上唱片架"}</button>
    </div>
  </section>;
}
