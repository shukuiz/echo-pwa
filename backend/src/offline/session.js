import path from "node:path";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DATA_DIR, writeJSONAtomic } from "../storage.js";
import { readChat, withChatLock } from "../chat-store.js";
import { activeWindow } from "../windows-store.js";
import { activeBookIds, loadBooks, packWorldbooks } from "../worldbooks.js";
import { buildSystemPromptParts } from "../prompt.js";
import { roleName } from "../role-name.js";
import { localTime } from "../local-time.js";
import { rooms } from "./scene.js";
import { findScene, sereinCore, writeScene } from "../serein-client.js";
import { linesFor, opening, summaryPrompt } from "./prompt.js";
import { problem, secondaryText } from "./models.js";

const file = path.join(DATA_DIR, "offline", "session.json");
export const fresh = () => ({
  sessionId: randomUUID(),
  revision: 0,
  turns: [],
  scene: opening,
  draft: "",
  greeting: "",
});
export const save = (state) => writeJSONAtomic(file, state, { mode: 0o600 });

export async function readState() {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const state = { session: fresh(), recent: [] };
    await save(state);
    return state;
  }
}

export function check(session, body) {
  if (session.sessionId !== body.sessionId || (body.revision != null && body.revision !== session.revision))
    throw problem("进度已变化，请刷新后再试", 409);
}

export function selectVersion(session, version) {
  const turn = session.turns.at(-1);
  if (!Number.isInteger(version) || !turn?.versions[version]) throw problem("这版回复不存在");
  turn.version = version;
  session.scene = turn.versions[version].scene;
}

export function prepareTurn(session, { mode, userText }) {
  if (!["new", "reroll", "continue", "edit"].includes(mode)) throw problem("请选择有效的接戏方式");
  const turns = session.turns;
  let turn = { at: Date.now(), versions: [], input: "" };
  if (mode === "reroll") {
    if (!turns.length) throw problem("还没有可以重说的段落");
    turn = turns.pop();
  } else if (mode !== "continue") {
    if (typeof userText !== "string" || !userText.trim() || userText.length > 12000)
      throw problem("请填写 1 到 12000 字");
    if (mode === "edit") {
      const index = turns.findLastIndex((row) => row.input);
      if (index < 0) throw problem("还没有可以改写的回应");
      turns.splice(index);
    }
    turn.input = userText.trim();
  }
  const history = linesFor(turns);
  const scene =
    mode === "reroll"
      ? turn.before || history.at(-1)?.scene
      : mode === "edit"
        ? history.at(-1)?.scene
        : session.scene;
  turn.before = scene || session.initial || opening;
  return { turn, history, scene: turn.before };
}

export async function context(chat, query, settings) {
  const [win, online] = await withChatLock(() => Promise.all([activeWindow(), readChat()]));
  const ids = activeBookIds(win);
  const [books, { blocks }] = await Promise.all([loadBooks(new Set(ids)), buildSystemPromptParts()]);
  const card = ids
    .map((id) => books.find((b) => b.id === id))
    .find((b) => b?.format.includes("角色卡") && b.entries.some((entry) => entry.enabled));
  const recent = [
    ...online.messages
      .filter((m) => !m.room)
      .slice(-6)
      .map((m) => m.text),
    query,
  ].join("\n");
  const cardText = card && packWorldbooks([card], [card.id], recent, { limit: chat.worldbookTokenLimit }).text;
  return {
    roleId: card?.id,
    names: { char: roleName(chat, card?.title || "祂"), user: settings?.userName?.trim() || "你" },
    character: [blocks.manual, cardText].filter(Boolean).join("\n\n"),
    persona: [blocks.aboutYou, blocks.persona].filter(Boolean).join("\n\n"),
    online: online.messages,
  };
}

export async function endSession(state, body, chat) {
  const { session, recent } = state;
  const previous = recent.find((item) => item.sessionId === body.sessionId);
  if (previous) return previous;
  check(session, body);
  if (!session.turns.length) throw problem("这一场还没有开始");
  const history = linesFor(session.turns);
  if (session.greeting)
    history.unshift({ at: session.turns[0].at, role: "char", text: session.greeting, scene: opening });
  if (!state.preview) {
    const prompt = summaryPrompt(
      session.names,
      history,
      recent.map((item) => item.summary),
    );
    const summary = await secondaryText(chat, prompt, session.sessionId);
    state.preview = { summary, sessionId: session.sessionId };
    await save(state);
  }
  if (body.preview) return state.preview;
  if (!sereinCore().configured) throw problem("还没有接通 Serein，进度已保留，可以继续接戏", 503);
  const cue = "echo-offline:" + session.sessionId;
  const date = localTime(session.turns[0].at).date;
  let id;
  try {
    // write_scene assigns its own ID. After an ambiguous timeout look it up before retrying.
    if (state.pending) id = await findScene(cue);
    else {
      state.pending = true;
      await save(state);
    }
    id ||= await writeScene({
      title: date + " · 线下",
      content: state.preview.summary,
      date,
      cues: [cue, "线下", ...new Set(history.map((m) => rooms[m.scene.room]))],
    });
  } catch {
    throw problem("Serein 未确认封存，进度已保留，请检查记忆服务后重试", 502);
  }
  const saved = { ...state.preview, id };
  delete state.pending;
  delete state.preview;
  await save({ ...state, session: fresh(), recent: [...recent, saved].slice(-10) });
  return saved;
}
