"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { PiDotsThreeLight, PiKeyholeLight } from "react-icons/pi";
import { TbCandle } from "react-icons/tb";
import Stage from "./Stage";
import Book, { type Page } from "./Book";
import { Reader, Caption, type Line, type Mode } from "./Reader";
import { defaults } from "./settings";
import { rooms } from "./scene";
import { useWindowModel } from "@/lib/window-model";
import { endSession, loadSession, saveSession, storyLines, turn, type Session, type Action } from "./api";
import "./offline.css";

const settingsKey = "echo-offline-settings-v1";
function localSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(settingsKey) || "{}");
    return { ...defaults, ...stored, slots: { ...defaults.slots, ...stored.slots } } as typeof defaults;
  } catch { return defaults; }
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "没有接上，请稍后再试";
}

export default function Offline() {
  const [session, set] = useState<Session>();
  const [error, failed] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    loadSession().then(state => { if (active) set(state); }, e => { if (active) failed(messageOf(e)); });
    return () => { active = false; };
  }, [attempt]);
  return <MotionConfig reducedMotion="user"><main className="offline">
    {session ? <PlayRoom initial={session} /> : error ?
      <div className="of-shade"><div className="of-menu">
        <button onClick={() => { failed(""); retry(n => n + 1); }}>{error} · 重试</button>
        <button onClick={() => history.back()}>返回</button>
      </div></div> : <div className="of-intro">正在进门…</div>}
  </main></MotionConfig>;
}

