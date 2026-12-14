import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, type PanInfo } from "framer-motion";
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
import { dialogueId, Wave } from "./Sound";
import { rooms, type Scene } from "./scene";
import type { Settings } from "./settings";
import { proseBlocks, type Line, type ProseBlock } from "./presentation";
import { TavernMessage, tavernSpeech } from "./TavernMessage";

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

type Playback = {
  speak: (text: string | ProseBlock, id?: string) => void;
  speech?: { id: string; playing: boolean };
  failedId?: string;
};

function Reading({ playing, failed }: { playing?: boolean; failed: boolean }) {
  return <span className="of-reading" role="status">
    {failed ? "没读出来 · 点重试" : playing ? <><Wave />正在读</> : <><i />生成中</>}
  </span>;
}

function Thinking() {
  return (
    <span className="of-thinking" aria-label="祂在想">
      <i />
      <i />
      <i />
    </span>
  );
}

export function Caption({
  line,
  index,
  total,
  stage,
  open,
  next,
  streaming,
  stop,
  speak,
  speech, failedId,
  canContinue = index + 1 === total,
}: {
  line: Line;
  index: number;
  total: number;
  stage: Settings["stage"];
  open: () => void;
  next: () => void;
  streaming: boolean;
  stop: () => void;
  canContinue?: boolean;
} & Playback) {
  const text = line.text;
  const note = line.action;
  const translation = line.translation;
  const length = text.length + (note ? note.length + 2 : 0) + (translation?.length || 0);
  const [shown, show] = useState(stage.typing && !streaming ? 0 : length);
  const typing = !line.rich && !streaming && stage.typing && shown < length;
  const id = line.voiceId || text;
  useEffect(() => {
    if (!typing) return;
    const timer = window.setInterval(() => show((i) => i + 1), 1000 / stage.speed);
    return () => clearInterval(timer);
  }, [stage.speed, typing]);
  const advance = () => {
    if (streaming) return;
    if (typing) show(length);
    else next();
  };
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
      <div className="of-by">
        <Speaker name={line.speaker} />
        {line.kind === "dialogue" && (
          <button
            className="of-caption-play"
            aria-label="朗读这一页"
            aria-pressed={speech?.id === id && speech.playing}
            onClick={() => speak({ kind: "dialogue", text: line.speech || text }, id)}
          >
            {speech?.id === id || failedId === id ? <Reading playing={speech?.playing} failed={failedId === id} /> : "♪"}
          </button>
        )}
      </div>
      {streaming && !text ? (
        <div className="of-wait">
          <Thinking />
          祂在想…
        </div>
      ) : line.rich ? (
        <TavernMessage text={text} character={line.character} pageHTML={line.pageHTML} className="of-dialogue" onAdvance={advance} />
      ) : (
        <button className={`of-dialogue of-caption-${line.kind || "narrative"}`} onClick={advance}>
          {reveal(text, 0)}
          {translation && <small className="of-translation">{reveal(translation, text.length)}</small>}
          {note && <span className="of-note">{reveal("（" + note + "）", text.length)}</span>}
        </button>
      )}
      <footer>
        <button onClick={open}>
          <PiCaretUpLight />
          上滑看全文
        </button>
        {streaming ? (
          <button onClick={stop}>停止</button>
        ) : (
          <>
            <span>
              {index + 1} / {total}
            </span>
            <button onClick={advance}>
              {canContinue && !typing ? "接戏" : "点一下继续"}
              <PiCaretDownLight />
            </button>
          </>
        )}
      </footer>
    </motion.section>
  );
}

