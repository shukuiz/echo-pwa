import { inSession } from "../model-usage.js";
import { imports, transcript } from "../offline/imports.js";
import { compose, editPath, restore, rememberGift } from "../offline/turns.js";
import { estTokens } from "../usage.js";
import { secondaryText } from "../offline/models.js";
import { linesFor, opening } from "../offline/prompt.js";
import { assets } from "../offline/assets.js";
import { identity, library, listings, locate, create, remove, seal, card, backup } from "../offline/library.js";
import { applyScene, cuesFor, rooms } from "../offline/scene.js";
import { probeConfig } from "../offline/models.js";
import { authHeaders, getRawConfig } from "../config.js";
import { requestModelText } from "../model-text.js";
import { isSereinGateway } from "../connection.js";
import { activeWindow } from "../windows-store.js";
import { readChat } from "../chat-store.js";
import { randomUUID } from "node:crypto";
import { createChatReply } from "../chat-reply.js";
import { AffectTags, stripAffectTags } from "../affect/tags.js";
import { affectContext, affectEnabled, selectAffectVersion, settleAffect } from "../affect/state.js";
import { isolatedGeneration } from "../generations.js";
import { recallFragments, sereinCore } from "../serein-client.js";

import { macros } from "../offline/tavern.js";
import { runTavern } from "../offline/prompt-worker.js";
import { chatConfig, connection, modelSettings, nextScene, problem, streamStory } from "../offline/models.js";
import { check, context, endSession, prepareTurn, readState, save, selectVersion } from "../offline/session.js";

const affectKey = (session, turn) => JSON.stringify(["offline", session.sessionId, turn?.at]);

