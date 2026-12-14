"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, ECHO_AUTH_ENABLED, ECHO_AUTH_REQUIRED_EVENT } from "@/lib/api";
import { lehuiApi, lehuiErrorMessage, type World, type WorldDraft } from "@/lib/lehui";
import { charNameOf, useStore } from "@/lib/store";
import { availableWindowModel, useWindowModel } from "@/lib/window-model";
import DateScene from "./DateScene";
import { Confirm } from "./Parts";
import { Prelude, Shelf, Zoom, type ZoomOrigin } from "./Shelf";
import Workshop from "./Workshop";
import { useDateAudio } from "./useDateAudio";
import "./lehui.css";
import "./workshop.css";

type View = "shelf" | "zoom" | "flip" | "prelude" | "date" | "workshop";
type Session = { world: WorldDraft; id?: string; train: boolean };

/** 旧后端没有这两个接口时，Fastify 回「Route DELETE:… not found」。 */
async function needsNewBackend<T>(request: Promise<T>) {
  try { return await request; }
  catch (cause) {
    if (cause instanceof ApiError && cause.status === 404 && /^Route /.test(cause.message)) {
      throw new Error("这个功能要等新版后端上线才能用哦");
    }
    throw cause;
  }
}

export default function LehuiPage() {
  const router = useRouter();
  const { settings, chatWindowId } = useStore();
  const selectedModel = availableWindowModel(useWindowModel(chatWindowId), settings);
  const model = selectedModel || (settings.model ? { model: settings.model, connection: "" } : undefined);
  const [view, setView] = useState<View>("shelf");
  const [worlds, setWorlds] = useState<World[]>([]);
  const [error, setError] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // 放大唱片时顺手看一眼这张有没有剧情：有剧情的再进来就跳过前奏。
  const [storied, setStoried] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState(0);
  const [origin, setOrigin] = useState<ZoomOrigin>();
  const [session, setSession] = useState<Session>();
  const [workshopId, setWorkshopId] = useState<string>();
  const [workshopReturn, setWorkshopReturn] = useState<"shelf" | "zoom">("shelf");
  const [confirm, setConfirm] = useState<"restart" | "remove">();
  const audio = useDateAudio();
  const shell = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const active = worlds[selected];

  useEffect(() => {
    let live = true;
    lehuiApi.worlds().then(result => { if (live) { setWorlds(result); setError(""); setNeedsLogin(false); } }, cause => {
      if (!live) return;
      const unauthorized = cause instanceof ApiError && cause.status === 401;
      const login = unauthorized && cause.code === "echo_login_required";
      setNeedsLogin(login);
      setError(login ? "要先登录，才能打开唱片架哦"
        : unauthorized ? "乐会需要先在服务器上开启登录"
        : lehuiErrorMessage(cause, "唱片架暂时打不开"));
    });
    return () => { live = false; };
  }, [loadAttempt]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const activeId = view === "zoom" ? active?.id : undefined;
  useEffect(() => {
    if (!activeId || activeId in storied) return;
    const controller = new AbortController();
    lehuiApi.story(activeId, controller.signal).then(saved => {
      if (!controller.signal.aborted) setStoried(current => ({ ...current, [activeId]: saved.turns.length > 0 }));
    }).catch(() => {});
    return () => controller.abort();
  }, [activeId, storied]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let focusFrame = 0;
    const resize = () => {
      const node = shell.current;
      if (!node) return;
      const input = document.activeElement;
      const editing = node.contains(input) && input?.matches("input:not([type=range]):not([readonly]), textarea, [contenteditable=true]");
      const keyboard = (editing || node.hasAttribute("data-kb"))
        && viewport.scale === 1 && document.documentElement.clientHeight - viewport.height > 120;
      if (keyboard) {
        node.style.setProperty("--lehui-height", `${viewport.height}px`);
      } else {
        node.style.removeProperty("--lehui-height");
      }
      if (viewport.scale === 1) {
        node.style.setProperty("--lehui-visible-height", `${viewport.height}px`);
        node.style.setProperty("--lehui-offset", `${viewport.offsetTop}px`);
      } else {
        node.style.removeProperty("--lehui-visible-height");
        node.style.removeProperty("--lehui-offset");
      }
      node.toggleAttribute("data-kb", !!keyboard);
    };
    const focus = () => {
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(resize);
    };
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", focus);
    resize();
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", focus);
      cancelAnimationFrame(focusFrame);
    };
  }, []);

  useEffect(() => { if (view !== "zoom") setConfirm(undefined); }, [view]);
  useEffect(() => {
    if (view !== "prelude") return;
    const timeout = setTimeout(() => setView("date"), 4800);
    return () => clearTimeout(timeout);
  }, [view]);

  function back() {
    clearTimeout(timer.current);
    if (view === "shelf") { router.push("/"); return; }
    if (view === "workshop") { setWorkshopId(undefined); setView(workshopReturn); return; }
    audio.stopMusic();
    audio.stopVoice();
    const leftId = session?.id;
    if (leftId) setStoried(current => { const next = { ...current }; delete next[leftId]; return next; });
    if (view === "date" || view === "prelude") {
      setView(session?.id ? "zoom" : "workshop");
      setSession(undefined);
      return;
    }
    setView("shelf");
    setSession(undefined);
  }

  function enter() {
    if (!active || view !== "zoom") return;
    const train = active.id === "last-train";
    setSession({ world: active, id: active.id, train });
    void audio.start(active, train);
    setView("flip");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 已经有剧情的唱片不再看前奏，翻面后直接回到约会现场。
    const next = storied[active.id] ? "date" : "prelude";
    timer.current = setTimeout(() => setView(next), reduced ? 0 : 1390);
  }

  async function restart(world: World) {
    await needsNewBackend(lehuiApi.resetStory(world.id));
    setStoried(current => ({ ...current, [world.id]: false }));
    setConfirm(undefined);
  }

  async function remove(world: World) {
    await needsNewBackend(lehuiApi.removeWorld(world.id));
    const rest = worlds.filter(item => item.id !== world.id);
    setWorlds(rest);
    setSelected(index => Math.max(0, Math.min(index, rest.length - 1)));
    setConfirm(undefined);
    setOrigin(undefined);
    setView("shelf");
  }

  function openWorkshop(id = "new") {
    setWorkshopReturn(view === "zoom" ? "zoom" : "shelf");
    setWorkshopId(id);
    setView("workshop");
  }

  function preview(world: WorldDraft, train: boolean) {
    setSession({ world, train });
    void audio.start(world, train);
    setView("prelude");
  }

  function publish(world: World) {
    const updated = worlds.some(item => item.id === world.id) ? worlds.map(item => item.id === world.id ? world : item) : [...worlds, world];
    setWorlds(updated);
    setSelected(updated.findIndex(item => item.id === world.id));
    setError("");
    setWorkshopId(undefined);
    setView("shelf");
  }

  const showShelf = view === "shelf" || view === "zoom" || view === "flip";
  return <main ref={shell} className="lehui" data-view={view} aria-label="乐会">
    {showShelf && <Shelf worlds={worlds} selected={selected} obscured={view !== "shelf"} back={back} error={error}
      retry={() => { setError(""); setNeedsLogin(false); setLoadAttempt(value => value + 1); }}
      login={needsLogin && ECHO_AUTH_ENABLED ? () => window.dispatchEvent(new Event(ECHO_AUTH_REQUIRED_EVENT)) : undefined}
      workshop={() => openWorkshop()}
      open={(index, origin) => { setSelected(index); setOrigin(origin); setView("zoom"); }} />}
    {(view === "zoom" || view === "flip") && active && <Zoom world={active} origin={origin} flipping={view === "flip"} back={back} enter={enter} edit={() => openWorkshop(active.id)}
      storied={storied[active.id]} restart={() => setConfirm("restart")} remove={() => setConfirm("remove")} />}
    {view === "zoom" && active && confirm === "restart" && <Confirm title="重新开始这段约会？"
      body={`「${active.name}」里发生过的事会清空，下次进来从前奏重新开始。唱片本身不会动。`} action="重新开始"
      run={() => restart(active)} close={() => setConfirm(undefined)} />}
    {view === "zoom" && active && confirm === "remove" && <Confirm title="删除这张唱片？" danger
      body={`「${active.name}」和它的剧情都会删掉，删了就找不回来了。画好的背景图还留在相册里。`} action="删除"
      run={() => remove(active)} close={() => setConfirm(undefined)} />}
    {view === "prelude" && session && <Prelude world={session.world} back={back} enter={() => setView("date")} />}
    {view === "date" && session && <DateScene world={session.world} worldId={session.id} train={session.train} model={model}
      who={charNameOf(settings)} audio={audio} back={back} />}
    {workshopId && <Workshop key={workshopId} worldId={workshopId} model={model} hidden={view !== "workshop"} back={back} preview={preview} publish={publish} />}
  </main>;
}
