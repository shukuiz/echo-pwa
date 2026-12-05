"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { lehuiApi, lehuiErrorMessage, type World, type WorldDraft } from "@/lib/lehui";
import { charNameOf, useStore } from "@/lib/store";
import { availableWindowModel, useWindowModel } from "@/lib/window-model";
import DateScene from "./DateScene";
import { Prelude, Shelf, Zoom, type ZoomOrigin } from "./Shelf";
import Workshop from "./Workshop";
import { useDateAudio } from "./useDateAudio";
import "./lehui.css";
import "./workshop.css";

type View = "shelf" | "zoom" | "flip" | "prelude" | "date" | "workshop";
type Session = { world: WorldDraft; id?: string; train: boolean };

export default function LehuiPage() {
  const router = useRouter();
  const { settings, chatWindowId } = useStore();
  const selectedModel = availableWindowModel(useWindowModel(chatWindowId), settings);
  const model = selectedModel || (settings.model ? { model: settings.model, connection: "" } : undefined);
  const [view, setView] = useState<View>("shelf");
  const [worlds, setWorlds] = useState<World[]>([]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const [origin, setOrigin] = useState<ZoomOrigin>();
  const [session, setSession] = useState<Session>();
  const [workshopId, setWorkshopId] = useState<string>();
  const [workshopReturn, setWorkshopReturn] = useState<"shelf" | "zoom">("shelf");
  const audio = useDateAudio();
  const shell = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const active = worlds[selected];

  useEffect(() => {
    let live = true;
    lehuiApi.worlds().then(result => { if (live) setWorlds(result); }, cause => {
      if (live) setError(lehuiErrorMessage(cause, "唱片架暂时打不开"));
    });
    return () => { live = false; clearTimeout(timer.current); };
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let focusFrame = 0;
    const resize = () => {
      const node = shell.current;
      if (!node) return;
      const input = document.activeElement;
      const keyboard = node.contains(input) && input?.matches("input:not([type=range]):not([readonly]), textarea, [contenteditable=true]")
        && viewport.scale === 1 && document.documentElement.clientHeight - viewport.height > 120;
      if (keyboard) {
        node.style.setProperty("--lehui-height", `${viewport.height}px`);
        node.style.setProperty("--lehui-offset", `${viewport.offsetTop}px`);
      } else {
        node.style.removeProperty("--lehui-height");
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
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", focus);
    resize();
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", focus);
      cancelAnimationFrame(focusFrame);
    };
  }, []);

  useEffect(() => {
    if (view !== "prelude") return;
    const timeout = setTimeout(() => setView("date"), 4800);
    return () => clearTimeout(timeout);
  }, [view]);

  function back() {
    clearTimeout(timer.current);
    if (view === "shelf") { router.push("/"); return; }
    if (view === "workshop") { setWorkshopId(undefined); setView(workshopReturn); return; }
    audio.stop();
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
    timer.current = setTimeout(() => setView("prelude"), reduced ? 0 : 1390);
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
      workshop={() => openWorkshop()}
      open={(index, origin) => { setSelected(index); setOrigin(origin); setView("zoom"); }} />}
    {(view === "zoom" || view === "flip") && active && <Zoom world={active} origin={origin} flipping={view === "flip"} back={back} enter={enter} edit={() => openWorkshop(active.id)} />}
    {view === "prelude" && session && <Prelude world={session.world} back={back} enter={() => setView("date")} />}
    {view === "date" && session && <DateScene world={session.world} worldId={session.id} train={session.train} model={model}
      who={charNameOf(settings)} audio={audio} back={back} />}
    {workshopId && <Workshop key={workshopId} worldId={workshopId} model={model} hidden={view !== "workshop"} back={back} preview={preview} publish={publish} />}
  </main>;
}
