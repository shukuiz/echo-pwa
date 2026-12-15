import { exportStory } from "./exportStory";
import { useState, useEffect } from "react";
import { apiUrl, jsonFetch } from "@/lib/api";
import { useWindowModel } from "@/lib/window-model";
import { rooms, poster, lightNames, weatherNames, type Scene } from "./scene";
import { loadSession, patient, persistLater, remember as rememberSaved, saveSession, storyLines, type Session, type Models } from "./api";
import { hydrate, type Settings } from "./settings";
import Book, { type Page } from "./Book";

type Item = Pick<
  Session,
  "sessionId" | "title" | "created" | "role" | "name" | "scene" | "sealed" | "summary" | "cover"
> & { count: number };
type Library = { items: Item[]; role: string; name: string; windowId: string; profile?: Settings };
const route = (path: string) => location.assign("/offline" + path);
export function Options({
  values,
  value,
  onSelect,
}: {
  values: Record<string, string>;
  value: string;
  onSelect: (v: string) => void;
}) {
  return (
    <div className="of-options">
      {Object.entries(values).map(([k, v]) => (
        <button key={k} aria-pressed={value === k} onClick={() => onSelect(k)}>
          {v}
        </button>
      ))}
    </div>
  );
}
export default function Lobby({ play }: { play: (s: Session) => void }) {
  const [lib, set] = useState<Library>(),
    [error, warn] = useState(""),
    [waiting, wait] = useState(false),
    [query, search] = useState(""),
    [settings, change] = useState<Settings>(),
    [book, open] = useState<Page | null>(null);
  const [go, view] = useState(""),
    [selected, select] = useState<Session>(),
    [busy, work] = useState(false);
  const [scene, stage] = useState<Scene>({ room: "bed", light: "night", cam: "wide", act: 1, weather: "clear" });
  const [memory, remember] = useState(false),
    [index, choose] = useState(0),
    [persona, as] = useState("");
  const choice = useWindowModel(lib?.windowId);
  const fail = (e: unknown) => warn((e as Error).message);
  useEffect(() => {
    let active = true;
    const live = { get active() { return active; } };
    async function start() {
      const params = new URLSearchParams(location.search),
        id = params.get("id"),
        target = params.get("go") || "hall";
      const data = await jsonFetch<Library>("/api/offline/library", { cache: "no-store" });
      if (!active) return;
      const inviteId = params.get("invite");
      if (inviteId) {
        const session = await patient(() => jsonFetch<Session>("/api/offline/sessions", {
          method: "POST", body: JSON.stringify({ inviteId }),
        }), () => wait(true), live);
        if (!active) return;
        history.replaceState(null, "", "/offline?id=" + session.sessionId);
        play({ ...session, profile: hydrate(data.profile) });
        return;
      }
      const current = data.items.find((s) => s.role === data.role && !s.sealed);
      const key = id || (target === "current" ? current?.sessionId : "");
      const next = key ? await loadSession(key) : null;
      if (!active) return;
      if (next && !next.sealed) {
        play(next);
        return;
      }
      set(data);
      const profile = hydrate(data.profile);
      rememberSaved(profile);
      change(profile);
      if (next) select(next);
      view(target === "current" ? "new" : target);
      const room = params.get("room") as Scene["room"];
      if (room && Object.hasOwn(rooms, room)) stage((s) => ({ ...s, room }));
    }
    start().catch(fail);
    return () => {
      active = false;
    };
  }, [play]);
  useEffect(() => {
    if (go !== "new") return;
    let live = true;
    jsonFetch<Models>("/api/offline/models?" + new URLSearchParams(choice)).then((m) => {
      if (live && (!m.main.hasKey || !m.secondary.hasKey)) open("接口");
    }, fail);
    return () => {
      live = false;
    };
  }, [go, choice]);
  if (waiting && !error && !lib)
    return (
      <div className="of-shade">
        <div className="of-menu" aria-live="polite">
          <p>祂还在写上一段…</p>
          <a href="/offline">场次大厅</a>
        </div>
      </div>
    );
  if (error)
    return (
      <div className="of-shade">
        <div className="of-menu">
          <button onClick={() => (lib ? warn("") : location.reload())}>{error} · 返回</button>
          <a href="/offline">场次大厅</a>
        </div>
      </div>
    );
  if (!lib || !settings) return null;
  const greetings = [...new Set([settings.slots.Greeting, ...settings.greetings].filter(Boolean)), ""];
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    work(true);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      work(false);
    }
  }
  function enter(s: Session) {
    history.replaceState(null, "", "/offline?id=" + s.sessionId);
    play(s);
  }
  const list = lib.items.filter((s) => go !== "album" || s.sealed);
  return (
    <section className="of-lobby" aria-busy={busy}>
      <nav>
        <a href={go === "hall" && !selected ? "/" : "/offline"}>
          ‹ {go === "hall" && !selected ? "桌面" : "场次大厅"}
        </a>
        <button onClick={() => open("设定册")}>设定册</button>
      </nav>
      {selected ? (
        <>
          <h1>{selected.title}</h1>
          <div
            className="of-cover"
            style={{
              backgroundImage:
                "url(" +
                (selected.cover ? apiUrl("/api/offline/uploads/" + selected.cover) : poster(selected.scene.room)) +
                ")",
            }}
          />
          <p>{selected.summary}</p>
          {selected.inventory?.map((g, i) => (
            <small key={i}>
              {g.name} · {g.origin}
            </small>
          ))}
          {selected.marks?.map((m, i) => (
            <blockquote key={i}>{m}</blockquote>
          ))}
          <details>
            <summary>重读全文</summary>
            {storyLines(selected, "").map((line, i) => (
              <p key={i}>
                <small>{line.speaker}</small>
                {line.text}
              </p>
            ))}
          </details>
          <button
            className="of-primary"
            onClick={() =>
              run(async () => enter({ ...(await saveSession(selected, { resume: true })), profile: settings }))
            }
          >
            续上这一场
          </button>
          <button
            onClick={() =>
              run(async () => {
                await saveSession(selected, { remember: true });
                location.assign("/chat");
              })
            }
          >
            把回忆卡带回聊天
          </button>
        </>
      ) : go === "new" ? (
        <>
          <h1>今夜，在哪里见</h1>
          <small>一　接通接口　　二　选一间房　　三　推门见祂</small>
          <div className="of-arches">
            {Object.entries(rooms).map(([id, name]) => (
              <button
                key={id}
                aria-pressed={scene.room === id}
                onClick={() => stage({ ...scene, room: id as Scene["room"] })}
              >
                <i style={{ backgroundImage: "url(" + poster(id as Scene["room"]) + ")" }} />
                {name}
              </button>
            ))}
          </div>
          <Options
            values={lightNames}
            value={scene.light}
            onSelect={(v) => stage({ ...scene, light: v as Scene["light"] })}
          />
          <Options
            values={weatherNames}
            value={scene.weather || "clear"}
            onSelect={(weather) => stage({ ...scene, weather })}
          />
          <div className="of-options">
            <button aria-label="上一句" onClick={() => choose((index + greetings.length - 1) % greetings.length)}>
              ‹
            </button>
            <p>{greetings[index] || "让祂即兴开场"}</p>
            <button aria-label="下一句" onClick={() => choose((index + 1) % greetings.length)}>
              ›
            </button>
          </div>
          <label>
            我的人设
            <select value={persona} onChange={(e) => as(e.target.value)}>
              <option value="">沿用设定册</option>
              {settings.personas.map((p, i) => (
                <option key={i}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            与 Serein 共通记忆 · 散场时逐条确认
            <input type="checkbox" checked={memory} onChange={(e) => remember(e.target.checked)} />
          </label>
          <button
            className="of-primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const s = await jsonFetch<Session>("/api/offline/sessions", {
                  method: "POST",
                  body: JSON.stringify({ scene, memory, persona, greeting: greetings[index] || "" }),
                });
                enter({ ...s, profile: settings });
              })
            }
          >
            推门 · {rooms[scene.room]}
          </button>
        </>
      ) : (
        <>
          <h1>{go === "album" ? "回忆册" : "线下"}</h1>
          <div className="of-options">
            <button onClick={() => route("?go=new")}>＋ 新开一场</button>
            {go !== "album" && <button onClick={() => route("?go=album")}>回忆册</button>}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () =>
                set(await jsonFetch<Library>("/api/offline/library?q=" + encodeURIComponent(query))),
              );
            }}
          >
            <input value={query} onChange={(e) => search(e.target.value)} placeholder="搜所有场次里的字" />
            <button>搜索</button>
          </form>
          {!list.length && (
            <>
              <div className="of-cover" style={{ backgroundImage: "url(" + poster("dome") + ")" }} />
              <p>{query ? "没有找到这一句" : "这里还没有留下故事。"}</p>
            </>
          )}
          {[...new Set(list.map((s) => s.role))].map((role) => (
            <section key={role}>
              <h2>{list.find((s) => s.role === role)?.name}</h2>
              {list
                .filter((s) => s.role === role)
                .map((item) => (
                  <article key={item.sessionId}>
                    <button onClick={() => route("?id=" + item.sessionId)}>
                      <i
                        style={{
                          backgroundImage:
                            "url(" +
                            (item.cover ? apiUrl("/api/offline/uploads/" + item.cover) : poster(item.scene.room)) +
                            ")",
                        }}
                      />
                      <span>
                        {item.title} · {item.sealed ? "回看" : "继续"}
                        <small>
                          {new Date(item.created).toLocaleString()} · {item.count} 轮
                        </small>
                        <small>{item.summary}</small>
                      </span>
                    </button>
                    <details>
                      <summary>整理与导出</summary>
                      <div className="of-options">
                        {["txt", "长图", "jsonl"].map((type) => (
                          <button
                            key={type}
                            onClick={() => run(async () => exportStory(await loadSession(item.sessionId), type))}
                          >
                            {type}
                          </button>
                        ))}
                        <button
                          onClick={() =>
                            run(async () => {
                              const title = prompt("场次名", item.title);
                              if (title) {
                                await saveSession(await loadSession(item.sessionId), { title });
                                location.reload();
                              }
                            })
                          }
                        >
                          重命名
                        </button>
                        <button
                          onClick={() =>
                            run(async () => {
                              if (confirm("删除这一场及派生的记忆？")) {
                                await jsonFetch("/api/offline/sessions/" + item.sessionId, { method: "DELETE" });
                                location.reload();
                              }
                            })
                          }
                        >
                          删除
                        </button>
                      </div>
                    </details>
                  </article>
                ))}
            </section>
          ))}
        </>
      )}
      {book && (
        <Book
          start={book}
          data={settings}
          change={change}
          choice={choice}
          close={() => {
            choose(0);
            open(null);
            persistLater(settings, fail);
          }}
        />
      )}
    </section>
  );
}
