import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { clamp, draggedPosition, opensRecord, snapRecord, swipeIntent } from "@/lib/lehui-gesture";
import type { World, WorldDraft } from "@/lib/lehui";
import { NavBar } from "@/components/Chrome";
import { Icon, Topbar } from "./Parts";
import { RecordArt, SceneArt } from "./SceneArt";

type Drag = {
  id: number; x: number; y: number; previousX: number; time: number; origin: number; velocity: number;
  intent: ReturnType<typeof swipeIntent>;
};
export type ZoomOrigin = { x: number; y: number; scale: number };

export function Shelf({ worlds, selected, obscured, back, workshop, open, error, retry, login }: {
  worlds: World[]; selected: number; obscured: boolean; back: () => void; workshop: () => void;
  open: (index: number, origin: ZoomOrigin) => void; error: string; retry: () => void; login?: () => void;
}) {
  const shelf = useRef<HTMLElement>(null);
  const carousel = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>();
  const clickIntent = useRef<Drag["intent"]>("tap");
  const frame = useRef(0);
  const offset = useRef(selected);
  const [position, setPosition] = useState(selected);
  const [step, setStep] = useState(190);
  const center = clamp(Math.round(position), 0, Math.max(worlds.length - 1, 0));

  const moveTo = useCallback((value: number) => {
    offset.current = value;
    setPosition(value);
  }, []);

  useEffect(() => {
    if (!carousel.current) return;
    const node = carousel.current;
    let start: Touch | undefined;
    function touchStart(event: TouchEvent) { start = event.touches.length === 1 ? event.touches[0] : undefined; }
    function touchMove(event: TouchEvent) {
      if (!start || event.touches.length !== 1 || !event.cancelable) return;
      const finger = event.touches[0];
      if (swipeIntent(finger.clientX - start.clientX, finger.clientY - start.clientY) === "horizontal") event.preventDefault();
    }
    node.addEventListener("touchstart", touchStart, { passive: true });
    node.addEventListener("touchmove", touchMove, { passive: false });
    const observer = new ResizeObserver(() => setStep(Math.max(110, node.clientWidth * .52)));
    observer.observe(node);
    return () => {
      observer.disconnect();
      node.removeEventListener("touchstart", touchStart);
      node.removeEventListener("touchmove", touchMove);
      cancelAnimationFrame(frame.current);
    };
  }, []);

  useEffect(() => {
    cancelAnimationFrame(frame.current);
    moveTo(selected);
  }, [selected, moveTo]);

  useEffect(() => { if (shelf.current) shelf.current.inert = obscured; }, [obscured]);

  function settle(target: number) {
    cancelAnimationFrame(frame.current);
    const start = offset.current;
    const distance = target - start;
    if (Math.abs(distance) < .002 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      moveTo(target);
      return;
    }
    const began = performance.now(), duration = 320 + Math.min(200, Math.abs(distance) * 110);
    function tick(now: number) {
      const progress = clamp((now - began) / duration, 0, 1);
      moveTo(start + distance * (1 - (1 - progress) ** 3));
      if (progress < 1) frame.current = requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || (event.pointerType === "touch" && (event.clientX < 15 || event.clientX > window.innerWidth - 15))) return;
    clickIntent.current = "tap";
    cancelAnimationFrame(frame.current);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, previousX: event.clientX,
      time: event.timeStamp, origin: offset.current, velocity: 0, intent: "tap" };
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    if (current.intent === "tap") {
      current.intent = swipeIntent(dx, dy);
      if (current.intent === "horizontal") event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (current.intent !== "horizontal") return;
    if (event.cancelable) event.preventDefault();
    const velocity = (event.clientX - current.previousX) / Math.max(8, event.timeStamp - current.time);
    current.velocity = current.velocity * .28 + velocity * .72;
    current.previousX = event.clientX;
    current.time = event.timeStamp;
    moveTo(draggedPosition(current.origin, dx, step, worlds.length));
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = undefined;
    clickIntent.current = current.intent === "tap" ? swipeIntent(event.clientX - current.x, event.clientY - current.y) : current.intent;
    if (event.type !== "pointerup" && clickIntent.current === "tap") clickIntent.current = "vertical";
    const velocity = event.type === "pointerup" && current.intent === "horizontal" && event.timeStamp - current.time < 85 ? current.velocity : 0;
    settle(snapRecord(offset.current, velocity, step, worlds.length));
  }

  return <section ref={shelf} className={`screen shelf ${obscured ? "deemphasized" : ""}`} aria-hidden={obscured || undefined} aria-label="唱片架">
    <div className="ec-page lehui-nav"><div className="ec-nav-glass">
      <NavBar title="乐会" onBack={back} right={<button type="button" className="lehui-nav-pill" onClick={workshop}>
        <Icon name="workshop" />工坊</button>} />
    </div></div>
    <div className="carousel" ref={carousel} onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={end} onPointerLeave={event => { if (event.pointerType === "mouse" && drag.current?.intent !== "horizontal") end(event); }}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        settle(clamp(center + (event.key === "ArrowLeft" ? -1 : 1), 0, worlds.length - 1));
        event.currentTarget.focus({ preventScroll: true });
      }} tabIndex={obscured ? -1 : 0} aria-label="左右拖动选择唱片">
      {worlds.map((world, index) => {
        const delta = index - position, distance = Math.abs(delta);
        if (distance > 1.55) return null;
        const style = {
          "--x": `${delta * step}px`, "--s": 1 - clamp(distance, 0, 1.5) * .17,
          "--alpha": 1 - clamp(distance, 0, 1) * .24 - clamp((distance - 1.22) / .33, 0, 1) * .76,
          zIndex: Math.round(40 - distance * 10),
        } as CSSProperties;
        return <button key={world.id} className={`record-slot ${index === center && !obscured ? "active" : ""}`} style={style}
          tabIndex={!obscured && index === center ? 0 : -1} aria-label={world.name}
          onClick={event => {
            if (!opensRecord(clickIntent.current, event.detail)) return;
            const box = event.currentTarget.getBoundingClientRect();
            const shell = carousel.current?.closest(".lehui")?.getBoundingClientRect();
            if (shell) open(index, {
              x: box.left + box.width / 2 - shell.left - shell.width * .5,
              y: box.top + box.height / 2 - shell.top - shell.height * .48,
              scale: box.width / Math.min(shell.width * .83, 338, window.innerHeight * .44),
            });
          }}><RecordArt world={world} /></button>;
      })}
    </div>
    <div className="shelf-meta">
      <div className="dots" aria-label="唱片位置">{worlds.map((world, index) =>
        <button className="dot" key={world.id} onClick={() => settle(index)} aria-label={world.name}
          aria-current={center === index} tabIndex={obscured ? -1 : 0} />)}</div>
      {worlds[center] && <h2>{worlds[center].name}</h2>}
      {!worlds.length && !error && <p role="status">正在打开唱片架…</p>}
      {worlds[center]?.song && <p>《{worlds[center].song?.name}》</p>}
      {error && <div className="shelf-error" role="alert">
        <p>{error}</p>
        <div>
          {login && <button type="button" className="solid" onClick={login}>去登录</button>}
          <button type="button" className={login ? "outline" : "solid"} onClick={retry}>再试一次</button>
        </div>
      </div>}
    </div>
    {worlds.length > 0 && <div className="shelf-hint">
      <p>{worlds.length > 1 ? "左右拨动唱片 · 点选放大" : "点选放大"}</p>
      <button type="button" className="shelf-workshop-link" onClick={workshop}>做一张新的</button>
    </div>}
  </section>;
}