function PlayRoom({ initial }: { initial: Session }) {
  const router = useRouter();
  const choice = useWindowModel(initial.windowId);
  const [session, setSession] = useState(initial);
  const [settings, change] = useState(localSettings);
  const [book, showBook] = useState<Page | null>(null);
  const [menu, showMenu] = useState(false);
  const [end, showEnd] = useState(false);
  const [summary, setSummary] = useState("");
  const [busy, working] = useState(false);
  const [pending, preview] = useState<Line[] | null>(null);
  const [draft, setDraft] = useState(initial.draft);
  const [editing, edit] = useState(false);
  const [error, warn] = useState("");
  const [intro, setIntro] = useState(true);
  const [keyboard, setKeyboard] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { scene, turns } = session;
  const last = turns[turns.length - 1];
  const version = last?.version ?? 0;
  const saved = storyLines(session, settings.slots.Greeting);
  const lines = pending ?? saved;
  const [mode, modeChange] = useState<Mode>(lines.length ? "caption" : "half");
  const [position, setIndex] = useState(lines.length - 1);
  const index = Math.max(0, Math.min(position, lines.length - 1));
  const stream = busy ? lines[lines.length - 1]?.text.length ?? 0 : null;
  const heading = "第 " + scene.act + " 幕 · " + rooms[scene.room];

  useEffect(() => {
    const timer = window.setTimeout(() => setIntro(false), 1700);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    try { localStorage.setItem(settingsKey, JSON.stringify(settings)); }
    catch { warn("本机存储不可用，设定册无法保存"); }
  }, [settings]);
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => warn(""), 4500);
    return () => clearTimeout(timer);
  }, [error]);
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const resize = () => {
      if (!root.current || view.scale !== 1) return;
      root.current.style.height = view.height + "px";
      root.current.style.top = view.offsetTop + "px";
      setKeyboard(window.innerHeight - view.height > 100);
    };
    resize();
    view.addEventListener("resize", resize);
    view.addEventListener("scroll", resize);
    return () => {
      view.removeEventListener("resize", resize);
      view.removeEventListener("scroll", resize);
    };
  }, []);

  async function respond(action: Action, text = "") {
    if (busy) return;
    const history = saved.slice();
    if (action === "edit") history.splice(history.map(line => line.speaker).lastIndexOf("你"));
    if (action === "reroll") history.pop();
    if (text) history.push({ speaker: "你", text });
    let reply = "";
    const paint = () => preview([...history, { speaker: "祂", text: reply || "…" }]);
    working(true);
    warn("");
    paint();
    try {
      const next = await turn(session, choice, settings, action, text, delta => { reply += delta; paint(); }, warn);
      setSession(next);
      setIndex(history.length);
      if (text) setDraft("");
      edit(false);
    } catch (error) { warn(messageOf(error)); }
    finally { working(false); preview(null); }
  }

  function send(text?: string) {
    void respond(editing ? "edit" : text ? "new" : "continue", text);
  }
  function setMode(next: Mode) {
    if (next === "caption") {
      if (busy || !lines.length) return;
      edit(false);
    }
    modeChange(next);
  }
  async function save(patch: { version?: number; draft?: string }, leave = false) {
    if (busy) return;
    working(true);
    try {
      const next = await saveSession(session, patch);
      setSession(next);
      if (leave) router.replace("/chat");
    } catch (e) { warn(messageOf(e)); }
    finally { working(false); }
  }
  async function finish(seal: boolean) {
    if (busy) return;
    working(true);
    showMenu(false);
    if (!seal) { setSummary(""); showEnd(true); }
    try {
      const result = await endSession(session, !seal, choice);
      if (seal) router.replace("/chat");
      else setSummary(result.summary);
    } catch (error) {
      if (!seal) showEnd(false);
      warn(messageOf(error));
    } finally { working(false); }
  }
  const full = mode === "full" || (keyboard && mode === "half");
  return <div className="of-room" ref={root} data-keyboard={keyboard} onKeyDown={e => {
    if (!busy && e.key === "Escape") { showBook(null); showMenu(false); showEnd(false); }
  }}>
    <Stage scene={scene} />
    {intro && <div className="of-intro">{heading}</div>}
    <div className="of-play" aria-hidden={!!book || end || menu} style={{ visibility: (book || end || menu) ? "hidden" : undefined }}>
      {!full && <header>
        <div><small>第 {scene.act} 幕</small>{rooms[scene.room]}</div>
        <button aria-label="舞台设置" onClick={() => showBook("舞台")}><TbCandle strokeWidth={1.35} /></button>
        <button aria-label="打开设定册" onClick={() => showBook("设定册")}><PiKeyholeLight /></button>
        <button aria-label="菜单" onClick={() => showMenu(true)}><PiDotsThreeLight /></button>
      </header>}
      {mode === "caption" && lines.length ?
        <Caption key={index + lines[index]?.text} line={lines[index]} index={index} total={lines.length} stage={settings.stage}
          open={() => setMode("half")} next={() => index === lines.length - 1 ? setMode("half") : setIndex(index + 1)} /> :
        <Reader {...{ full, lines, version, stream, setMode, draft, editing, edit, send, scene }}
          setDraft={setDraft} count={last?.versions.length ?? 0}
          switchVersion={v => void save({ version: v })} reroll={() => void respond("reroll")}
          openBook={() => showBook("设定册")} menu={() => showMenu(true)} />}
    </div>
    {menu && <div className="of-shade" onClick={() => showMenu(false)}>
      <div className="of-menu" role="dialog" aria-label="离场">
        <button disabled={busy} onClick={() => void save({ draft }, true)}>暂时离开</button>
        <button disabled={busy || !last} onClick={() => void finish(false)}>结束并回到聊天</button>
        <button onClick={() => showMenu(false)}>取消</button>
      </div>
    </div>}
    {end && <div className="of-shade of-end">
      <section role="dialog" aria-label="散场小结">
        <div className="of-seal" aria-hidden />
        <h1>这一夜</h1>
        <small>{rooms[scene.room]} · 第 {scene.act} 幕</small>
        <p>{summary || "正在写下这一场…"}</p>
        <div><button disabled={busy} onClick={() => showEnd(false)}>再待一会儿</button>
          <button disabled={busy || !summary} onClick={() => void finish(true)}>{busy && summary ? "封存中…" : "封存，回到聊天"}</button></div>
      </section>
    </div>}
    {book && <Book start={book} close={() => showBook(null)} data={settings} change={change} choice={choice} />}
    {error && <button role="alert" onClick={() => warn("")}>{error}</button>}
  </div>;
}
