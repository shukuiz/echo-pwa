import path from "node:path";
import { readdir, readFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { DATA_DIR, writeJSONAtomic, readJSON } from "../storage.js";
import { activeWindow, loadIndex, windowFile } from "../windows-store.js";
import { mutateChat, withChatLock } from "../chat-store.js";
import { deleteCowatchScene, findScene, writeScene } from "../serein-client.js";
import { localTime } from "../local-time.js";
import { applyScene, rooms } from "./scene.js";
import { fresh, save, readState, context, check } from "./session.js";
import { linesFor, opening, summaryPrompt } from "./prompt.js";
import { problem, secondaryText, chatConfig } from "./models.js";

export const root = path.join(DATA_DIR, "offline");
const backups = path.join(root, "backups");
const store = (file, data) => writeJSONAtomic(file, data, { mode: 0o600 });
const clip = (s, n = 200) =>
  String(s ?? "")
    .trim()
    .slice(0, n);
export async function backup(beforeImport = false) {
  const state = await readJSON(path.join(root, "session.json"), null);
  if (!state) return;
  if (beforeImport) return store(path.join(backups, "before-import.json"), state);
  const file = path.join(backups, localTime(Date.now()).date + ".json");
  if (!(await readJSON(file, null))) await store(file, state);
  const files = (await readdir(backups)).filter((f) => /^\d{4}-\d\d-\d\d.json$/.test(f)).sort();
  for (const name of files.slice(0, -7)) await unlink(path.join(backups, name));
}
export function locate(state, id) {
  const s = state.sessions?.find((s) => s.sessionId === id) || (state.session.sessionId === id && state.session);
  if (!s) throw problem("找不到这一场", 404);
  return s;
}
export async function identity() {
  const win = await activeWindow();
  const ctx = await context(await chatConfig(), "", {});
  return { windowId: win.id, role: ctx.roleId || "default:" + ctx.names.char, name: ctx.names.char };
}
export async function library() {
  const state = await readState(),
    who = await identity();
  state.sessions ??= [];
  state.profiles ??= {};
  if (state.session.turns.length && !state.pending) {
    state.sessions.push({
      ...state.session,
      ...who,
      created: state.session.turns[0].at,
      title: "旧日 · " + rooms[state.session.scene.room],
      initial: opening,
    });
    state.session = fresh();
    delete state.preview;
    await save(state);
  }
  return { state, who };
}
export function listings(state, who, q = "") {
  const items = state.sessions
    .filter(
      (s) =>
        !q ||
        [
          s.title,
          s.greeting,
          s.summary,
          ...s.turns.flatMap((t) => [t.input, ...t.versions.map((v) => v.text)]),
        ].some((v) => v?.includes(q)),
    )
    .map((s) => ({
      sessionId: s.sessionId,
      role: s.role,
      name: s.name,
      title: s.title,
      scene: s.scene,
      created: s.created,
      count: s.turns.length,
      cover: s.cover,
      sealed: s.sealed,
      summary: s.summary || s.turns.at(-1)?.versions[s.turns.at(-1).version]?.display.slice(0, 65) || s.greeting,
    }));
  return { ...who, items, profile: state.profiles[who.role] };
}
export async function create(state, who, b) {
  const scene = applyScene(opening, b.scene);
  if (!scene) throw problem("房间或光线无效");
  scene.act = 1;
  scene.props =
    state.sessions.find((s) => s.role === who.role && s.roomState?.[scene.room])?.roomState[scene.room] || {};
  const s = {
    ...fresh(),
    ...who,
    created: Date.now(),
    scene,
    initial: scene,
    title: clip(b.title) || rooms[scene.room],
    memory: !!b.memory,
    greeting: clip(b.greeting, 12000),
    persona: clip(b.persona, 5000),
    roomState: {},
    marks: [],
    route: [scene],
  };
  for (const item of state.sessions.filter((i) => i.role === s.role).reverse())
    Object.assign(s.roomState, item.roomState);
  s.inventory = structuredClone(state.sessions.find((i) => i.role === s.role && i.inventory)?.inventory || []);
  s.baseInventory = structuredClone(s.inventory);
  s.baseRooms = structuredClone(s.roomState);
  state.sessions.unshift(s);
  await save(state);
  return s;
}
export async function card(s, kind) {
  await mutateChat((chat) => {
    const id = kind + "-" + s.sessionId;
    if (chat.windowId !== s.windowId || chat.messages.some((m) => m.id === id)) return false;
    chat.messages.push({
      id,
      text: s.title,
      role: "echo",
      at: Date.now(),
      status: "done",
      offline: { kind, id: s.sessionId, room: s.scene.room },
    });
  });
}
export async function seal(state, s, b) {
  if (s.sealed) {
    await card(s, "seal");
    return { summary: s.summary };
  }
  check(s, b);
  const lines = linesFor(s.turns);
  if (!lines.length) throw problem("这一场还没有开始");
  if (b.preview) {
    const prompt = summaryPrompt(
      s.names,
      lines,
      state.sessions
        .filter((i) => i.role === s.role && i.summary)
        .map((i) => i.summary)
        .reverse(),
    );
    return { summary: await secondaryText(await chatConfig(b.choice), prompt, s.sessionId) };
  }
  const summary = clip(b.summary, 6000);
  if (!summary) throw problem("请填写小结");
  s.receipts ??= [];
  if (s.memory && Array.isArray(b.facts)) {
    for (const fact of new Set(
      b.facts
        .slice(0, 30)
        .map((f) => clip(f, 2000))
        .filter(Boolean),
    )) {
      let entry = s.receipts.find((r) => r.fact === fact);
      try {
        if (entry?.id) continue;
        if (entry) entry.id = await findScene(entry.cue);
        else {
          entry = { cue: "echo-offline:" + s.sessionId + ":" + randomUUID(), fact };
          s.receipts.push(entry);
          await save(state);
        }
        entry.id ||= await writeScene({
          title: s.title,
          date: localTime(s.created).date,
          content: fact,
          cues: [entry.cue, "线下", rooms[s.scene.room]],
        });
        await save(state);
      } catch {
        throw problem("Serein 未确认写入，已保留进度，请重试", 502);
      }
    }
  }
  Object.assign(s, { summary, sealed: Date.now(), carry: !!b.carry, revision: s.revision + 1 });
  await save(state);
  await card(s, "seal");
  return { summary };
}
export async function remove(state, s) {
  const id = s.sessionId;
  for (const r of s.receipts || []) {
    const key = r.id || (await findScene(r.cue));
    if (key) await deleteCowatchScene(key);
  }
  const clean = (chat) => {
    chat.messages = chat.messages.filter((m) => m.offline?.id !== id);
  };
  await mutateChat(clean);
  await withChatLock(async () => {
    for (const w of (await loadIndex()).windows.filter((w) => w.archivedAt)) {
      const file = windowFile(w.id),
        arch = await readJSON(file, null);
      if (arch?.messages?.some((m) => m.offline?.id === id)) {
        clean(arch);
        await store(file, arch);
      }
    }
  });
  const prune = (data) => {
    data.sessions = data.sessions?.filter((i) => i.sessionId !== id);
    for (const item of data.sessions || []) {
      for (const key of ["baseInventory", "inventory"]) item[key] = item[key]?.filter((g) => g.source !== id);
      for (const turn of item.turns) for (const v of turn.versions) if (v.gift?.source === id) delete v.gift;
    }
    data.recent = data.recent?.filter((i) => i.sessionId !== id);
    if (data.session?.sessionId === id) data.session = fresh();
  };
  for (const name of await readdir(backups).catch(() => [])) {
    const file = path.join(backups, name),
      data = JSON.parse(await readFile(file, "utf8"));
    prune(data);
    await store(file, data);
  }
  prune(state);
  await save(state);
  if (s.cover && /^[a-f0-9-]{36}$/.test(s.cover) && !JSON.stringify(state).includes(s.cover)) {
    await unlink(path.join(root, "uploads", s.cover)).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
  return { ok: true };
}
export async function continuity(role, name) {
  const data = await readJSON(path.join(root, "session.json"), null);
  const items =
    data?.sessions?.filter((s) => s.role === (role || "default:" + name) && s.carry && s.sealed).slice(0, 5) || [];
  return items.length
    ? "【线下前情 · 仅作回忆】\n" +
        items
          .map(
            (s) =>
              localTime(s.created).date +
              " " +
              s.summary.slice(0, 1200) +
              " " +
              (s.inventory || []).map((g) => g.name).join("、"),
          )
          .join("\n")
    : "";
}
export async function invitation(text) {
  if (!/来|一起|带你|去/.test(text) || /睡觉|该睡|早点睡/.test(text)) return;
  const room = /花房|雪庭/.test(text)
    ? "snow"
    : /烛室/.test(text)
      ? "wt"
      : /穹顶/.test(text)
        ? "dome"
        : /卧室/.test(text)
          ? "bed"
          : null;
  if (!room) return;
  const who = await identity(),
    state = await readJSON(path.join(root, "session.json"), {});
  if (state.profiles?.[who.role]?.invite === false) return;
  await mutateChat((chat) => {
    if (chat.windowId !== who.windowId || chat.messages.slice(-30).some((m) => m.offline?.kind === "invite"))
      return false;
    chat.messages.push({
      id: randomUUID(),
      role: "echo",
      at: Date.now(),
      status: "done",
      text: "来" + rooms[room] + "吗？",
      offline: { kind: "invite", room },
    });
  });
}