type ReaderProps = Playback & {
  stop: () => void;
  tools: () => void;
  selectLine: (l: Line) => void;
  caption?: React.ReactNode;
  musicBar?: React.ReactNode;
  keyboardHeight?: number;
  full: boolean;
  lines: Line[];
  busy: boolean;
  streaming: boolean;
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
  busy,
  streaming,
  caption, musicBar,
  speech, failedId,
  keyboardHeight,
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
  const held = useRef(false);
  const origin = useRef({ x: 0, y: 0 });
  const touch = useRef<number>();
  const mini = !!caption;
  useEffect(() => () => clearTimeout(hold.current), []);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const startOfReply = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [revision, setRevision] = useState("");
  const value = editing ? revision : draft;
  const collapse = () => {
    setMode(full ? "half" : "caption");
  };
  const lastUser = lines.map((line) => line.speaker).lastIndexOf("你");

  const lastReply = lines.findLastIndex(line => line.speaker === "祂");
  useLayoutEffect(() => {
    follow.current = true;
    const el = scroll.current;
    const start = startOfReply.current;
    if (!el) return;
    if (streaming) el.scrollTop = el.scrollHeight;
    else if (start) {
      el.scrollTop += start.getBoundingClientRect().top - el.getBoundingClientRect().top;
      follow.current = false;
    }
  }, [streaming, full, mini, lastReply, version]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (streaming && el && follow.current) el.scrollTop = el.scrollHeight;
  }, [lines, streaming, keyboardHeight]);
  useEffect(() => {
    const el = scroll.current;
    const row = startOfReply.current;
    if (!streaming || !el || !row) return;
    const resize = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
    resize.observe(row);
    return () => resize.disconnect();
  }, [streaming, mini, lastReply]);

  return (
    <section className="of-reader" data-full={full} data-mini={mini}>
      {caption || (
        <>
          <motion.div
            className="of-handle"
            onPanEnd={(_, info) => {
              if (direction(info) > 0) collapse();
              else if (direction(info) < 0 && !full) setMode("full");
            }}
          >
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
          </motion.div>
          {musicBar}
          <div
            className="of-prose"
            ref={scroll}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
            }}
            onTouchStart={(e) => {
              touch.current = e.currentTarget.scrollTop <= 0 ? e.touches[0].clientY : undefined;
            }}
            onTouchEnd={(e) => {
              if (touch.current !== undefined && e.changedTouches[0].clientY - touch.current > 58) collapse();
            }}
          >
            {lines.map(({ speaker, text, action, rich, character }, i) => {
              let dialogue = 0;
              const paragraphs = text.split("\n");
              const blocks = speaker === "祂" && !rich ? proseBlocks(text, displayRules) : [];
              return (
                <div
                  onPointerDown={(e) => {
                    held.current = false;
                    origin.current = { x: e.clientX, y: e.clientY };
                    if (busy || (e.target as HTMLElement).closest(".of-by")) return;
                    hold.current = window.setTimeout(() => {
                      held.current = true;
                      selectLine(lines[i]);
                    }, 580);
                  }}
                  onPointerUp={() => clearTimeout(hold.current)}
                  onPointerMove={(e) => {
                    if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 8) {
                      clearTimeout(hold.current);
                    }
                  }}
                  onPointerCancel={() => clearTimeout(hold.current)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    clearTimeout(hold.current);
                    held.current = true;
                    if (!busy) selectLine(lines[i]);
                  }}
                  ref={i === lastReply ? startOfReply : undefined}
                  className="of-line"
                  data-by={speaker}
                  key={i}
                >
                  <div className="of-by">
                    <Speaker name={speaker} />
                    {speaker === "祂" && (
                      <button disabled={busy} onClick={() => speak(rich ? tavernSpeech(text, character) : text, String(i))}>
                        ♪ 整段
                      </button>
                    )}
                    <button disabled={busy} aria-label="段落操作" onClick={() => selectLine(lines[i])}>
                      ···
                    </button>
                  </div>
                  {streaming && i === lines.length - 1 && (rich ? !text : !blocks.length) && <Thinking />}
                  {lines[i].thought && (
                    <details>
                      <summary>思考</summary>
                      {rich ? <TavernMessage text={lines[i].thought || ""} /> : lines[i].thought}
                    </details>
                  )}
                  {rich ? <TavernMessage text={text} character={character} /> : speaker === "祂"
                    ? blocks.map((block, j) => {
                        const id = dialogueId(String(i), dialogue, block.text);
                        const active = speech?.id === id;
                        const className = `of-prose-block of-${block.kind}`;
                        if (block.kind !== "dialogue")
                          return (
                            <div className={className} key={j}>
                              <p>{block.text}</p>
                            </div>
                          );
                        dialogue++;
                        return (
                          <button
                            className={className}
                            key={j}
                            aria-pressed={active && speech.playing}
                            data-reading={active || failedId === id}
                            onClick={() => {
                              if (!held.current) speak(block, id);
                            }}
                          >
                            {block.text}
                            {block.translation && <small className="of-translation">{block.translation}</small>}
                            {(active || failedId === id) && <Reading playing={speech?.playing} failed={failedId === id} />}
                          </button>
                        );
                      })
                    : paragraphs.map(
                        (paragraph, j) =>
                          paragraph && (
                            <p key={j} className={/^\[状态\]|^【状态】/.test(paragraph) ? "of-state" : ""}>
                              {paragraph}
                            </p>
                          ),
                      )}
                  {action && <p className="of-note">{action}</p>}
                </div>
              );
            })}
            {(count > 0 || streaming) && (
              <div className="of-versions" aria-disabled={busy}>
                <button
                  aria-label="上一版"
                  disabled={busy || editing || !version}
                  onClick={() => switchVersion(version - 1)}
                >
                  <PiCaretLeftLight />
                </button>
                {version + 1} / {count || 1}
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
        </>
      )}
      <div className="of-compose">
        {!mini && (
          <div className="of-actions" data-streaming={streaming}>
            {streaming ? (
              <button onClick={stop}>祂在想… · 停止</button>
            ) : editing ? (
              <button onClick={() => edit(false)}>取消改写</button>
            ) : (
              <>
                <button disabled={busy} onClick={tools} aria-label="帮我说与快捷动作">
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
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || !value.trim()) return;
            follow.current = true;
            send(value.trim());
            if (editing) setRevision("");
          }}
        >
          <input
            ref={input}
            value={value}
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
          <button aria-label={editing ? "确认改写" : "发送"} disabled={busy || !value.trim()}>
            <PiArrowUpLight />
          </button>
        </form>
        <small className="of-next" aria-hidden={!streaming}>
          {streaming && "可以先写下一句，等祂说完再发"}
        </small>
      </div>
    </section>
  );
}
