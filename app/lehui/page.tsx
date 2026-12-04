"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { lehuiApi, type World, type WorldDraft } from "@/lib/lehui";
import { useStore } from "@/lib/store";
import { availableWindowModel, useWindowModel } from "@/lib/window-model";
import DateScene from "./DateScene";
import { Prelude, Shelf, Zoom, type ZoomOrigin } from "./Shelf";
import Workshop from "./Workshop";
import { useDateAudio } from "./useDateAudio";
import "./lehui.css";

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
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const audio = useDateAudio();
  const shell = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const active = worlds[selected];

  useEffect(() => {
    let live = true;
    lehuiApi.worlds().then(result => { if (live) setWorlds(result); }, cause => {
      if (live) setError(cause instanceof Error ? cause.message : "唱片架暂时打不开");
    });
    return () => { live = false; clearTimeout(timer.current); };
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => shell.current?.style.setProperty("--lehui-height", `${viewport.height}px`);
    viewport.addEventListener("resize", resize);
    resize();
    return () => viewport.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    if (view !== "prelude") return;
    const timeout = setTimeout(() => setView("date"), 4800);
    return () => clearTimeout(timeout);
  }, [view]);

  function back() {
    clearTimeout(timer.current);
    if (view === "shelf") { router.push("/"); return; }
    if (view === "workshop") { setWorkshopOpen(false); setView("shelf"); return; }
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
    setWorkshopOpen(false);
    setView("shelf");
  }

  const showShelf = view === "shelf" || view === "zoom" || view === "flip";
  return <main ref={shell} className="lehui" aria-label="乐会">
    {showShelf && <Shelf worlds={worlds} selected={selected} obscured={view !== "shelf"} back={back} error={error}
      workshop={() => { setWorkshopOpen(true); setView("workshop"); }}
      open={(index, origin) => { setSelected(index); setOrigin(origin); setView("zoom"); }} />}
    {(view === "zoom" || view === "flip") && active && <Zoom world={active} origin={origin} flipping={view === "flip"} back={back} enter={enter} />}
    {view === "prelude" && session && <Prelude world={session.world} back={back} enter={() => setView("date")} />}
    {view === "date" && session && <DateScene world={session.world} worldId={session.id} train={session.train} model={model} audio={audio} back={back} />}
    {workshopOpen && <Workshop worlds={worlds} model={model} hidden={view !== "workshop"} back={back} preview={preview} publish={publish} />}
  </main>;
}
