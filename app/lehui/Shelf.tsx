import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { clamp, draggedPosition, opensRecord, releaseVelocity, settlePosition, snapRecord, swipeIntent, type SwipeIntent } from "@/lib/lehui-gesture";
import type { World, WorldDraft } from "@/lib/lehui";
import { NavBar } from "@/components/Chrome";
import { Icon, Topbar } from "./Parts";
import { RecordArt, SceneArt } from "./SceneArt";

type Drag = {
  id: number; x: number; y: number; previousX: number; time: number; origin: number; velocity: number;
  intent: SwipeIntent;
};
export type ZoomOrigin = { x: number; y: number; scale: number };

export function Shelf({ worlds, selected, obscured, back, workshop, open, error, retry, login }: {
  worlds: World[]; selected: number; obscured: boolean; back: () => void; workshop: () => void;
  open: (index: number, origin: ZoomOrigin) => void; error: string; retry: () => void; login?: () => void;
}) {
  const shelf = useRef<HTMLElement>(null);
  const carousel = useRef<HTMLDivElement>(null);
  const records = useRef<Array<HTMLDivElement | null>>([]);
  const drag = useRef<Drag>();
  const clickIntent = useRef<SwipeIntent>("tap");
  const frame = useRef(0);
  const offset = useRef(selected);
  const destination = useRef(selected);
  const step = useRef(190);
  const pending = useRef(selected);
  const [center, setCenter] = useState(selected);

  const paint = useCallback((position: number) => {
    offset.current = position;
    records.current.forEach((record, index) => {
      if (!record) return;
      const delta = index - position, distance = Math.abs(delta);
      if (distance >= 1.7) {
        if (record.style.visibility !== "hidden") record.style.visibility = "hidden";
        return;
      }
      const scale = 1 - Math.min(distance, 1.5) * .17;
      const opacity = (1 - Math.min(distance, 1) * .24) * (1 - clamp((distance - 1.22) / .48, 0, 1));
      record.style.transform = `translate3d(calc(-50% + ${delta * step.current}px), -50%, 0) scale(${scale})`;
      record.style.opacity = String(opacity);
      record.style.zIndex = String(Math.round(40 - distance * 10));
      if (record.style.visibility !== "visible") record.style.visibility = "visible";
    });
  }, []);

  useLayoutEffect(() => {
    const node = carousel.current;
    if (!node) return;
    const resize = () => {
      step.current = Math.max(110, node.clientWidth * .48);
      paint(offset.current);
    };
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(node);
    return () => observer.disconnect();
  }, [paint]);

  function cancelFrame() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }

  useLayoutEffect(() => {
    const node = carousel.current;
    const target = clamp(selected, 0, Math.max(0, worlds.length - 1));
    destination.current = target;
    paint(target);
    setCenter(target);
    return () => {
      drag.current = undefined;
      node?.removeAttribute("data-dragging");
      cancelFrame();
    };
  }, [selected, worlds, paint]);

  useLayoutEffect(() => { if (shelf.current) shelf.current.inert = obscured; }, [obscured]);

  function settle(target: number) {
    cancelFrame();
    destination.current = target;
    const start = offset.current;
    function finish() {
      paint(target);
      setCenter(target);
      frame.current = 0;
    }
    if (Math.abs(start - target) < .002 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    const began = performance.now();
    function tick(now: number) {
      const position = settlePosition(start, target, now - began);
      if (position === target) finish();
      else {
        paint(position);
        frame.current = requestAnimationFrame(tick);
      }
    }
    frame.current = requestAnimationFrame(tick);
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current || !worlds.length) return;
    if ((event.target as Element).closest(".lehui-image-retry")) return;
    clickIntent.current = "tap";
    cancelFrame();
    pending.current = offset.current;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, previousX: event.clientX,
      time: event.timeStamp, origin: offset.current, velocity: 0, intent: "tap" };
    // Capture on the pressed button so a stationary pointer still produces its normal click.
    const target = (event.target as Element).closest(".record-open") ?? event.currentTarget;
    target.setPointerCapture(event.pointerId);
    event.currentTarget.setAttribute("data-dragging", "");
  }

  function updateDrag(current: Drag, x: number, y: number, time: number) {
    const dx = x - current.x, dy = y - current.y;
    current.intent = swipeIntent(dx, dy, current.intent);
    if (x !== current.previousX) {
      const elapsed = Math.max(1, time - current.time);
      const velocity = (x - current.previousX) / elapsed;
      current.velocity = releaseVelocity(current.velocity, elapsed) * .25 + velocity * .75;
      current.previousX = x;
      current.time = time;
    }
    // A tentative horizontal move follows from the first pixel. A vertical move never opens a record.
    const follows = current.intent === "horizontal" || (current.intent === "tap" && Math.abs(dx) >= Math.abs(dy));
    pending.current = follows ? draggedPosition(current.origin, dx, step.current, worlds.length) : current.origin;
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    updateDrag(current, event.clientX, event.clientY, event.timeStamp);
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      paint(pending.current);
    });
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = undefined;
    event.currentTarget.removeAttribute("data-dragging");
    const released = event.type === "pointerup";
    if (released) updateDrag(current, event.clientX, event.clientY, event.timeStamp);
    clickIntent.current = released ? current.intent : "vertical";
    const velocity = released && current.intent === "horizontal" ? releaseVelocity(current.velocity, event.timeStamp - current.time) : 0;
    const position = released ? pending.current : offset.current;
    settle(snapRecord(position, velocity, step.current, worlds.length, current.origin));
  }

  return <section ref={shelf} className={`screen shelf ${obscured ? "deemphasized" : ""}`} aria-hidden={obscured || undefined} aria-label="唱片架">
    <div className="ec-page lehui-nav"><div className="ec-nav-glass">
      <NavBar title="乐会" onBack={back} right={<button type="button" className="lehui-nav-pill" onClick={workshop}>
        <Icon name="workshop" />工坊</button>} />
    </div></div>
    <div className="carousel" ref={carousel} onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        settle(clamp(destination.current + (event.key === "ArrowLeft" ? -1 : 1), 0, Math.max(0, worlds.length - 1)));
        event.currentTarget.focus({ preventScroll: true });
      }} tabIndex={obscured ? -1 : 0} aria-label="左右拖动选择唱片">
      {worlds.map((world, index) => (
        <div key={world.id} ref={node => { records.current[index] = node; }}
          className={`record-slot ${index === center && !obscured ? "active" : ""}`}>
          <RecordArt world={world} />
          <button type="button" className="record-open" tabIndex={!obscured && index === center ? 0 : -1} aria-label={world.name}
          onClick={event => {
            if (!opensRecord(clickIntent.current, event.detail)) return;
            const box = event.currentTarget.getBoundingClientRect();
            const shell = carousel.current?.closest(".lehui")?.getBoundingClientRect();
            if (shell) open(index, {
              x: box.left + box.width / 2 - shell.left - shell.width * .5,
              y: box.top + box.height / 2 - shell.top - shell.height * .48,
              scale: box.width / Math.min(shell.width * .83, 338, window.innerHeight * .44),
            });
          }} />
        </div>
      ))}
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
        <div className="zoom-button">
          <span className="flip-disc">
            <span className="face front"><RecordArt world={world} /></span>
            <span className="face back"><SceneArt imageId={world.imageId} /></span>
          </span>
          <button className="record-open" type="button" disabled={flipping} onClick={enter} aria-label="翻面收听" />
        </div>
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
