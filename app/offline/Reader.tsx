import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, useAnimationControls, useDragControls, type PanInfo } from "framer-motion";
import {
  PiArrowUpLight,
  PiArrowClockwiseLight,
  PiCaretDoubleRightLight,
  PiCaretDownLight,
  PiCaretLeftLight,
  PiCaretRightLight,
  PiCaretUpLight,
  PiDiamondLight,
  PiDotsThreeLight,
  PiKeyholeLight,
  PiPencilSimpleLight,
  PiStarFourFill,
} from "react-icons/pi";
import { rooms, type Scene } from "./scene";
import type { Settings } from "./settings";
import { proseBlocks } from "./presentation";

export type Line = {
  index?: number;
  thought?: string;
  original?: string;
  speaker: string;
  text: string;
  action?: string;
  translation?: string;
  kind?: "narrative" | "dialogue" | "action";
  captionPage?: number;
  captionTotal?: number;
};
export type Mode = "caption" | "half" | "full";

function Speaker({ name }: { name: string }) {
  return (
    <small>
      {name === "你" ? <PiDiamondLight /> : <PiStarFourFill />}
      {name}
    </small>
  );
}

function direction({ offset, velocity }: PanInfo) {
  return Math.abs(offset.y) > 44 || Math.abs(velocity.y) > 350 ? Math.sign(offset.y) : 0;
}

export function Caption({
  line,
  index,
  total,
  stage,
  open,
  next,
  rules = [],
  canContinue = index + 1 === total,
}: {
  line: Line;
  index: number;
  total: number;
  stage: Settings["stage"];
  open: () => void;
  next: () => void;
  rules?: Settings["displayRules"];
  canContinue?: boolean;
}) {
  const text = line.text;
  const note = line.action;
  const translation = line.translation;
  const length = text.length + (note ? note.length + 2 : 0) + (translation?.length || 0);
  const [shown, show] = useState(stage.typing ? 0 : length);
  const typing = stage.typing && shown < length;
  useEffect(() => {
    if (!typing) return;
    const timer = window.setInterval(() => show((i) => i + 1), 1000 / stage.speed);
    return () => clearInterval(timer);
  }, [stage.speed, typing]);
  const advance = () => (typing ? show(length) : next());
  // Keep the full text in layout, so the card never moves between keystrokes.
  const reveal = (value: string, start: number) => {
    const cut = typing ? Math.max(0, shown - start) : value.length;
    return (
      <>
        {value.slice(0, cut)}
        <span style={{ visibility: "hidden" }}>{value.slice(cut)}</span>
      </>
    );
  };
  return (
    <motion.section
      className="of-caption"
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.6, bottom: 0.06 }}
      dragSnapToOrigin
      dragMomentum={false}
      onDragEnd={(_, info) => {
        if (direction(info) < 0) open();
      }}
    >
      <button className={`of-dialogue of-caption-${line.kind || "narrative"}`} onClick={advance}>
        <Speaker name={line.speaker} />
        {reveal(text, 0)}
        {translation && <small className="of-translation">{reveal(translation, text.length)}</small>}
        {note && <span className="of-note">{reveal("（" + note + "）", text.length)}</span>}
      </button>
      <footer>
        <button onClick={open}>
          <PiCaretUpLight />
          上滑看全文
        </button>
        <span>
          {index + 1} / {total}
        </span>
        <button onClick={advance}>
          {canContinue && !typing ? "接戏" : "点一下继续"}
          <PiCaretDownLight />
        </button>
      </footer>
    </motion.section>
  );
}

type ReaderProps = {
  stop: () => void;
  tools: () => void;
  selectLine: (l: Line) => void;
  speak: (text: string) => void;
  full: boolean;
  lines: Line[];
  stream: number | null;
  version: number;
  count: number;
  draft: string;
  editing: boolean;
  scene: Scene;
  edit: (editing: boolean) => void;
  setDraft: (draft: string) => void;
  setMode: (mode: Mode) => void;
  switchVersion: (index: number) => void;
  reroll: () => void;
  send: (text?: string) => void;
  openBook: () => void;
  menu: () => void;
  displayRules?: Settings["displayRules"];
};

