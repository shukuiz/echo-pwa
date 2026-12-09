"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore, charNameOf } from "@/lib/store";
import { availableWindowModel, useWindowModel } from "@/lib/window-model";
import { getErbianContext, askErbian, type ErbianContext } from "@/lib/erbian/api";
import * as db from "@/lib/erbian/db";
import type { Story, Progress } from "@/lib/erbian/model";
import { newStory } from "@/lib/erbian/story";
import { parseStory, paragraphsFromText, readingSegments } from "@/lib/erbian/text";
import { storyPrompt, bookendPrompt, polishPrompt, reworkPrompt, type PolishMode } from "@/lib/erbian/prompts";
import { toneOnly } from "@/lib/voice-worldbook";
import { Dice, Icon, Row, Sheet } from "./Controls";
import { ImportSource, MixSource, WriteSource, type WritingRequest } from "./Sources";
import { StoryView, storyText } from "./StoryView";
import { ErbianPlayer, primeErbianAudio } from "./Player";
import { ListenHome, Shelf } from "./Shelf";
import { ErbianSettingsView } from "./Settings";

type Page = "home" | "import" | "write" | "mix" | "preview" | "player";
type Tab = "听" | "书架" | "设置";
type Prompt = { system: string; user: string };
type Request = { title: string; prompts: Prompt[]; accept: (texts: string[]) => Promise<void> };

