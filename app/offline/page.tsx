"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { PiDotsThreeLight, PiKeyholeLight } from "react-icons/pi";
import { TbCandle } from "react-icons/tb";
import { dialogueId, MusicBar, Sound, useSound } from "./Sound";
import { jsonFetch } from "@/lib/api";
import { loadSession, ref, upload } from "./api";
import type { ActionEvent as Event } from "./scene";
import Interaction, { translate } from "./Interaction";
import { haptic } from "@/lib/haptic";
import { Chess } from "chess.js";
import Stage from "./Stage";
import { storyPhoto } from "./photo";
import Book, { type Page } from "./Book";
import { Reader, Caption, type Mode } from "./Reader";
import Lobby, { Options } from "./Lobby";
import { hydrate } from "./settings";
import { captionPages, completeProse, firstPageOfLastReply, speakableProse, type Line } from "./presentation";
import { rooms, lightNames, weatherNames, type Scene } from "./scene";
import { useWindowModel } from "@/lib/window-model";
import { endSession, persist, persistLater, remember, saveSession, storyLines, turn, type Session, type Action } from "./api";
import { tavernPages, tavernSpeech, useTavernLines } from "./TavernMessage";
import "./offline.css";

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "没有接上，请稍后再试";
}

export default function Offline() {
  const [session, set] = useState<Session>();
  return (
    <MotionConfig reducedMotion="user">
      <main className="offline">{session ? <PlayRoom initial={session} /> : <Lobby play={set} />}</main>
    </MotionConfig>
  );
}