export function Zoom({ world, origin, flipping, back, enter, edit, storied, restart, remove }: {
  world: World; origin?: ZoomOrigin; flipping: boolean; back: () => void; enter: () => void; edit: () => void;
  storied?: boolean; restart: () => void; remove: () => void;
}) {
  const style = origin ? { "--from-x": `${origin.x}px`, "--from-y": `${origin.y}px`, "--from-scale": origin.scale } as CSSProperties : undefined;
  return <section className={`screen zoom ${flipping ? "flipping" : ""}`} aria-label="放大唱片">
    <Topbar back={back} right={<button type="button" className="pill" disabled={flipping} onClick={edit}>编辑</button>} />
    <div className="zoom-stage">
      <div className="zoom-position" style={style}>
        <button className="zoom-button" type="button" disabled={flipping} onClick={enter} aria-label="翻面收听">
          <span className="flip-disc">
            <span className="face front"><RecordArt world={world} /></span>
            <span className="face back"><SceneArt imageId={world.imageId} /></span>
          </span>
        </button>
      </div>
    </div>
    <div className="zoom-meta"><h2>{world.name}</h2><p>再点一次唱片，翻面进入</p>
      <button className="solid" disabled={flipping} onClick={enter}><Icon name="play" />收听</button>
      {(storied || !world.builtin) && <div className="zoom-more">
        {storied && <button type="button" disabled={flipping} onClick={restart}>重新开始这段约会</button>}
        {!world.builtin && <button type="button" className="danger" disabled={flipping} onClick={remove}>删除唱片</button>}
      </div>}
    </div>
  </section>;
}

export function Prelude({ world, back, enter }: { world: WorldDraft; back: () => void; enter: () => void }) {
  return <section className="screen prelude" aria-label="前奏">
    <SceneArt imageId={world.imageId} animated />
    <Topbar title={world.name} back={back} dark />
    <div className="prelude-copy">
      <span>前奏</span>
      {(world.intro || world.description).split("\n").filter(Boolean).slice(0, 5).map((line, index) =>
        <p key={index} style={{ animationDelay: `${.45 + index * .55}s` }}>{line}</p>)}
    </div>
    <button className="prelude-next" aria-label="进入约会现场" onClick={enter}><span className="prelude-foot"><i className="progress" />轻点进入</span></button>
  </section>;
}
