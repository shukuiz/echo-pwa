import { activeWindow } from "../windows-store.js";
import { randomUUID } from "node:crypto";
import { createChatReply } from "../chat-reply.js";
import { isolatedGeneration } from "../generations.js";
import { recallFragments } from "../serein-client.js";
import { buildOfflinePrompt } from "../offline/prompt.js";
import { macros, regexText } from "../offline/tavern.js";
import { chatConfig, connection, modelSettings, nextScene, problem, streamStory } from "../offline/models.js";
import { check, context, endSession, prepareTurn, readState, save, selectVersion } from "../offline/session.js";

// Keep a possible trailing direction out of content frames, including a split "<sc".
function visible(raw) {
  return raw.replace(/(?:^|\n)[ \t]*(?:<s?c?e?n?e?|<scene\b[^\n]*)?\s*$/, "");
}

export default async function offlineRoute(app) {
  // One active room per Echo. Never hold the online chat lock while waiting on a model.
  let busy = false;
  function exclusive(handler) {
    return async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (busy) throw problem("正在接戏或封存，请稍后重试", 409);
      busy = true;
      try { return await handler(req.body || {}, reply, req); }
      finally { busy = false; }
    };
  }
  app.get("/api/offline/models", exclusive(async (_, reply, req) => modelSettings(await chatConfig(req.query))));
  app.put("/api/offline/models", { bodyLimit: 16384 }, exclusive(async body =>
    modelSettings(await chatConfig(body.choice), body)));
  // Parallel mounts (including React Strict Mode) share the initial read.
  let loading;
  const loadSession = exclusive(async () => {
    const { session, pending } = await readState();
    return { ...session, pending: !!pending, windowId: (await activeWindow()).id };
  });
  app.get("/api/offline/session", (req, reply) => {
    reply.header("Cache-Control", "no-store");
    loading ??= loadSession(req, reply).finally(() => { loading = undefined; });
    return loading;
  });
  app.put("/api/offline/session", exclusive(async body => {
    const state = await readState();
    const { session } = state;
    check(session, body);
    if (body.version !== undefined) {
      if (state.pending) throw problem("请先重试封存", 409);
      selectVersion(session, body.version);
      delete state.preview;
    }
    if (typeof body.draft === "string") session.draft = body.draft.slice(0, 12000);
    session.revision++;
    await save(state);
    return session;
  }));
  app.post("/api/offline/end", exclusive(async body => endSession(await readState(), body, await chatConfig(body.choice))));

  app.post("/api/offline/turn", exclusive(async (body, reply) => {
    const state = await readState();
    if (state.pending) throw problem("请先重试封存", 409);
    const { session } = state;
    check(session, body);
    const { turn, history, scene } = prepareTurn(session, body);
    const { settings = {}, mode } = body;
    const chat = await chatConfig(body.choice);
    const cfg = await connection("main", chat);
    const abort = new AbortController();
    const gen = isolatedGeneration({ genId: randomUUID(), timeouts: chat.timeouts, abort: () => abort.abort(), projectReply: visible });
    const stream = createChatReply(reply, gen, { structured: true, onLegacyClose: () => abort.abort() });
    try {
      const query = turn.input || history.at(-1)?.text || settings.slots?.Greeting || "开场";
      const [ctx, fragments] = await Promise.all([context(chat, query, settings),
        recallFragments(query).catch(() => {
          stream.delta("note", "本轮没能读取 Serein 记忆");
          return [];
        })]);
      const { names } = ctx;
      if (!session.turns.length && mode !== "reroll") session.greeting = macros(settings.slots?.Greeting, names);
      session.names = names;
      if (mode !== "reroll") {
        turn.input = regexText(turn.input, settings.regex, 1, names, { isEdit: mode === "edit" });
        turn.display = regexText(turn.input, settings.regex, 1, names, { isMarkdown: true, depth: 1 });
      }
      const messages = buildOfflinePrompt({ ...ctx, history, fragments, scene, userText: turn.input,
        settings: { ...settings, slots: { ...settings.slots, Greeting: session.greeting } } });
      await streamStory(cfg, messages, session.sessionId, settings.preset, abort.signal, text => {
        gen.touch(true);
        if (text) stream.delta("content", text);
      });
      const result = await nextScene(gen.text, scene, chat, session.sessionId, settings.stage?.auto !== false);
      const text = regexText(result.text.trim(), settings.regex, 2, names);
      if (!text) throw problem("祂没有写下正文，请再试一次", 502);
      const display = regexText(text, settings.regex, 2, names, { isMarkdown: true, depth: 0 });
      turn.version = turn.versions.length;
      turn.versions.push({ text, display, scene: result.scene, at: Date.now() });
      session.turns.push(turn);
      session.scene = result.scene;
      if (mode === "new" || mode === "edit") session.draft = "";
      session.revision++;
      delete state.preview;
      abort.signal.throwIfAborted();
      await save(state);
      stream.finalText(display);
      stream.offlineSession(session);
      gen.finish("done");
      stream.finish();
    } catch (error) {
      const message = gen.timeout ? "等待祂的回复超时了" : error.statusCode ? error.message : "这一段没有保存，请重试";
      gen.finish("error");
      stream.finish({ message });
    }
  }));
}