function PlayRoom({ initial }: { initial: Session }) {
  const router = useRouter();
  const [game] = useState(() => new Chess());
  useEffect(() => {
    let live = true;
    type Battery = { charging: boolean; level: number };
    const nav = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    nav
      .getBattery?.()
      .then((b) => {
        if (live && !b.charging && b.level <= 0.2) warn("电量较低，3D 舞台会加快耗电");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const choice = useWindowModel(initial.windowId);
  const [session, setSession] = useState(initial);
  const [settings, change] = useState(() => {
    const profile = hydrate(initial.profile);
    remember(profile);
    return profile;
  });
  const [book, showBook] = useState<Page | null>(null);
  const [menu, showMenu] = useState(false);
  const [end, showEnd] = useState(false);
  const [summary, setSummary] = useState("");
  const [running, working] = useState(false);
  // 进来时祂还在写（离开前发出的那段，后端接着写完会自己存）：先等它写完。
  const [waiting, wait] = useState(!!initial.writing);
  const busy = running || waiting;
  const [pending, preview] = useState<Line[] | null>(null);
  const [draft, setDraft] = useState(initial.draft);
  const [editing, edit] = useState(false);
  const [error, warn] = useState("");
  const [intro, setIntro] = useState(true);
  const [viewport, setViewport] = useState<{ height: number; top: number }>();
  const keyboard = !!viewport;
  const [cue, move] = useState<Scene>(),
    [panel, stage] = useState(false),
    [carry, keep] = useState(true),
    [facts, confirmFact] = useState<string[]>([]);
  const abort = useRef<AbortController>(),
    started = useRef(false);
  const { turns } = session,
    scene = cue || session.scene;
  const last = turns[turns.length - 1];
  const version = last?.version ?? 0;
  const [interact, interacting] = useState<string>(),
    [walk, stroll] = useState(false),
    [photo, hide] = useState(false),
    [capture, snap] = useState(0),
    [image, picture] = useState(""),
    [replay, watch] = useState(false);
  const [idle, rest] = useState<Scene>();
  const [soundOpen, music] = useState(false),
    [tools, quick] = useState(false),
    [line, selectLine] = useState<Line>(),
    [marks, showMarks] = useState(false);
  const [failed, retry] = useState<{ action: Action; text: string; reply: string; event?: Event }>();
  const mood = last?.versions[version].mood || "neutral",
    sound = useSound(settings.audio, scene, mood, warn, settings.displayRules);
  const saved = useMemo(() => storyLines(session, settings.slots.Greeting), [session, settings.slots.Greeting]);
  const shown = useMemo<Line[]>(
    () => pending ?? (waiting ? [...saved, { speaker: "祂", text: "祂还在写…", transient: true }] : saved),
    [pending, waiting, saved],
  );
  const lines = useTavernLines(shown, settings, {
    char: settings.charName || session.names?.char || session.name || "祂",
    user: settings.userName || session.names?.user || "你",
  }, warn);
  const [mode, modeChange] = useState<Mode>(lines.length ? "caption" : "half");
  const captionLimit = typeof window === "undefined" ? 100 : Math.max(24, Math.min(100, Math.floor(
    ((window.innerWidth - 54) / settings.stage.font) *
    ((window.innerHeight * settings.stage.height / 100 - 64) / (settings.stage.font * settings.stage.leading)),
  )));
  const captionEntries = useMemo(() => lines.flatMap<Line & { sourceIndex?: number }>((line, sourceIndex) => {
    if (line.speaker !== "祂") return [{ ...line, sourceIndex, captionPage: 1, captionTotal: 1 }];
    if (line.rich) {
      if (typeof document === "undefined") return [{ ...line, sourceIndex }];
      const pages = tavernPages(line.text, line.character, captionLimit);
      let dialogue = 0;
      return pages.length ? pages.map((html, pageIndex) => {
        const box = document.createElement("div");
        box.innerHTML = html;
        box.querySelectorAll("style, .of-translation, details:not([open]) > :not(summary)").forEach(node => node.remove());
        box.querySelectorAll("br, p, li, div").forEach(node => node.after(document.createTextNode("\n")));
        const speech = speakableProse(box.textContent || "", true, settings.displayRules);
        return {
          ...line, pageHTML: html, sourceIndex, captionPage: pageIndex + 1, captionTotal: pages.length,
          ...(speech ? { kind: "dialogue" as const, speech, voiceId: dialogueId(String(sourceIndex), dialogue++, speech) } : { kind: undefined }),
        };
      }) : [{ ...line, text: "", sourceIndex }];
    }
    const pages = captionPages(line.text, settings.displayRules, captionLimit);
    if (!pages.length) return [{ ...line, text: "", sourceIndex }];
    let dialogue = 0;
    return pages.map((block, pageIndex) => ({ ...line, voiceId: block.kind === "dialogue" ? dialogueId(String(sourceIndex), dialogue++, block.text) : undefined, text: block.text, translation: block.translation, kind: block.kind, captionPage: pageIndex + 1, captionTotal: pages.length, sourceIndex }));
  }), [lines, settings.displayRules, captionLimit]);
  const [position, setIndex] = useState(() => firstPageOfLastReply(captionEntries));
  const streaming = pending !== null || waiting;
  const index = streaming ? captionEntries.length - 1 : Math.max(0, Math.min(position, captionEntries.length - 1));
  const current = captionEntries[index];
  useLayoutEffect(() => {
    if (!streaming) setIndex(firstPageOfLastReply(captionEntries));
  }, [captionEntries, streaming]);
  const speakingId = sound.speech?.id;
  useEffect(() => {
    if (mode !== "caption" || !speakingId) return;
    const target = captionEntries.findIndex(line => line.voiceId === speakingId);
    if (target >= 0) setIndex(target);
  }, [speakingId, mode, captionEntries]);
  const stop = () => abort.current?.abort();
  const heading = "第 " + scene.act + " 幕 · " + rooms[scene.room];

  useEffect(() => {
    const timer = window.setTimeout(() => setIntro(false), 1700);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!started.current && !initial.writing && !initial.invitationId && !initial.turns.length && !initial.greeting) {
      started.current = true;
      void respond("continue");
    }
  }, []);
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const timer = window.setInterval(() => {
      loadSession(session.sessionId).then((next) => {
        if (!live || next.writing) return;
        live = false;
        clearInterval(timer);
        setSession((prev) => ({ ...next, previous: prev.previous }));
        wait(false);
      }, () => {});
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [waiting, session.sessionId]);
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => warn(""), 4500);
    return () => clearTimeout(timer);
  }, [error]);
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const resize = () => {
      if (view.scale !== 1) return;
      // Standalone Safari can report a visual viewport shorter than the
      // layout viewport even after dismissal. Only constrain an open keyboard.
      const open = window.innerHeight - view.height > 100;
      setViewport(open ? { height: view.height, top: view.offsetTop } : undefined);
    };
    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pageshow", resize);
    view.addEventListener("resize", resize);
    view.addEventListener("scroll", resize);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("pageshow", resize);
      view.removeEventListener("resize", resize);
      view.removeEventListener("scroll", resize);
    };
  }, []);

  async function respond(action: Action, text = "", backup = false, event?: Event) {
    if (busy) return;
    if (settings.audio.auto) sound.unlock();
    rest(undefined);
    retry(undefined);
    modeChange((prev) => prev === "caption" ? "half" : prev);
    if (event?.scene)
      move({ ...scene, ...event.scene, props: event.scene.room ? {} : { ...scene.props, ...event.scene.props } });
    const history = saved.slice();
    if (action === "edit") history.splice(history.map((line) => line.speaker).lastIndexOf("你"));
    if (action === "reroll") history.pop();
    if (text) history.push({ speaker: "你", text });
    let reply = "";
    let visible: string | undefined;
    const paint = () => {
      const complete = settings.preset.stream_openai ? reply.replace(/<[^>]*$/, "") : "";
      if (complete === visible) return;
      visible = complete;
      preview([...history, { speaker: "祂", text: complete, transient: true }]);
    };
    working(true);
    warn("");
    paint();
    try {
      abort.current = new AbortController();
      const next = await turn(
        session,
        choice,
        settings,
        action,
        text,
        (delta) => {
          reply += delta;
          paint();
        },
        warn,
        move,
        abort.current.signal,
        backup,
        event,
      );
      setSession({ ...next, previous: session.previous });
      if (settings.audio.auto) {
        const updated = storyLines(next, settings.slots.Greeting);
        const text = updated.at(-1)?.text || "";
        void sound.speak(lines.at(-1)?.rich ? tavernSpeech(text, next.names?.char) : text, String(updated.length - 1));
      }
    } catch (error) {
      retry({ action, text, reply, event });
      warn(abort.current?.signal.aborted ? "已停止" : messageOf(error));
    } finally {
      working(false);
      move(undefined);
      preview(null);
    }
  }

  function act(event: Event) {
    if (busy) {
      warn("等祂说完这一段");
      return;
    }
    if (settings.stage.vibrate) haptic();
    if (!event.text.startsWith("我们下国际象棋")) interacting(undefined);
    if (walk) {
      if (event.scene) void save({ scene: event.scene });
      return;
    }
    void respond("new", event.text, false, event);
  }
  useEffect(() => {
    if (busy || book || interact !== undefined || photo || replay || panel || menu) return;
    let timer: number;
    const reset = () => {
      rest(undefined);
      clearTimeout(timer);
      timer = window.setTimeout(
        () => {
          rest({
            ...session.scene,
            gaze: "window",
            pose: session.scene.room === "snow" ? "play" : "read",
            pos: "window",
          });
          if (walk) warn("祂停在窗前，轻声说：“过来看看。”");
        },
        walk ? 35000 : 75000,
      );
    };
    reset();
    window.addEventListener("pointerdown", reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
    };
  }, [session, busy, walk, book, interact, photo, replay, panel, menu]);
  useEffect(() => {
    if (!replay) return;
    const steps = session.route || [session.scene];
    let i = 0;
    move(steps[i]);
    const id = window.setInterval(() => {
      i++;
      if (i >= steps.length) {
        watch(false);
        move(undefined);
        snap((n) => n + 1);
      } else move(steps[i]);
    }, 2600);
    return () => window.clearInterval(id);
  }, [session, replay]);
  useEffect(() => {
    if (!settings.stage.clock || busy) return;
    const update = () => {
      const h = new Date().getHours();
      const light = h < 6 || h >= 19 ? "night" : h >= 17 ? "dusk" : "day";
      if (light !== session.scene.light) void save({ scene: { light } });
    };
    const timer = setInterval(update, 60000);
    update();
    return () => clearInterval(timer);
  }, [settings.stage.clock, busy, session]);
  function send(text?: string) {
    if (busy) return;
    if (editing) edit(false);
    if (text) setDraft("");
    void respond(editing ? "edit" : text ? "new" : "continue", text);
  }
  function setMode(next: Mode) {
    if (next === "caption") {
      if (!lines.length) return;
      setIndex(firstPageOfLastReply(captionEntries));
      edit(false);
    }
    modeChange(next);
  }
  async function save(patch: Record<string, unknown>, leave = false) {
    if (busy) return;
    working(true);
    try {
      const next = await saveSession(session, patch);
      if (leave) return router.replace("/");
      if (next.sessionId !== session.sessionId) {
        location.assign("/offline?id=" + next.sessionId);
        return;
      }
      setSession({ ...next, previous: session.previous });
    } catch (e) {
      warn(messageOf(e));
    } finally {
      working(false);
    }
  }
  async function assist(kind: string) {
    quick(false);
    working(true);
    try {
      const result = await jsonFetch<{ text: string }>("/api/offline/assist", {
        method: "POST",
        body: JSON.stringify({ ...ref(session), kind, choice }),
      });
      setDraft(result.text);
    } catch (e) {
      warn(messageOf(e));
    } finally {
      working(false);
    }
  }
  async function finish(seal: boolean) {
    if (busy) return;
    working(true);
    showMenu(false);
    if (!seal) {
      setSummary("");
      showEnd(true);
    }
    try {
      const result = await endSession(session, !seal, choice, { carry, summary, facts });
      if (seal) router.replace("/chat");
      else setSummary(result.summary);
    } catch (error) {
      if (!seal) setSummary(saved.at(-1)?.text || "");
      warn(messageOf(error));
    } finally {
      working(false);
    }
  }
  const full = mode === "full";
  const covered = !!(
    book ||
    end ||
    menu ||
    panel ||
    photo ||
    replay ||
    walk ||
    soundOpen ||
    image ||
    marks ||
    interact !== undefined ||
    tools ||
    line
  );
  const style = {
    ...viewport,
    "--size": settings.stage.font + "px",
    "--leading": settings.stage.leading,
    "--gap": settings.stage.gap + "px",
    "--caption": settings.stage.height + "dvh",
  } as React.CSSProperties;
  return (
    <div
      style={style}
      className="of-room" data-session={session.sessionId} data-room={rooms[scene.room]}
      onPointerDownCapture={() => { if (sound.blocked) sound.toggleMusic(); }}
      data-keyboard={keyboard}
      onKeyDown={(e) => {
        if (!busy && e.key === "Escape") {
          showBook(null);
          showMenu(false);
          showEnd(false);
        }
      }}
    >
      <Stage
        gifts={session.inventory || []}
        scene={cue || idle || scene}
        portrait={settings.portrait}
        talk={!!pending || sound.playing}
        mood={mood}
        capture={capture}
        onPhoto={(url) => {
          hide(false);
          void storyPhoto(url, saved.at(-1)?.text || "", rooms[scene.room]).then(picture, () => picture(url));
        }}
        pick={(e) => {
          if (photo || replay) return;
          if (e.distance) sound.effect("step");
          if (/壁炉/.test(e.name) || e.distance) sound.approach(!e.distance || e.distance === "靠得很近");
          if (e.name === "走近" && walk) {
            rest({ ...scene, pos: "near", pose: "walk" });
            return;
          }
          if (/烛台|玫瑰|花枝/.test(e.name)) return interacting(e.name);
          if (/琴/.test(e.name)) sound.key(7);
          if (/窗/.test(e.name) && !/帘/.test(e.name)) return interacting("窗上写字");
          if (e.name.startsWith("纪念物")) return interacting("随身袋");
          if (e.long && e.name !== "拥抱") {
            setDraft(translate(e, scene).text);
            setMode("half");
            return;
          }
          act(translate(e, scene));
        }}
      />
      {intro && <div className="of-intro">{heading}</div>}
      <div className="of-play" aria-hidden={covered} style={{ visibility: covered ? "hidden" : undefined }}>
        {!full && !keyboard && (
          <header>
            <button disabled={busy} onClick={() => save({ draft }, true)}>
              ‹ 桌面
            </button>
            <div onClick={() => stage(true)}>
              <small>
                {lightNames[scene.light]} · {weatherNames[scene.weather || "clear"]} · 第 {scene.act} 幕
              </small>
              {rooms[scene.room]}
            </div>
            <button aria-label="声音" onClick={() => music(true)}>
              ♪
            </button>
            <button aria-label="阅读设置" onClick={() => showBook("舞台")}>
              <TbCandle strokeWidth={1.35} />
            </button>
            <button aria-label="打开设定册" onClick={() => showBook("设定册")}>
              <PiKeyholeLight />
            </button>
            <button aria-label="菜单" onClick={() => showMenu(true)}>
              <PiDotsThreeLight />
            </button>
          </header>
        )}
        {keyboard && <div className="of-room-name">{rooms[scene.room]}</div>}
        <Reader
            caption={mode === "caption" && current ? (
              <Caption
                key={streaming ? "stream" : `reply-${session.revision}-${index}`}
                line={current}
                index={(current.captionPage || 1) - 1}
                total={current.captionTotal || 1}
                stage={settings.preset.stream_openai && current.sourceIndex === lines.length - 1 ? { ...settings.stage, typing: false } : settings.stage}
                streaming={streaming}
                stop={stop}
                speak={sound.speak}
                speech={sound.speech} failedId={sound.failedId}
                canContinue={index === captionEntries.length - 1}
                open={() => setMode("half")}
                next={() => (index === captionEntries.length - 1 ? setMode("half") : setIndex(index + 1))}
              />
            ) : undefined}
            musicBar={settings.audio.music && <MusicBar sound={sound} />}
            tools={() => quick(true)}
            stop={stop}
            speech={sound.speech} failedId={sound.failedId}
            keyboardHeight={viewport?.height}
            selectLine={selectLine}
            speak={sound.speak}
            {...{ full, lines, version, busy, streaming, setMode, draft, editing, edit, send, scene }}
            setDraft={setDraft}
            count={last?.versions.length ?? 0}
            switchVersion={(v) => void save({ version: v })}
            reroll={() => void respond("reroll")}
            openBook={() => showBook("设定册")}
            menu={() => showMenu(true)}
            displayRules={settings.displayRules}
          />
      </div>
      {menu && (
        <div className="of-shade" onClick={() => showMenu(false)}>
          <div className="of-menu" role="dialog" aria-label="离场">
            <button onClick={() => interacting("")}>互动 · 宫殿地图</button>
            <button
              onClick={() => {
                showMenu(false);
                stage(true);
              }}
            >
              舞台
            </button>
            <button onClick={() => hide(true)}>拍照</button>
            <button onClick={() => stroll(true)}>散步</button>
            <button onClick={() => watch(true)}>镜头回放</button>
            <button onClick={() => location.assign("/offline")}>场次大厅</button>
            <button onClick={() => showMarks(true)}>书签与摘抄</button>
            <button disabled={busy} onClick={() => void save({ draft }, true)}>
              暂时离开
            </button>
            <button disabled={busy || !last} onClick={() => void finish(false)}>
              散场
            </button>
            <button onClick={() => showMenu(false)}>取消</button>
          </div>
        </div>
      )}
      {interact !== undefined && (
        <Interaction
          game={game}
          session={session}
          first={interact}
          act={act}
          close={() => interacting(undefined)}
          note={sound.key}
          play={() => {
            sound.unlock();
            change({ ...settings, audio: { ...settings.audio, music: true } });
          }}
          draft={(text) => {
            interacting(undefined);
            setDraft(text);
            setMode("half");
          }}
        />
      )}
      {walk && (
        <div className="of-photo">
          <button onClick={() => interacting("")}>地图</button>
          <button onClick={() => stroll(false)}>结束散步</button>
        </div>
      )}
      {photo && (
        <div className="of-photo">
          <button onClick={() => hide(false)}>返回</button>
          <button onClick={() => snap((n) => n + 1)}>快门</button>
        </div>
      )}
      {replay && (
        <div className="of-photo">
          <button
            onClick={() => {
              watch(false);
              move(undefined);
            }}
          >
            结束回放
          </button>
        </div>
      )}
      {image && (
        <aside className="of-book">
          <nav>
            <button onClick={() => picture("")}>返回</button>
          </nav>
          <img alt="这一刻" style={{ maxHeight: "65dvh", margin: "auto" }} src={image} />
          <p>{saved.at(-1)?.text.slice(0, 120)}</p>
          <button
            onClick={async () => {
              try {
                const file = new File([await (await fetch(image)).blob()], "场景.jpg", { type: "image/jpeg" });
                const cover = await upload(file);
                await save({ cover });
                picture("");
              } catch (e) {
                warn(messageOf(e));
              }
            }}
          >
            存进回忆册
          </button>
          <a href={image} download="线下.jpg">
            保存照片
          </a>
          <button
            onClick={async () => {
              try {
                const file = new File([await (await fetch(image)).blob()], "场景.jpg", { type: "image/jpeg" });
                await navigator.share({ text: saved.at(-1)?.text.slice(0, 120), files: [file] });
              } catch {
                warn("未分享，可直接保存照片");
              }
            }}
          >
            分享这一段
          </button>
        </aside>
      )}
      {failed && (
        <div className="of-retry">
          <details>
            <summary>未保存的片段</summary>
            {failed.text && <p>你写的「{failed.text}」</p>}
            {completeProse(failed.reply) || "未收到完整正文"}
          </details>
          <button disabled={busy} onClick={() => respond(failed.action, failed.text, false, failed.event)}>
            重试
          </button>
          <button disabled={busy} onClick={() => respond(failed.action, failed.text, true, failed.event)}>
            改用副接口
          </button>
          <button onClick={() => retry(undefined)}>×</button>
        </div>
      )}
      {tools && (
        <div className="of-shade" onClick={() => quick(false)}>
          <div className="of-menu">
            <button onClick={() => assist("line")}>帮我说</button>
            {[
              "$ 调整剧情：",
              "（我向祂伸出手）",
              scene.room === "snow" ? "我拨了一下竖琴" : "我走到窗边",
              "我想去" + rooms[scene.room === "dome" ? "bed" : "dome"],
            ].map((t) => (
              <button key={t} onClick={() => setDraft(t)}>
                {t.startsWith("$") ? "OOC · 剧情控制" : t}
              </button>
            ))}
            <button>取消</button>
          </div>
        </div>
      )}
      {line && (
        <div className="of-shade" onClick={() => selectLine(undefined)}>
          <div className="of-menu">
            <button onClick={() => navigator.clipboard.writeText(line.text).catch(() => warn("复制失败"))}>
              复制
            </button>
            <button onClick={() => sound.speak(line.rich ? tavernSpeech(line.text, line.character) : line.text, String(lines.indexOf(line)))}>朗读</button>
            <button onClick={() => save({ mark: line.text })}>
              {session.marks?.includes(line.text) ? "取消书签" : "收藏书签"}
            </button>
            {line.index !== undefined && (
              <>
                <button
                  onClick={() => {
                    const text = prompt("编辑段落", line.original || line.text);
                    if (text)
                      void save({ operation: "edit", index: line.index, user: line.speaker === "你", text });
                  }}
                >
                  编辑
                </button>
                <button onClick={() => save({ operation: "branch", index: line.index })}>从这里分支</button>
                <button
                  onClick={() => {
                    if (confirm("删除这一轮？")) void save({ operation: "delete", index: line.index });
                  }}
                >
                  删除这一轮
                </button>
              </>
            )}
            <button>取消</button>
          </div>
        </div>
      )}
      {marks && (
        <aside className="of-book">
          <nav>
            <button onClick={() => showMarks(false)}>完成</button>
          </nav>
          <h1>书签与摘抄</h1>
          {!session.marks?.length && <small>长按正文可收藏。</small>}
          {session.marks?.map((m, i) => (
            <button className="of-row" key={i} onClick={() => selectLine({ text: m, speaker: "旁白" })}>
              {m}
            </button>
          ))}
        </aside>
      )}
      {soundOpen && (
        <Sound
          sound={sound}
          mix={settings.audio}
          change={(audio) => change({ ...settings, audio })}
          close={() => {
            music(false);
            void persist(settings).catch((e) => warn(e.message));
          }}
        />
      )}
      {panel && (
        <aside className="of-book">
          <nav>
            <button onClick={() => stage(false)}>完成</button>
          </nav>
          <h1>舞台</h1>
          <button
            onClick={() => {
              stage(false);
              interacting("");
            }}
          >
            宫殿地图与互动
          </button>
          <label className="of-row">
            <input
              type="checkbox"
              checked={settings.stage.clock}
              onChange={(e) => {
                const next = { ...settings, stage: { ...settings.stage, clock: e.target.checked } };
                change(next);
                void persist(next).catch((e) => warn(messageOf(e)));
              }}
            />
            同步现实时间
          </label>
          <h2>房间</h2>
          <Options values={rooms} value={scene.room} onSelect={(room) => save({ scene: { room } })} />
          <h2>时间与灯光</h2>
          <Options values={lightNames} value={scene.light} onSelect={(light) => save({ scene: { light } })} />
          <h2>镜头</h2>
          <Options
            values={{ wide: "全景", near: "近景", window: "窗边" }}
            value={scene.cam}
            onSelect={(cam) => save({ scene: { cam } })}
          />
          <h2>天气</h2>
          <Options
            values={weatherNames}
            value={scene.weather || "clear"}
            onSelect={(weather) => save({ scene: { weather } })}
          />
          <h2>道具</h2>
          {Object.entries({
            candlesOn: "烛火",
            ...(["bed", "wt"].includes(scene.room) ? { fireOn: "壁炉", curtainOpen: "窗帘" } : {}),
            ...(scene.room === "dome" ? { fountainOn: "喷泉" } : {}),
          }).map(([key, name]) => (
            <label className="of-row" key={key}>
              <input
                type="checkbox"
                checked={!!(scene.props?.[key] ?? ["candlesOn", "fireOn"].includes(key))}
                onChange={(e) => save({ scene: { props: { [key]: e.target.checked } } })}
              />
              {name}
            </label>
          ))}
          <label className="of-row">
            <input
              type="checkbox"
              checked={settings.stage.auto}
              onChange={(e) => {
                const next = { ...settings, stage: { ...settings.stage, auto: e.target.checked } };
                change(next);
                void persist(next).catch((e) => warn(messageOf(e)));
              }}
            />
            自动跟剧情
          </label>
        </aside>
      )}
      {end && (
        <div className="of-shade of-end">
          <section role="dialog" aria-label="散场小结">
            <div className="of-seal" aria-hidden />
            <h1>这一夜</h1>
            <small>
              {rooms[scene.room]} · 第 {scene.act} 幕
            </small>
            <textarea
              aria-label="火漆小结"
              disabled={busy}
              placeholder="正在写下这一场…"
              value={summary}
              onChange={(e) => {
                setSummary(e.target.value);
                confirmFact([]);
              }}
            />
            <label>
              <input type="checkbox" checked={carry} onChange={(e) => keep(e.target.checked)} />
              写进前情
            </label>
            {session.memory && (
              <>
                <small>逐条选入 Serein</small>
                {summary
                  .split(/(?<=[。！？])|\n/)
                  .filter(Boolean)
                  .map((f, i) => (
                    <label key={i}>
                      <input
                        type="checkbox"
                        checked={facts.includes(f)}
                        onChange={(e) =>
                          confirmFact(e.target.checked ? [...facts, f] : facts.filter((x) => x !== f))
                        }
                      />
                      {f}
                    </label>
                  ))}
              </>
            )}
            <div>
              <button disabled={busy} onClick={() => showEnd(false)}>
                再待一会儿
              </button>
              <button disabled={busy || !summary} onClick={() => void finish(true)}>
                {busy && summary ? "封存中…" : "封存，回到聊天"}
              </button>
            </div>
          </section>
        </div>
      )}
      {book && (
        <Book
          session={{ ...session, previous: session.previous || initial.previous }}
          save={save}
          start={book}
          close={() => {
            showBook(null);
            persistLater(settings, (e) => warn("设定没存上 · " + messageOf(e)));
          }}
          data={settings}
          change={change}
          choice={choice}
        />
      )}
      {error && (
        <button role="alert" onClick={() => warn("")}>
          {error}
        </button>
      )}
    </div>
  );
}