export default async function offlineRoute(app) {
  // One active room per Echo. Never hold the online chat lock while waiting on a model.
  // 只锁「写」：生成或封存时，打开、看列表、看场次照常可以；writing 记下正在写的场次。
  let busy = false,
    writing = "";
  const peek = async () => {
    const [state, who] = await Promise.all([readState(), identity()]);
    state.sessions ??= [];
    state.profiles ??= {};
    return { state, who };
  };
  const previousOf = (state, s) =>
    state.sessions?.filter((i) => i.role === s.role && i.sealed && i.carry).map((i) => i.summary);
  function exclusive(handler) {
    return async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (busy) throw problem("正在接戏或封存，请稍后重试", 409);
      busy = true;
      try {
        return await handler(req.body || {}, reply, req);
      } finally {
        busy = false;
      }
    };
  }
  assets(app);
  imports(app);
  const prompts = new Map(),
    running = new Map();
  app.get("/api/offline/prompt/:id", async (req, res) => {
    res.header("Cache-Control", "no-store");
    return { messages: prompts.get(req.params.id) || [] };
  });
  app.post("/api/offline/stop", async (req) => {
    running.get(req.body?.requestId)?.abort();
    return { ok: true };
  });
  app.post(
    "/api/offline/assist",
    exclusive(async (b) => {
      const s = locate(await readState(), b.sessionId);
      check(s, b);
      const instruction =
        b.kind === "book" ? "以角色的口吻，在书页上给我留一段话。" : "代写我的一句回应，只给台词，不控制祂。";
      const lines = linesFor(s.turns)
        .slice(-6)
        .map((m) => m.role + "：" + m.text)
        .join("\n");
      return {
        text: await secondaryText(
          await chatConfig(b.choice),
          instruction + "不催睡，不跳戏。" + JSON.stringify(s.scene) + "\n" + lines,
          s.sessionId, 120000,
          { kind: "线下代写", title: b.kind === "book" ? "书页留言" : "代写回应", windowId: s.windowId },
        ),
      };
    }),
  );
  app.post(
    "/api/offline/import",
    exclusive(async (b) => {
      const { state, who } = await library(),
        turns = transcript(b);
      await backup(true);
      const s = await create(state, who, { title: b.title, greeting: b.greeting, scene: opening });
      s.turns = turns;
      s.names = { char: who.name, user: "你" };
      restore(s);
      await save(state);
      return s;
    }),
  );
  const timer = setInterval(() => {
    if (!busy) backup().catch(() => app.log.warn("线下备份失败"));
  }, 3600000);
  timer.unref();
  app.addHook("onClose", async () => clearInterval(timer));
  let currentLibrary;
  const getLibrary = exclusive(library);
  app.get("/api/offline/library", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    // 正在写时只读不整理旧场次，避免和正在保存的那一场抢文件。
    if (busy && !currentLibrary) {
      const { state, who } = await peek();
      return { ...listings(state, who, req.query.q), writing };
    }
    currentLibrary ??= getLibrary(req, reply).finally(() => {
      currentLibrary = undefined;
    });
    const { state, who } = await currentLibrary;
    return { ...listings(state, who, req.query.q), writing };
  });
  app.put(
    "/api/offline/profile",
    exclusive(async (body) => {
      const { state, who } = await library();
      if (body.beforeImport) await backup(true);
      state.profiles[who.role] = body.profile;
      await save(state);
      return { ok: true };
    }),
  );
  const createSession = exclusive(async (body) => {
      const { state, who } = await library();
      let s;
      if (body.inviteId) {
        const chat = await readChat();
        const message = chat.windowId === who.windowId && chat.messages.find(m => m.id === body.inviteId);
        if (message?.role !== "echo" || message.offline?.kind !== "invite" || !Object.hasOwn(rooms, message.offline.room))
          throw problem("这张线下邀请已不可用", 404);
        s = state.sessions.find(item => item.role === who.role && item.invitationId === message.id);
        if (!s) s = await create(state, who, {
          scene: { room: message.offline.room }, greeting: state.profiles[who.role]?.slots?.Greeting,
          invitationId: message.id,
        });
      } else {
        const { title, scene, greeting, memory, persona } = body;
        s = await create(state, who, { title, scene, greeting, memory, persona });
      }
      return { ...s, writing: writing === s.sessionId, previous: previousOf(state, s) };
  });
  app.post("/api/offline/sessions", async (req, reply) => {
    // 点过的邀请再点「进去」只是打开，不用等锁。
    const inviteId = req.body?.inviteId;
    if (inviteId) {
      const { state, who } = await peek();
      const s = state.sessions.find((item) => item.role === who.role && item.invitationId === inviteId);
      if (s) {
        reply.header("Cache-Control", "no-store");
        return { ...s, writing: writing === s.sessionId, previous: previousOf(state, s) };
      }
    }
    return createSession(req, reply);
  });
  app.get("/api/offline/sessions/:id", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const state = await readState(),
      s = locate(state, req.params.id);
    return {
      ...s,
      profile: state.profiles?.[s.role],
      writing: writing === s.sessionId,
      previous: previousOf(state, s),
    };
  });
  app.delete(
    "/api/offline/sessions/:id",
    exclusive(async (_, reply, req) => {
      const state = await readState();
      prompts.delete(req.params.id);
      return remove(state, locate(state, req.params.id));
    }),
  );
  app.post(
    "/api/offline/probe",
    exclusive(async (body) => {
      const chat = await chatConfig(body.choice),
        key = body.key === "main" ? "main" : "secondary";
      const cfg = await probeConfig(key, chat, body);
      if (body.test) {
        const output = await requestModelText(cfg, [{ role: "user", content: "只答 OK" }], {
          usage: { kind: "接口测试", sessionId: body.sessionId, title: "线下模型测试", via: key === "main" ? "主接口" : "副接口" },
          signal: AbortSignal.timeout(15000),
          disableRecall: true,
        });
        if (!output) throw problem("连接没有返回文字", 502);
        return { ok: true };
      }
      const res = await fetch(cfg.proxyUrl + "/models", {
        headers: authHeaders(cfg),
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw problem("无法拉取模型 · " + res.status, 502);
      const data = await res.json();
      return {
        models: (data.data || data.models || data)
          .map((m) => m.id || m.name || m)
          .filter((m) => typeof m === "string"),
      };
    }),
  );
  app.get("/api/offline/models", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    return modelSettings(await chatConfig(req.query));
  });
  app.put(
    "/api/offline/models",
    { bodyLimit: 16384 },
    exclusive(async (body) => modelSettings(await chatConfig(body.choice), body)),
  );
  // Parallel mounts (including React Strict Mode) share the initial read.
  let loading;
  const loadSession = async () => {
    const { session, pending } = await readState();
    return { ...session, pending: !!pending, windowId: (await activeWindow()).id };
  };
  app.get("/api/offline/session", (req, reply) => {
    reply.header("Cache-Control", "no-store");
    loading ??= loadSession(req, reply).finally(() => {
      loading = undefined;
    });
    return loading;
  });
  app.put(
    "/api/offline/session",
    exclusive(async (body, _reply, req) => {
      const state = await readState();
      const session = locate(state, body.sessionId);
      check(session, body);
      if (session.sealed && !(body.resume || body.title || body.remember)) throw problem("此场已封存");
      if (body.title?.trim()) session.title = body.title.trim().slice(0, 80);
      if (body.remember || body.resume) {
        const who = await identity();
        if (who.role !== session.role) throw problem("请先切换到这场的聊天角色");
        session.windowId = who.windowId;
      }
      if (body.remember) await card(session, "memory");
      if (body.resume && session.sealed) {
        const branch = {
          ...session,
          sessionId: randomUUID(),
          created: Date.now(),
          sealed: undefined,
          summary: "",
          receipts: [],
          carry: false,
          revision: 0,
          title: session.title + " · 续",
        };
        state.sessions.unshift(branch);
        await save(state);
        return branch;
      }
      if (body.operation || body.mark || body.block || body.rolling != null) {
        const profile = state.profiles?.[session.role];
        let edited = body;
        if (body.operation === "edit" && typeof body.text === "string" && body.text.trim() && profile) {
          const names = session.names || { char: profile.charName || session.name || "祂", user: profile.userName || "你" };
          const text = await runTavern("regex", body.text.slice(0, 12000), [profile.regex, ...(profile.rules || [])],
            body.user ? 1 : 2, names, { isEdit: true });
          edited = { ...body, text };
        }
        const updated = editPath(state, session, edited, edited !== body);
        updated.revision++;
        await save(state);
        return updated;
      }
      if (body.cover && /^[a-f0-9-]{36}$/.test(body.cover)) session.cover = body.cover;
      if (body.scene) {
        const next = applyScene(session.scene, body.scene, session.roomState);
        if (!next) throw problem("舞台设置无效");
        session.scene = next;
        (session.roomState ??= {})[next.room] = next.props || {};
        (session.route ??= []).push(next);
      }
      if (body.version !== undefined) {
        if (state.pending) throw problem("请先重试封存", 409);
        selectVersion(session, body.version);
        restore(session);
        delete state.preview;
      }
      if (typeof body.draft === "string") session.draft = body.draft.slice(0, 12000);
      session.revision++;
      await save(state);
      if (body.version !== undefined && affectEnabled(await getRawConfig())) {
        const turn = session.turns.at(-1);
        const roleId = session.role?.startsWith("default:") ? undefined : session.role;
        await selectAffectVersion(roleId, affectKey(session, turn), String(turn.versions[turn.version].at), req.log);
      }
      return session;
    }),
  );
  app.post(
    "/api/offline/end",
    exclusive(async (body) => {
      const state = await readState();
      if (state.sessions?.some((s) => s.sessionId === body.sessionId)) {
        const session = locate(state, body.sessionId),
          who = await identity();
        if (who.role !== session.role) throw problem("请先切换到这场的聊天角色");
        session.windowId = who.windowId;
        return inSession(session, () => seal(state, session, body));
      }
      return endSession(state, body, await chatConfig(body.choice));
    }),
  );

  app.post(
    "/api/offline/turn",
    exclusive(async (body, reply, req) => {
      const state = await readState();
      if (state.pending) throw problem("请先重试封存", 409);
      const session = locate(state, body.sessionId);
      check(session, body);
      if (session.sealed) throw problem("请先续上这一场");
      writing = session.sessionId;
      try {
        return await inSession(session, () => playTurn(state, session, body, reply, req.log));
      } finally {
        writing = "";
      }
    }),
  );

  async function playTurn(state, session, body, reply, log) {
    const replaces = ["edit", "reroll"].includes(body.mode) ? affectKey(session, session.turns.at(-1)) : null;
    const { turn, history } = prepareTurn(session, body);
    if (["reroll", "edit"].includes(body.mode)) restore(session);
    if (body.mode === "new" && body.action)
      turn.action = {
        gift: body.action.gift,
        source: body.action.source,
        place: !!body.action.place,
        scene: body.action.scene,
      };
    const scene = turn.action?.scene
      ? applyScene(turn.before, turn.action.scene, session.roomState)
      : turn.before;
    if (!scene) throw problem("无效动作");
    const { settings = {}, mode } = body;
    const streaming = settings.preset?.stream_openai !== false;
    const chat = await chatConfig(body.choice);
    const cfg = await connection(body.backup ? "secondary" : "main", chat);
    const abort = new AbortController();
    const requestId = String(body.requestId || randomUUID());
    if (body.requestId && session.requestId === body.requestId) throw problem("这一轮已保存，请刷新进度", 409);
    running.set(requestId, abort);
    const visible = (raw) => cuesFor(raw, scene, session.roomState, true).text;
    let cueCount = 0;
    const gen = isolatedGeneration({
      genId: randomUUID(),
      timeouts: chat.timeouts,
      abort: () => abort.abort(),
      projectReply: visible,
    });
    const stream = createChatReply(reply, gen, {
      structured: true,
      detached: !!body.requestId,
      onLegacyClose: () => abort.abort(),
    });
    try {
      let thought = "";
      let bufferedText = "";
      const replyTags = new AffectTags();
      const thoughtTags = new AffectTags();
      const query = turn.input || history.at(-1)?.text || settings.slots?.Greeting || "开场";
      const [ctx, fragments] = await Promise.all([
        context(chat, query, settings),
        !sereinCore().configured
          ? []
          : recallFragments(query).catch(() => {
              stream.delta("note", "本轮没能读取 Serein 记忆");
              return [];
            }),
      ]);
      if (session.role && session.role !== (ctx.roleId || "default:" + ctx.names.char))
        throw problem("请先在聊天切换到这场的角色");
      const { names } = ctx;
      if (settings.charName?.trim()) names.char = settings.charName.trim();
      if (settings.character?.trim()) ctx.character = settings.character;
      if (!session.turns.length && mode !== "reroll")
        session.greeting = macros(session.role ? session.greeting : settings.slots?.Greeting, names);
      session.names = names;
      const ruleList = [settings.regex, ...(settings.rules || [])];
      if (mode === "new" || mode === "edit")
        turn.input = await runTavern("regex", turn.input, ruleList, 1, names, { isEdit: mode === "edit" });
      const affect = await affectContext(chat, ctx.roleId, { replaces, gateway: isSereinGateway(cfg), log });
      const { messages, report, rules, notes, preset, requestMessages } = await compose({
        affect,
        session,
        turn,
        history,
        ctx,
        settings,
        scene,
        fragments,
        mode,
        chat,
        state,
      });
      for (const note of notes) stream.delta("note", note);
      turn.display = await runTavern("regex", turn.input, rules, 1, names, {
        isMarkdown: true,
        depth: 1,
        isEdit: mode === "edit",
      });
      const emit = text => {
        if (!text) return;
        if (!streaming) {
          bufferedText += text;
          return;
        }
        stream.delta("content", text, { affectFlushed: true });
        if (settings.stage?.auto !== false && text.includes(">")) {
          const { cues } = cuesFor(gen.text, scene, session.roomState, true);
          while (cueCount < cues.length) stream.offlineCue(cues[cueCount++]);
        }
      };
      await streamStory(
        cfg,
        requestMessages,
        session.sessionId,
        preset,
        abort.signal,
        (part) => {
          gen.touch(true);
          emit(replyTags.push(part));
        },
        (part) => {
          if (settings.showThought) thought = (thought + thoughtTags.push(part)).slice(0, 16000);
        },
        { title: "第 " + (session.turns.length + 1) + " 回 · " +
            ({ new: "回应", reroll: "重说", edit: "改写", continue: "继续" })[mode],
          via: body.backup ? "副接口" : "主接口" },
        streaming,
      );
      emit(replyTags.push("", true));
      const result = await nextScene(
        streaming ? gen.text : bufferedText,
        scene,
        chat,
        session.sessionId,
        settings.stage?.auto !== false,
        session.roomState,
      );
      const text = stripAffectTags(await runTavern("regex", result.text.trim(), rules, 2, names));
      if (!text) throw problem("祂没有写下正文，请再试一次", 502);
      const display = stripAffectTags(await runTavern("regex", text, rules, 2, names, { isMarkdown: true, depth: 0 }));
      if (thought && rules.some(rule => rule?.placement?.includes(6)))
        thought = stripAffectTags(await runTavern("regex", thought, rules, 6, names));
      turn.version = turn.versions.length;
      let mood = "neutral";
      if (settings.audio?.music || settings.portrait?.kind) {
        const response = await secondaryText(
          chat,
          "只答一个情绪单词 happy sad angry relaxed neutral。" + text.slice(-1500),
          session.sessionId,
          6500,
          { kind: "线下情绪", title: "判断本回情绪" },
        ).catch(() => "");
        mood = response.match(/happy|sad|angry|relaxed/)?.[0] || mood;
      }
      session.usage = (session.usage || 0) + report.tokens + estTokens(text);
      session.requestId = requestId;
      const at = Date.now();
      turn.versions.push({
        ...report,
        thought,
        mood,
        text,
        display,
        cues: result.cues,
        scene: result.scene,
        at,
      });
      rememberGift(session, turn, turn.versions[turn.version]);
      session.turns.push(turn);
      session.scene = result.scene;
      for (const point of [...(result.cues || []).map((c) => c.scene), result.scene]) {
        (session.roomState ??= {})[point.room] = point.props || {};
        (session.route ??= []).push(point);
      }
      if (mode === "new" || mode === "edit") session.draft = "";
      session.revision++;
      delete state.preview;
      abort.signal.throwIfAborted();
      await save(state);
      if (affect) await settleAffect(ctx.roleId, {
        key: affectKey(session, turn), id: String(at), tag: replyTags.tag, interaction: !!turn.input, replaces, log,
      });
      prompts.set(session.sessionId, messages);
      if (prompts.size > 8) prompts.delete(prompts.keys().next().value);
      stream.finalText(display);
      stream.offlineSession(session);
      gen.finish("done");
      stream.finish();
    } catch (error) {
      const message = gen.timeout
        ? "等待祂的回复超时了"
        : error.statusCode
          ? error.message
          : "这一段没有保存，请重试";
      gen.finish("error");
      stream.finish({ message });
    } finally {
      running.delete(requestId);
    }
  }
}