export function Reader({
  full,
  lines,
  stream,
  version,
  count,
  draft,
  editing,
  scene,
  edit,
  setDraft,
  setMode,
  stop,
  tools,
  selectLine,
  speak,
  switchVersion,
  reroll,
  send,
  openBook,
  menu,
  displayRules = [],
}: ReaderProps) {
  const hold = useRef<number>();
  const drag = useDragControls();
  const position = useAnimationControls();
  const snap = full ? "0%" : "44%";
  useEffect(() => {
    void position.start({ y: snap });
  }, [position, snap]);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const [revision, setRevision] = useState("");
  const busy = stream !== null;
  const value = editing ? revision : draft;
  const collapse = () => {
    input.current?.blur();
    setMode(full ? "half" : "caption");
  };
  const lastUser = lines.map((line) => line.speaker).lastIndexOf("你");

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    if (follow.current) el.scrollTop = el.scrollHeight;
  }, [stream, lines, full, editing]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const resize = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  return (
    <>
      <motion.section
        className="of-reader"
        data-full={full}
        initial={{ y: "80%" }}
        animate={position}
        transition={{ duration: 0.28, ease: "easeOut" }}
        drag="y"
        dragListener={false}
        dragControls={drag}
        dragMomentum={false}
        onDragEnd={(_, info) => {
          if (direction(info) > 0) collapse();
          else if (direction(info) < 0 && !full) setMode("full");
          else void position.start({ y: snap });
        }}
      >
        <div className="of-handle" onPointerDown={(e) => drag.start(e)}>
          <button aria-label="收起" onClick={collapse}>
            <PiCaretDownLight />
          </button>
          {full ? (
            <>
              <div>
                <span>第 {scene.act} 幕</span>
                {rooms[scene.room]}
              </div>
              <button aria-label="打开设定册" onClick={openBook}>
                <PiKeyholeLight />
              </button>
              <button aria-label="菜单" onClick={menu}>
                <PiDotsThreeLight />
              </button>
            </>
          ) : (
            <button aria-label="展开全文" onClick={() => setMode("full")}>
              <PiCaretUpLight />
            </button>
          )}
        </div>
        <div
          className="of-prose"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
          }}
          onPointerDown={(e) => {
            if (!full) drag.start(e);
          }}
        >
          {lines.map(({ speaker, text, action }, i) => {
            const paragraphs = (i === lines.length - 1 && busy ? text.slice(0, stream) : text).split("\n");
            const blocks = speaker === "祂" ? proseBlocks(paragraphs.join("\n"), displayRules) : [];
            return (
              <div
                onPointerDown={() => {
                  hold.current = window.setTimeout(() => selectLine(lines[i]), 580);
                }}
                onPointerUp={() => clearTimeout(hold.current)}
                onPointerMove={() => clearTimeout(hold.current)}
                onPointerCancel={() => clearTimeout(hold.current)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  selectLine(lines[i]);
                }}
                className="of-line"
                data-by={speaker}
                key={i}
              >
                <div className="of-by">
                  <Speaker name={speaker} />
                  {!busy && (
                    <>
                      <button aria-label="段落操作" onClick={() => selectLine(lines[i])}>
                        ···
                      </button>
                      {speaker === "祂" && (
                        <button aria-label="朗读" onClick={() => speak(text)}>
                          ♪
                        </button>
                      )}
                    </>
                  )}
                </div>
                {lines[i].thought && (
                  <details>
                    <summary>思考</summary>
                    {lines[i].thought}
                  </details>
                )}
                {speaker === "祂" ? blocks.map((block, j) => <div className={`of-prose-block of-${block.kind}`} key={j}>
                  <p>{block.text}</p>{block.translation && <small className="of-translation">{block.translation}</small>}
                </div>) : paragraphs.map((paragraph, j) => paragraph && <p key={j} className={/^\[状态\]|^【状态】/.test(paragraph) ? "of-state" : ""}>{paragraph}</p>)}
                {action && <p className="of-note">{action}</p>}
              </div>
            );
          })}
          {count > 0 && (
            <div className="of-versions">
              <button
                aria-label="上一版"
                disabled={busy || editing || !version}
                onClick={() => switchVersion(version - 1)}
              >
                <PiCaretLeftLight />
              </button>
              {version + 1} / {count}
              <button
                aria-label="下一版"
                disabled={busy || editing || version + 1 === count}
                onClick={() => switchVersion(version + 1)}
              >
                <PiCaretRightLight />
              </button>
            </div>
          )}
        </div>
      </motion.section>
      <div className="of-compose">
        <div>
          {busy ? (
            <button onClick={stop}>停止生成</button>
          ) : editing ? (
            <button onClick={() => edit(false)}>取消改写</button>
          ) : (
            <>
              <button onClick={tools} aria-label="帮我说与快捷动作">
                ＋
              </button>
              <button
                disabled={busy || !count}
                onClick={() => {
                  follow.current = true;
                  reroll();
                }}
              >
                <PiArrowClockwiseLight />
                重说
              </button>
              <button
                disabled={busy || lastUser < 0}
                onClick={() => {
                  setRevision(lines[lastUser].original ?? lines[lastUser].text);
                  edit(true);
                  input.current?.focus();
                }}
              >
                <PiPencilSimpleLight />
                改写
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  follow.current = true;
                  send();
                }}
              >
                <PiCaretDoubleRightLight />
                继续
              </button>
            </>
          )}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || !value.trim()) return;
            follow.current = true;
            send(value.trim());
          }}
        >
          <input
            ref={input}
            value={value}
            readOnly={busy}
            maxLength={12000}
            aria-label="回应"
            placeholder="写下你的回应…"
            enterKeyHint="send"
            onChange={(e) => (editing ? setRevision : setDraft)(e.target.value)}
          />
          {editing && (
            <button type="button" aria-label="取消改写" onClick={() => edit(false)}>
              取消
            </button>
          )}
          {busy ? (
            <button type="button" aria-label="停止" onClick={stop}>
              停
            </button>
          ) : (
            <button aria-label={editing ? "确认改写" : "发送"} disabled={busy || !value.trim()}>
              <PiArrowUpLight />
            </button>
          )}
        </form>
      </div>
    </>
  );
}
