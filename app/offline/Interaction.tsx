import { useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import type { Session } from "./api";
import { rooms, poster, type Scene, type ActionEvent as Event } from "./scene";
import type { PickEvent } from "./Stage";

export const objects = {
  snow: ["竖琴", "书", "玫瑰", "烛台", "窗", "茶盏", "长椅"],
  bed: ["床", "镜子", "壁炉", "窗帘", "烛台", "小几", "书"],
  wt: ["三头烛台", "镜子", "书", "窗帘", "高窗", "座钟", "扶手椅"],
  dome: ["喷泉", "吊灯", "拱窗", "石柱", "地毯", "雕像"],
};
export function translate(p: PickEvent, s: Scene): Event {
  const name = p.name;
  if (p.distance) return { text: "我走到这里，和祂" + p.distance + "。", scene: { gaze: "camera" } };
  if (["拥抱", "靠肩", "摸头", "牵手"].includes(name))
    return {
      text: { 拥抱: "我轻轻抱住祂。", 靠肩: "我靠在祂肩头。", 摸头: "我摸了摸祂的头发。", 牵手: "我牵住祂的手。" }[
        name
      ]!,
      scene: { gaze: "camera", pose: name === "摸头" ? "bow" : name === "牵手" ? "hold" : "hug", pos: "near" },
    };
  if (/帘|帷幕|窗幔/.test(name)) {
    const open = p.open ?? !s.props?.curtainOpen;
    return { text: open ? "我拉开窗帘。" : "我合上窗帘。", scene: { props: { curtainOpen: open } } };
  }
  if (/壁炉/.test(name))
    return { text: "我给壁炉添了一块木柴。", scene: { props: { fireOn: true }, cam: "near" } };
  if (/喷泉/.test(name))
    return {
      text: s.props?.fountainOn ? "我关上喷泉。" : "我打开喷泉。",
      scene: { props: { fountainOn: !s.props?.fountainOn } },
    };
  if (/椅|床/.test(name))
    return { text: "我在" + name + "边坐下，给祂留出位置。", scene: { pose: "sit", pos: "seat" } };
  if (/镜/.test(name)) return { text: "我透过镜子望着祂的倒影。", scene: { pos: "right", gaze: "camera" } };
  if (/书/.test(name)) return { text: "我翻开书，请祂写下一行字，把那句话读给我听。", scene: { pose: "read" } };
  if (/琴/.test(name)) return { text: "我拨了一下竖琴。", scene: { pose: "play" } };
  if (/茶/.test(name)) return { text: "我替祂添了一盏茶。" };
  return { text: "我轻触了" + name + "。" };
}
type Props = {
  game: Chess;
  session: Session;
  close: () => void;
  act: (event: Event) => void;
  note: (pitch: number) => void;
  play: () => void;
  draft: (text: string) => void;
  first?: string;
};
function Board({ act, game }: { act: Props["act"]; game: Chess }) {
  const [from, select] = useState<Square>(),
    [status, show] = useState("你执白 · 点棋子，再点落位");
  const glyph = { w: "♙♘♗♖♕♔", b: "♟♞♝♜♛♚" };
  function move(square: Square) {
    if (game.isGameOver()) return;
    if (game.get(square)?.color === "w") {
      select(square);
      return;
    }
    if (!from) return;
    try {
      const yours = game.move({ from, to: square, promotion: "q" });
      const choices = game.moves({ verbose: true }).sort((a, b) => Number(!!b.captured) - Number(!!a.captured));
      const theirs = game.isGameOver() ? null : game.move(choices[0]);
      const text =
        "我走 " +
        yours.san +
        (theirs ? "，祂应 " + theirs.san : "") +
        (game.isCheckmate() ? " · 将死" : game.isDraw() ? " · 和棋" : "");
      show(text);
      select(undefined);
      act({ text: "我们下国际象棋。" + text });
    } catch {
      show("这里走不到，再选一格。");
    }
  }
  return (
    <>
      <small>{status}</small>
      <div className="of-chess">
        {game
          .board()
          .flat()
          .map((p, i) => {
            const sq = ("abcdefgh"[i % 8] + (8 - Math.floor(i / 8))) as Square;
            return (
              <button aria-label={sq} aria-pressed={sq === from} key={sq} onClick={() => move(sq)}>
                {p ? glyph[p.color]["pnbrqk".indexOf(p.type)] : ""}
              </button>
            );
          })}
      </div>
      <button
        onClick={() => {
          game.reset();
          select(undefined);
          show("你执白");
        }}
      >
        重新摆棋
      </button>
    </>
  );
}
function Glass({ act, seal }: { act: Props["act"]; seal: boolean }) {
  const started = useRef(false),
    length = useRef(0),
    [ready, set] = useState(false),
    [word, write] = useState("");
  return (
    <>
      <small>{seal ? "沿着火漆画一个圈，封起这封信。" : "在雾气里写字，再告诉祂你写下了什么。"}</small>
      <canvas
        width={640}
        height={360}
        className="of-glass"
        data-seal={seal}
        onPointerDown={(e) => {
          const c = e.currentTarget;
          c.setPointerCapture(e.pointerId);
          started.current = true;
          const ctx = c.getContext("2d")!;
          ctx.beginPath();
          ctx.moveTo(
            (e.nativeEvent.offsetX * 640) / c.clientWidth,
            (e.nativeEvent.offsetY * 360) / c.clientHeight,
          );
        }}
        onPointerMove={(e) => {
          if (!started.current) return;
          const c = e.currentTarget,
            ctx = c.getContext("2d")!;
          ctx.strokeStyle = "#fbf9ec";
          ctx.lineWidth = 6;
          ctx.lineCap = "round";
          ctx.lineTo(
            (e.nativeEvent.offsetX * 640) / c.clientWidth,
            (e.nativeEvent.offsetY * 360) / c.clientHeight,
          );
          ctx.stroke();
          if (++length.current > 8) set(true);
        }}
        onPointerUp={() => {
          started.current = false;
        }}
      />
      {!seal && <input placeholder="我写的是…" value={word} onChange={(e) => write(e.target.value)} />}
      <button
        disabled={!ready}
        onClick={() =>
          act({
            text: seal
              ? "我在火漆上画了一圈，封好给祂的信。"
              : "我在起雾的窗上写下了" + (word || "一个小小的记号") + "。",
            gift: seal ? "信" : undefined,
          })
        }
      >
        {seal ? "封印" : "给祂看"}
      </button>
    </>
  );
}
export default function Interaction({ game, session, act, close, note, play, draft, first }: Props) {
  const scene = session.scene,
    list = objects[scene.room];
  const [selected, set] = useState(first || ""),
    [secret] = useState(() => list[Math.floor(Math.random() * list.length)]),
    [hint, show] = useState("");
  const [melody, compose] = useState<number[]>([]);
  const event = translate({ name: selected }, scene);
  return (
    <aside className="of-book of-interact">
      <nav>
        <button onClick={() => (selected ? set("") : close())}>‹ {selected ? "互动" : "剧场"}</button>
        <button onClick={close}>完成</button>
      </nav>
      <h1>{selected || "与祂一起"}</h1>
      {!selected ? (
        <>
          <h2>走向另一间房</h2>
          <div className="of-map">
            {Object.entries(rooms).map(([id, name]) => (
              <button
                style={{
                  backgroundImage: "linear-gradient(#0002,#0009),url(" + poster(id as Scene["room"]) + ")",
                }}
                key={id}
                disabled={scene.room === id}
                onClick={() =>
                  act({
                    text: "我和祂穿过连廊，走进" + name + "。",
                    scene: { room: id as Scene["room"], pose: "walk" },
                  })
                }
              >
                {name}
              </button>
            ))}
          </div>
          <h2>{rooms[scene.room]}</h2>
          <div className="of-options">
            {list.map((o) => (
              <button key={o} onClick={() => set(o)}>
                {o}
              </button>
            ))}
          </div>
          <h2>一起玩</h2>
          <div className="of-options">
            {["国际象棋", "四手联弹", "找信", "火漆封印", "窗上写字", "随身袋", "八音盒"].map((t) => (
              <button key={t} onClick={() => set(t)}>
                {t}
              </button>
            ))}
          </div>
        </>
      ) : selected === "国际象棋" ? (
        <Board game={game} act={act} />
      ) : selected === "找信" ? (
        <>
          <p>祂藏了一封信。{hint}</p>
          {list.map((name) => (
            <button
              key={name}
              onClick={() =>
                name === secret
                  ? act({ text: "我在" + secret + "旁找到祂藏的信，拆开读信，请写出信的内容。", gift: "信" })
                  : show(name + "旁没有，再看看别处。")
              }
            >
              {name}
            </button>
          ))}
        </>
      ) : selected === "窗上写字" || selected === "火漆封印" ? (
        <Glass act={act} seal={selected === "火漆封印"} />
      ) : selected === "随身袋" ? (
        <>
          {!session.inventory?.length && <p>还没有收下纪念物。</p>}
          {session.inventory?.map((g, i) => (
            <section key={i}>
              <h2>{g.name}</h2>
              <p>{g.origin}</p>
              <button
                onClick={() =>
                  act({ text: "我把" + g.name + "摆在这里。", gift: g.name, source: g.source, place: true })
                }
              >
                摆在这里
              </button>
              <button onClick={() => act({ text: "我拿出" + g.name + "，问祂是否还记得。", source: g.source })}>
                和祂回忆
              </button>
            </section>
          ))}
          <button onClick={() => act({ text: "我把一件小礼物递给祂。", gift: "礼物" })}>送祂礼物</button>
        </>
      ) : selected === "八音盒" ? (
        <button
          onClick={() => {
            play();
            act({ text: "我打开八音盒，请祂和我一起听。" });
          }}
        >
          播放音乐
        </button>
      ) : /琴|联弹/.test(selected) ? (
        <>
          <div className="of-keys">
            {[0, 2, 4, 5, 7, 9, 11].map((n, i) => (
              <button
                key={n}
                onClick={() => {
                  note(n);
                  compose([...melody, n]);
                  if (selected === "四手联弹") setTimeout(() => note(n + 7), 320);
                }}
              >
                {["宫", "商", "角", "清角", "徵", "羽", "变宫"][i]}
              </button>
            ))}
          </div>
          <button
            disabled={!melody.length}
            onClick={() =>
              act({
                text: "我和祂在" + selected + "中奏出一小段旋律，音程是 " + melody.join("、") + "。",
                scene: { pose: "play" },
              })
            }
          >
            听祂回应
          </button>
        </>
      ) : /烛/.test(selected) ? (
        <>
          {[1, 2, 3].map((i) => (
            <button
              key={i}
              onClick={() =>
                act({
                  text: "我点亮第" + i + "根蜡烛。",
                  scene: { props: { candlesOn: true, ["wick" + i]: true } },
                })
              }
            >
              点亮第 {i} 根
            </button>
          ))}
          <button
            onClick={() =>
              act({
                text: "我吹灭烛火。",
                scene: { props: { candlesOn: false, wick1: false, wick2: false, wick3: false } },
              })
            }
          >
            吹灭
          </button>
        </>
      ) : /花|玫瑰/.test(selected) ? (
        <>
          <button onClick={() => act({ text: "我拿起水壶，替玫瑰浇了水。" })}>浇花</button>
          <button
            onClick={() =>
              act({ text: "我剪下一枝玫瑰，送给祂。", gift: "玫瑰", scene: { pose: "bow", gaze: "down" } })
            }
          >
            剪一枝送祂
          </button>
        </>
      ) : (
        <>
          <p>{event.text}</p>
          <button onClick={() => draft(event.text)}>填入输入框</button>
          <button onClick={() => act(event)}>直接做</button>
        </>
      )}
    </aside>
  );
}