export default function ErbianApp() {
  const { settings: chat, chatWindowId } = useStore();
  const model = availableWindowModel(useWindowModel(chatWindowId), chat);
  const [page, setPage] = useState<Page>("home");
  const [tab, setTab] = useState<Tab>("听");
  const [stories, setStories] = useState<Story[]>([]);
  const [materials, setMaterials] = useState<db.SavedMix[]>([]);
  const [selectedMix, setSelectedMix] = useState<db.SavedMix>();
  const [active, setActive] = useState("");
  const [prefs, setPrefs] = useState(db.DEFAULT_SETTINGS);
  const [book, setBook] = useState<db.VoiceWorldbook>();
  const [context, setContext] = useState<ErbianContext>();
  const [ready, setReady] = useState(false);
  const [choose, setChoose] = useState(false);
  const [request, setRequest] = useState<Request>();
  const [step, setStep] = useState(0);
  const controller = useRef<AbortController>();
  const [error, setError] = useState("");
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "无法完成操作，请重试");
  useEffect(() => {
    let live = true;
    Promise.all([db.listStories(), db.getMixes(), db.getErbianSettings(), db.getWorldbook()]).then(([items, mixes, settings, worldbook]) => {
      if (!live) return;
      setStories(items); setMaterials(mixes); setPrefs(settings); setBook(worldbook); setReady(true);
      const id = new URLSearchParams(location.search).get("story");
      if (id && items.some(s => s.id === id)) { setActive(id); setPage("preview"); }
    }).catch(e => { if (live) fail(e); });
    return () => { live = false; controller.current?.abort(); };
  }, []);
  const connectionId = model?.connection, modelName = model?.model;
  useEffect(() => {
    let live = true;
    setContext(undefined);
    getErbianContext(connectionId, modelName).then(value => { if (live) setContext(value); }).catch(() => {});
    return () => { live = false; };
  }, [connectionId, modelName]);

  const story = stories.find(s => s.id === active);
  const segments = useMemo(() => readingSegments(story?.paragraphs || []), [story?.paragraphs]);
  const name = context?.character || charNameOf(chat);
  const worldbook = prefs.worldbookEnabled ? book?.text : undefined;
  const role = { char: name, card: context?.card || "", user: context?.self || "她", worldbook };
  const connection = prefs.connection.mode === "chat" ? { mode: "chat" as const, chatConnection: connectionId, chatModel: modelName } : prefs.connection;
  const label = connection.mode === "chat" ? context?.connection || "跟随聊天" : connection.mode === "preset"
    ? chat.modelPresets.find(p => p.id === connection.presetId)?.name || "模型预设" : [connection.url, connection.model].join(" · ");
  const voice = { id: prefs.voiceId || undefined, key: context?.voice.cacheKey || "",
    label: (prefs.voiceId ? context?.voice.presets?.find(v => v.id === prefs.voiceId)?.name || prefs.voiceId : "跟随聊天") + " · MiniMax" };

  function open(item: Story) { setActive(item.id); setPage("preview"); }
  async function persist(item: Story) {
    if (!item.paragraphs.length) throw new Error("没有可以朗读的正文");
    await db.saveStory(item);
    setStories(prev => [item, ...prev.filter(s => s.id !== item.id)]);
    return item;
  }
  function local(source: Story["source"], title: string, text: string) {
    const parts = paragraphsFromText(text).map(p => ({ ...p, needsTone: p.clean === p.spoken }));
    void persist(newStory(source, title, parts)).then(open).catch(fail);
  }
  function update(patch: Partial<db.ErbianSettings>) {
    const next = { ...prefs, ...patch };
    setPrefs(next); void db.saveErbianSettings(next).catch(fail);
  }
  function back() { setPage("home"); }
  function plan(title: string, prompts: Prompt[], accept: Request["accept"]) {
    if (!context) { setError("文字功能需要接通新版后端。"); return; }
    setRequest({ title, prompts, accept });
  }
  function cancel() {
    controller.current?.abort(); controller.current = undefined;
    setRequest(undefined); setStep(0);
  }
  async function confirm() {
    if (!request || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    try {
      const output: string[] = [];
      for (const prompt of request.prompts) {
        setStep(output.length + 1);
        output.push(await askErbian(connection, prompt, abort.signal));
        abort.signal.throwIfAborted();
      }
      await request.accept(output); setRequest(undefined);
    } catch (e) { if (!abort.signal.aborted) { setRequest(undefined); fail(e); } }
    finally { if (controller.current === abort) { controller.current = undefined; setStep(0); } }
  }
  function generate(input: WritingRequest, source: "mixed" | "written") {
    plan("生成故事", [storyPrompt({ ...role, ...input, bookend: prefs.bookend })], async ([text]) => {
      const result = parseStory(text);
      open(await persist({ ...newStory(source, result.title, result.paragraphs), bookended: prefs.bookend }));
    });
  }
  function polish(mode: PolishMode) {
    if (!story) return;
    if (mode === "tone") { prepare(story, story.paragraphs.map((_, i) => i), false); return; }
    plan("润色故事", [polishPrompt(mode, storyText(story), worldbook)], async ([text]) => {
      await persist({ ...story, paragraphs: paragraphsFromText(text), progress: undefined, updatedAt: Date.now() });
    });
  }
  function prepare(item: Story, indices: number[], ends: boolean) {
    const prompts = indices.map(i => polishPrompt("tone", item.paragraphs[i].clean, worldbook));
    if (ends) prompts.push(bookendPrompt({ ...role, first: item.paragraphs[0].clean, last: item.paragraphs[item.paragraphs.length - 1].clean }));
    plan(ends ? "准备朗读稿" : "只加语气", prompts, async texts => {
      let paragraphs = [...item.paragraphs];
      indices.forEach((at, i) => { paragraphs[at] = toneOnly(paragraphs[at].clean, texts[i]); });
      if (ends) {
        const lines = texts[indices.length].trim().split(/\n+/).filter(line => line.trim());
        if (lines.length !== 2) throw new Error("开场和收尾格式不正确，可以重试或关闭开场和收尾。");
        paragraphs = [...paragraphsFromText(lines[0]), ...paragraphs, ...paragraphsFromText(lines[1])];
      }
      await persist({ ...item, paragraphs, bookended: ends || item.bookended, updatedAt: Date.now(), progress: ends ? undefined : item.progress });
    });
  }
  const toneIndices = worldbook && story ? story.paragraphs.flatMap((p, i) => p.needsTone ? [i] : []) : [];
  const ends = story?.source === "import" && prefs.bookend && !story.bookended;
  function read() {
    if (!story) return;
    if (toneIndices.length || ends) { prepare(story, toneIndices, ends); return; }
    primeErbianAudio(); setPage("player");
    if (story.draft) void persist({ ...story, draft: false, updatedAt: Date.now() }).catch(fail);
  }
  function progress(p: Progress) {
    if (!story) return;
    setStories(prev => prev.map(s => s.id === story.id ? { ...s, progress: p } : s));
    void (p.finished ? db.markStoryComplete(story.id, story.title, p) : db.patchStory(story.id, { progress: p })).catch(fail);
  }
  function sourcePage(next: Page) { setChoose(false); setSelectedMix(undefined); setPage(next); }
  const sources = [
    { icon: <Icon name="book" />, title: "读我的", caption: "粘贴或导入", open: () => sourcePage("import") },
    { icon: <Icon name="pen" />, title: "让祂写一篇", caption: "从一句话开始", open: () => sourcePage("write") },
    { icon: <Dice />, title: "随机拼一个", caption: "在手机里抽词", open: () => sourcePage("mix") },
  ];
  const latest = stories.filter((s): s is Story & { progress: Progress } => !!s.progress && !s.progress.finished)
    .sort((a, b) => b.progress.at - a.progress.at)[0];
  async function reload() {
    const [s, m, p, b] = await Promise.all([db.listStories(), db.getMixes(), db.getErbianSettings(), db.getWorldbook()]);
    setStories(s); setMaterials(m); setPrefs(p); setBook(b);
  }
  return <main className="eb-app">
    <div key={page + tab} className="eb-page">
      {page === "home" && <header className="eb-nav"><Link href="/"><span className="eb-back-chevron" />桌面</Link></header>}
      {!ready ? <p className="eb-empty">正在打开本机书架…</p> : <>
        {page === "home" && <div className="eb-scroll eb-main">
          {tab === "听" && <ListenHome name={name} avatar={chat.avatarEcho} voice={prefs.voiceId ? voice.label : "当前角色卡 · 声音跟随聊天"} latest={latest} stories={stories}
            choose={() => setChoose(true)} settings={() => setTab("设置")} open={open} resume={open} sources={sources} />}
          {tab === "书架" && <Shelf stories={stories} materials={materials} add={() => sourcePage("import")} open={open}
            openMix={m => { setSelectedMix(m); setPage("mix"); }} deleteMix={m => void db.deleteMix(m.id).then(() => setMaterials(prev => prev.filter(v => v.id !== m.id))).catch(fail)} />}
          {tab === "设置" && <><div className="eb-large-heading"><h1>设置</h1></div><ErbianSettingsView settings={prefs} update={update} context={context}
            presets={chat.modelPresets.filter(p => p.mode !== "codex")} worldbook={book} updateBook={async b => { await db.saveWorldbook(b); setBook(b); }}
            reset={async () => { await db.clearErbian(); await reload(); }} restore={reload} error={setError} /></>}
        </div>}
        {page === "import" && <ImportSource back={back} preview={(text, title) => local("import", title, text)} />}
        {page === "write" && <WriteSource back={back} generate={input => generate(input, "written")} />}
        {page === "mix" && <MixSource back={back} initial={selectedMix} direct={(title, text) => local("mixed", title, text)} generate={input => generate(input, "mixed")}
          save={m => void db.saveMix(m).then(() => setMaterials(prev => [m, ...prev.filter(v => v.id !== m.id)])).catch(fail)} />}
        {page === "preview" && story && <StoryView key={story.id} story={story} back={back} save={item => void persist(item).catch(fail)} polish={polish}
          rework={() => plan("回炉", [reworkPrompt(story.title + "\n\n" + storyText(story))], async ([text]) => {
            const revised = parseStory(text);
            await persist({ ...story, ...revised, title: revised.title || story.title, progress: undefined, updatedAt: Date.now() });
          })} read={read} prepare={!!(toneIndices.length || ends)} voiceConnection={voice.label} canSpeak={!!context?.voice.configured} canTone={!!book}
          bookend={prefs.bookend} setBookend={bookend => update({ bookend })} useWorldbook={!!worldbook} setUseWorldbook={worldbookEnabled => update({ worldbookEnabled })}
          remove={() => void db.deleteStory(story.id).then(() => { setStories(prev => prev.filter(s => s.id !== story.id)); back(); }).catch(fail)} />}
        {page === "player" && story && <ErbianPlayer story={story} segments={segments} voice={voice} character={name} avatar={chat.avatarEcho}
          timer={prefs.timer} onTimer={timer => update({ timer })} onClose={() => setPage("preview")} onProgress={progress}
          onFavorite={() => void persist({ ...story, favorite: !story.favorite }).catch(fail)} />}
      </>}
      {page === "home" && <nav className="eb-tabs">{(["听", "书架", "设置"] as const).map((item, i) =>
        <button key={item} aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}><Icon name={["headphones", "book", "gear"][i]} />{item}</button>)}</nav>}
    </div>
    {choose && <Sheet title="想听什么" onClose={() => setChoose(false)}>{sources.map(s => <Row key={s.title} label={s.title} onClick={s.open} />)}</Sheet>}
    {request && <Sheet title={request.title} onClose={cancel}>
      <p>使用文字接口「{label}」，共发送 {request.prompts.reduce((sum, p) => sum + Array.from(p.system + p.user).length, 0).toLocaleString()} 字（含提示词）。</p>
      <button className="eb-primary" disabled={!!step} onClick={() => void confirm()}>{step ? `正在处理 ${step} / ${request.prompts.length}` : "确认调用"}</button>
      {step > 0 && <button className="eb-secondary" onClick={cancel}>取消</button>}
    </Sheet>}
    {error && <Sheet title="操作未完成" onClose={() => setError("")}><p>{error}</p></Sheet>}
  </main>;
}
