import { beginUsage, codexTurn } from "../model-usage.js";
import { invitation, invitationsEnabled, continuity } from "../offline/library.js";
import { chatDeltas } from "../chat-deltas.js";
import { legacyCowatch, recentCowatchLine } from "../cowatch-sessions.js";
import { music } from "../music.js";
import { finishMusicReply, musicQuery, searchMusicPrompt } from "../music-actions.js";
// 聊天转发：拼 System Prompt + 最近 20 条消息，流式转发 OpenAI 兼容接口的正文和推理字段
import { getConfig, authHeaders, configForChatModel } from "../config.js";
import { buildSystemPromptParts } from "../prompt.js";
import { activePromptPreset } from "../prompt-presets.js";
import { markTimeGaps, messageTime } from "../time-gaps.js";
import { codexPresetText, composePresetMessages, presetClock, renderPresetEntries } from "../preset-prompt.js";
import { worldbookContext } from "../worldbooks.js";
import { buildUsage, usageFromPayload } from "../usage.js";
import { uid, paths, readJSON, DATA_DIR } from "../storage.js";
import { readChat, mutateChat, chatHistory, withChatLock } from "../chat-store.js";
import { RECAP_HISTORY, recapReference, recapTextForWindow } from "../recap-store.js";
import { generations, cleanGenId, isolatedGeneration } from "../generations.js";
import { classifyReplyError } from "../reply-errors.js";
import { activeWindow, patchActiveWindow } from "../windows-store.js";
import { isSereinGateway, normalizeBaseUrl, usesChatResponses } from "../connection.js";
import { prepareSereinTurn } from "../serein-hook.js";
import { isSwitching } from "../windows.js";
import { planThinking, ThinkSplitter, stripThink, shouldRetryWithoutThinking } from "../thinking.js";
import { codexBridge, codexDeveloperInstructions, codexHistoryItems, gentleCodexError } from "../codex.js";
import { innerVoicePrompt } from "../inner-voice.js";
import { availableSkillsHint, getEnabledSkills, selectedSkillsHint } from "../skills.js";
import { CALL_HINT, chatActionHint, WRITE_LETTER_HINT } from "../echo-actions-hint.js";
import { webSearch, formatResults, WEBSEARCH_HINT, websearchEnabled } from "../websearch.js";
import { updateStep } from "../chat-steps.js";
import { createChatReply } from "../chat-reply.js";
import { cleanStickerLabel, expressionPrompt, filterStickerReply, stickerFreeText, stickerImageContext, userStickerContext } from "../expressions.js";
import { letterChatContext, postOffice } from "../mail/index.js";
import { lehui, LehuiError } from "../lehui.js";
import { notifyReply } from "../reply-notification.js";
import { albumChat } from "../album-chat.js";
import { listPills, pillPromptPrefix } from "../pills.js";
import { eventideEnabled, eventideContext, eventideSettlementPrompt, eventideUserText, scheduleEventideSettlement } from "../eventide.js";
import { cleanPatSuffix, cleanQuote, cleanReactionEmoji, interactionContext, interactionOptions, interactionTarget,
  parseInteractionActions, visibleInteractionText } from "../chat-interactions.js";
import { roleName } from "../role-name.js";
import { affectContext, settleAffect } from "../affect/state.js";
import { affectBackground, stripAffectTags } from "../affect/tags.js";
import { chatTurnInstructions, takeBareTurnData, voiceCandidates } from "../chat-turn-data.js";

function affectTurnKey(win, room, user, userId) {
  const id = userId || clientId(user?.originals?.at(-1)?.id) || clientId(user?.id) || messageTime(user?.at);
  return id ? JSON.stringify(["online", win?.id, room, id]) : null;
}

async function replyInstructions(cfg, body, { roleId, invite, settle, user }) {
  const [settlement, allowInvite] = await Promise.all([
    settle ? eventideSettlementPrompt({ roleId, userText: eventideUserText(user), adult: cfg.eventide.adult }) : "",
    invite ? invitationsEnabled(roleId, roleName(cfg)).catch(() => false) : false,
  ]);
  const voiceBook = body.streamFormat === "ndjson" ? plainText(body.voiceBook).slice(0, 8000).trim() : "";
  return { settlement, invite: allowInvite, instructions: chatTurnInstructions({ settlement, invite: allowInvite, voiceBook, gateway: isSereinGateway(cfg) }), voiceBook };
}

function attachReplyData(gen, stream, options) {
  const data = stream.turnData() || gen.bareTurnData;
  if (!data) return;
  if (options.voiceBook) gen.voiceTone = voiceCandidates(data.voiceTone);
  if (options.invite) gen.offline = invitation(data.invite);
}

function explicitSearch(message) {
  if (message?.sticker) return "";
  const text = eventideUserText(message).trim().slice(0, 200);
  return /^(?:请|你能|可以|能不能|帮我|给我|帮忙|麻烦)*[，、 ]*(?:联网|上网|百度|谷歌|搜(?:索)?(?:一搜|一下|下)?|查(?:一查|一下|下)|(?:please +)?(?:search|look up)\b)/i.test(text) ? text : "";
}


const emptyAlbumShare = { images: [], note: "" };
const albumReference = (note, text) => note ? `【本轮相册分享】\n${note}\n\n【她说】\n${text}` : text;

async function finishChatActions(gen, stream, body, { mail, album, privatePhoto, allowPat, interaction, target }) {
  const bare = takeBareTurnData(gen.text);
  if (bare.value && !stream.turnData()) gen.bareTurnData = bare.value;
  const parsed = parseInteractionActions(bare.text);
  const seen = parsed.text !== bare.text;
  const text = privatePhoto ? parsed.text.replace(/^[ \t]*\[\[echo:memory:[^\]\n]*\]\][ \t]*$/gm, "") : parsed.text;
  const result = await albumChat.actions(await finishLetterAction(text, gen, mail), album);
  if (result.display) stream.album(result.display);
  stream.finalText(filterStickerReply(result.text, body));
  return {
    seen,
    ...(allowPat !== undefined && parsed.emoji && target ? { reaction: { id: target, emoji: parsed.emoji } } : {}),
    ...(allowPat && parsed.pat ? { patSuffix: interaction.patSuffix } : {}),
  };
}


// 召回信件用：最近几条（她的话为主），只取文字，去掉暗号
const letterQuery = list => list.map((v) => typeof v === "string" ? v.replace(/\[\[echo:[^\]]*\]\]/g, "") : "").join("\n").slice(-1500);
const mailIds = message => (Array.isArray(message?.letterIds) ? message.letterIds : [])
  .filter(id => typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)).slice(-5);
const mailActionHint = async (enabled) => enabled && await postOffice.toolEnabled() ? WRITE_LETTER_HINT : "";
async function finishLetterAction(text, gen, enabled) {
  let note;
  const clean = text.replace(/^[ \t]*\[\[echo:write_letter:([^\]\n]{1,300})\]\][ \t]*$/gm, (_, value) => {
    note ||= value.trim();
    return "";
  });
  if (enabled && note) {
    try {
      const job = await postOffice.enqueue(note, gen.genId);
      if (job) gen.endStep(gen.startStep("write_letter", { name: note }), { text: note });
    } catch (error) {
      gen.endStep(gen.startStep("write_letter", { name: note }), { error: error.message || "没能登记待寄信件" });
    }
  }
  return clean === text ? text : clean.trimEnd();
}

const MAX_HISTORY = RECAP_HISTORY; // 前端按 10 条一块滚动发 20~29 条，开头尽量不变，好命中上游缓存
const MAX_DELETE = 500;
const SEARCH_PREFIX = "[[echo:search:";
/** 前端生成的消息 id：只收短的安全字符，其它一律由后端生成 */
const clientId = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : null);
const enabledPat = (body, secured) => secured && !body.call && !body.room ? body.interactions?.allowPat !== false : undefined;

/** 归一化 base url：去掉末尾斜杠 */
const plainText = (value) => typeof value === "string" ? value : "";

function withImages(messages, images, responses, includeStickers) {
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  return messages.map(({ stickerImages, ...message }, index) => {
    const pictures = [
      ...(index === lastUser ? images : []),
      ...(includeStickers ? stickerImages || [] : []),
    ];
    if (!pictures.length) return message;
    const text = message.content;
    return {
      ...message,
      content: responses
        ? [...(text ? [{ type: "input_text", text }] : []), ...pictures.map((image_url) => ({ type: "input_image", image_url }))]
        : [...(text ? [{ type: "text", text }] : []), ...pictures.map((url) => ({ type: "image_url", image_url: { url } }))],
    };
  });
}

const unsupportedImages = /image|vision|multimodal|modalit|模态|图片|does not support.*content/i;

/** 从 OpenAI / New API / Serein（FastAPI detail）风格的错误体里取出可读原因 */
function upstreamErrorMessage(text) {
  try {
    const j = JSON.parse(text);
    const m =
      j?.error?.message ??
      (typeof j?.detail === "string" ? j.detail : j?.detail?.message) ??
      j?.message ??
      (typeof j?.error === "string" ? j.error : "");
    return typeof m === "string" ? stripAffectTags(m).slice(0, 200) : "";
  } catch {
    return "";
  }
}

function finishUnexpectedReply(req, stream, gen, cause) {
  req.log.error(cause, "chat generation failed");
  const error = classifyReplyError({ status: 500, message: "生成回复时遇到了问题，请稍后重试" });
  stream.finishSteps(error.message);
  gen.finish("error", error);
  stream.finish(error);
}

function storyListeningHint(body, room, scene) {
  if (room || scene || body.call || typeof body.storyTitle !== "string") return "";
  const title = body.storyTitle.replace(/[《》\r\n]/g, "").trim().slice(0, 120);
  return title ? `一起听了《${title}》` : "";
}

function chatUsage(win, gen, scene, room, call, innerVoice, user, worldbooks, parts) {
  const text = String(user?.text || user?.content || "").trim().slice(0, 32);
  const kind = scene ? "乐会" : room ? "一起听歌" : call ? "通话" : "聊天";
  return { kind, ...(innerVoice && { tags: ["心声"] }), via: "主接口", windowId: win?.id,
    msgId: gen.messageId, call: call || undefined, worldbooks: worldbooks.details, parts,
    title: (text ? "回你「" + text + "」" : "回复" + (user?.images?.length ? "图片" : "消息")) + (innerVoice ? " · 心声" : "") };
}

export default async function chatRoute(app, { secured = false, musicService = music, lehuiService = lehui } = {}) {
  app.get("/api/pills", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return listPills();
  });

  // 读取历史聊天记录（供前端初始化）；带 ?since=<上次的 version> 只拿之后的改动（见 chat-store.js）
  app.get("/api/chat/history", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const raw = req.query?.since;
    const since = raw === undefined ? undefined : typeof raw === "string" && raw.length <= 200 ? raw : "";
    return chatHistory(since);
  });

  app.post("/api/chat/action-step", { bodyLimit: 4096 }, async (req, reply) => {
    const { genId, id, kind, status, startedAt, endedAt, name, error } = req.body || {};
    if (!cleanGenId(genId) || typeof id !== "string" || !/^client-[0-9]{1,4}$/.test(id) ||
        !["voice", "shot", "remember", "file", "call"].includes(kind) ||
        !["done", "error"].includes(status) || !Number.isFinite(startedAt) || !Number.isFinite(endedAt)) {
      return reply.code(400).send({ error: "bad_step" });
    }
    const step = {
      type: "step", id, kind, status, startedAt, endedAt,
      durationMs: Math.max(0, endedAt - startedAt),
      title_args: { name: plainText(name).slice(0, 240) },
      detail: status === "error" ? { error: plainText(error).slice(0, 500) || "操作没能完成" } : {},
    };
    const saved = await mutateChat(chat => {
      const message = chat.messages.find(row => row.role === "echo" && row.genId === genId);
      if (!message) return false;
      updateStep(message.steps ||= [], step);
      return true;
    });
    if (!saved) return reply.code(404).send({ error: "no_reply" });
    const gen = generations().get(genId);
    if (gen) updateStep(gen.steps, step);
    return { ok: true };
  });

  app.post("/api/chat/messages", { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const body = req.body || {};
    const id = clientId(body.id);
    const room = body.room === "music" ? "music" : undefined;
    if (room && !secured) return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
    const message = storedUserMessage(body, id, room);
    if (!id || (message.kind !== "pat" && !message.text.trim() && !message.sticker && !message.files?.length && !message.imageCount))
      return reply.code(400).send({ message: "消息为空或格式不正确" });
    try {
      await mutateChat(chat => {
        if (isSwitching() || (body.windowId && body.windowId !== chat.windowId)) {
          throw Object.assign(new Error("聊天窗口已变化，请刷新后再发"), { statusCode: 409 });
        }
        if (chat.messages.some(row => row.id === id)) return false;
        chat.messages.push(message);
      });
      return { ok: true };
    } catch (error) {
      if (error.statusCode === 409) return reply.code(409).send({ message: error.message });
      throw error;
    }
  });

  // 通话结束：聊天里只留一条「通话 3:12」，点开能看这次的文字记录
  app.post("/api/chat/call-log", { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const b = req.body || {};
    const id = clientId(b.id) || uid();
    const dur = Math.max(0, Math.min(6 * 3600, Math.round(Number(b.dur) || 0)));
    const turns = (Array.isArray(b.turns) ? b.turns : []).slice(0, 400)
      .filter((t) => t && (t.role === "user" || t.role === "echo") && typeof t.text === "string")
      .map((t) => ({ role: t.role, text: t.text.slice(0, 4000) }));
    const text = String(b.text || "").slice(0, 40) || "通话";
    await mutateChat((chat) => {
      if (chat.messages.some((m) => m.id === id)) return false;
      const dir = b.dir === "in" ? "in" : "out";
      const missed = b.missed === true;
      chat.messages.push({ id, role: dir === "out" ? "user" : "echo", text, call: { dur, turns, dir, ...(missed ? { missed } : {}) }, at: Date.now(), status: "done" });
    });
    reply.code(201);
    return { ok: true, id };
  });

  // 进行中 / 刚结束的回复：前端回到聊天页、从后台切回来时按 genId 接上
  app.get("/api/chat/active", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return { generations: generations().recent() };
  });
  app.get("/api/chat/generations/:genId", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const g = generations().get(String(req.params.genId || ""));
    if (!g) return reply.code(404).send({ error: "not_found", message: "这条回复已经不在进行中了" });
    return g.snapshot();
  });
  // 「停止」按钮：真正取消上游（离开页面、断网都不会取消）
  app.post("/api/chat/stop", { bodyLimit: 4096 }, async (req, reply) => {
    const g = generations().get(String(req.body?.genId || ""));
    if (!g) return reply.code(404).send({ error: "not_found", message: "这条回复已经结束了" });
    return { ok: true, stopped: g.stop(), status: g.status };
  });

  // 批量删除聊天记录 { ids: string[] }（多选删除 / 重新生成前删旧回复）
  app.delete("/api/chat/messages", { bodyLimit: 64 * 1024 }, async (req, reply) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_DELETE || !ids.every((id) => typeof id === "string" && id.length <= 64)) {
      reply.code(400);
      return { error: "bad_input", message: `ids 需要是 1–${MAX_DELETE} 个消息 id` };
    }
    const drop = new Set(ids);
    const deleted = await mutateChat((chat) => {
      const before = chat.messages.length;
      chat.messages = chat.messages.filter((m) => !drop.has(m.id));
      return before - chat.messages.length || false;
    });
    return { ok: true, deleted: deleted || 0 };
  });

  // 删掉一条消息里的某几个气泡：前端算好剩下的原文 { text }，这里只换文字
  app.patch("/api/chat/messages/:id", { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const id = String(req.params.id || "");
    const text = req.body?.text;
    if (!id || id.length > 64 || typeof text !== "string" || !text.trim() || text.length > 200_000) {
      return reply.code(400).send({ error: "bad_input", message: "需要消息 id 和剩下的文字" });
    }
    const changed = await mutateChat((chat) => {
      const row = chat.messages.find((m) => m.id === id);
      if (!row || row.kind === "pat" || row.interactionOnly || row.status === "streaming") return false;
      row.text = text;
      return true;
    });
    if (!changed) return reply.code(404).send({ error: "not_found", message: "这条消息不在了" });
    return { ok: true };
  });

  app.patch("/api/chat/messages/:id/reaction", { bodyLimit: 4096 }, async (req, reply) => {
    if (!secured) return reply.code(401).send({ message: "表情回应需要后端启用 Echo 登录" });
    const { id } = req.params;
    const value = req.body?.emoji;
    const emoji = cleanReactionEmoji(value);
    if (!id || id.length > 64 || (value !== null && !emoji)) {
      return reply.code(400).send({ message: "请选择可用的回应表情" });
    }
    let wrongWindow = false;
    const result = await mutateChat(chat => {
      wrongWindow = isSwitching() || (req.body?.windowId && req.body.windowId !== chat.windowId);
      if (wrongWindow) return false;
      const message = chat.messages.find(row => row.id === id);
      if (!message || message.kind === "pat" || message.interactionOnly || message.status === "streaming") return false;
      if (emoji) message.reaction = { emoji, at: Date.now() };
      else delete message.reaction;
      return { reaction: message.reaction ?? null };
    });
    if (wrongWindow) return reply.code(409).send({ message: "聊天窗口已变化，请刷新后再回应" });
    if (!result) return reply.code(404).send({ message: "这条消息不在了" });
    return result;
  });

  // 流式聊天。请求体：{ messages: [{role,text}], model?, ids?, genId?, pillIds? }
  // 新版客户端接收 NDJSON，旧版继续接收纯文本。
  // 带 genId（请求 ID）的新客户端：断开连接不取消，后端照样写完并落盘；只有 POST /api/chat/stop 才取消
  app.post("/api/chat", (req, reply) => handleChat(req, reply));
  app.post("/api/prompt-presets/preview", (req, reply) => handleChat(req, reply, undefined, true));
  app.post("/api/lehui/reply", { bodyLimit: 64 * 1024 }, async (req, reply) => {
    if (!secured) return reply.code(401).send({ message: "乐会需要后端启用 Echo 登录" });
    try {
      return await lehuiService.turn(req.body?.lehui, scene => scene.cached
        ? reply.type("application/x-ndjson; charset=utf-8").header("Cache-Control", "no-store").send(JSON.stringify({ type: "lehui_scene", data: scene.cached }) + "\n")
        : handleChat(req, reply, scene), {
        model: req.body?.model, modelConnection: req.body?.modelConnection,
      });
    } catch (error) {
      if (error instanceof LehuiError) return reply.code(error.statusCode).send({ message: error.message });
      throw error;
    }
  });

  async function handleChat(req, reply, scene, preview = false) {
    if (isSwitching()) {
      reply.code(409);
      return { error: "switching", message: "正在换窗，稍等一下再发", kind: "busy", actions: ["retry"] };
    }
    const body = scene ? {
      model: req.body?.model, modelConnection: req.body?.modelConnection,
      streamFormat: "ndjson", chatSteps: true, messages: scene.messages,
    } : req.body || {};
    if (body.replyOnly && body.windowId && (await readChat()).windowId !== body.windowId)
      return reply.code(409).send({ message: "聊天窗口已变化，请刷新后再回复" });
    const cfg = body.modelConnection ? await configForChatModel(body.modelConnection, body.model).catch(() => null) : await getConfig();
    if (!cfg) return reply.code(400).send({ message: "这一个窗口使用的模型连接已不可用" });
    if (body.room === "music" && !secured) return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
    const room = body.room === "music" && body.call !== true ? "music" : undefined;
    const musicTurn = !scene && secured && body.call !== true ? await musicService.turnContext(room, body.musicNow) : { hint: "", allowControl: false };
    const singleTurn = !scene && !room && (body.singleTurn === true || body.call === true);
    const musicHint = singleTurn ? "" : musicTurn.hint;
    const storyHint = storyListeningHint(body, room, scene);
    const preset = await activePromptPreset(cfg);
    if (cfg.apiMode === "codex") return codexChat(req, reply, cfg, musicTurn, musicService, room, secured, body, scene, preset, preview);
    if (!preview && !cfg.apiKey) {
      reply.code(400);
      return { error: "no_key", message: "后端还没有设置 API Key，请先到设置页保存", kind: "login", actions: ["settings"] };
    }
    const base = normalizeBaseUrl(cfg.proxyUrl);
    if (!preview && !/^https?:\/\//i.test(base)) {
      reply.code(400);
      return { error: "bad_base", message: "还没选择接口，或接口地址不是 http(s):// 开头", kind: "param", actions: ["settings"] };
    }

    const searchEnabled = !scene && !singleTurn && body.call !== true && websearchEnabled();
    const skills = scene ? [] : await getEnabledSkills();
    const pickedSkills = selectedSkillsHint(skills, body.skillIds);
    const albumEnabled = !scene && secured && body.call !== true && (await albumChat.settings()).enabled;
    const legacyAlbum = scene || albumEnabled ? { items: [] } : await readJSON(paths.albumIndex(DATA_DIR), { items: [] });
    const recentMine = (legacyAlbum.items || []).filter((item) => item.who === "mine" && Date.now() - item.at < 24 * 3600 * 1000).slice(0, 3);
    const skillBlock = scene ? scene.prompt : availableSkillsHint(skills, { bullet: "· " });
    const interaction = !scene && body.call !== true && !room ? interactionOptions(body.interactions, roleName(cfg)) : null;
    const allowPat = scene ? undefined : enabledPat(body, secured);
    const actionBlock = scene ? "" : chatActionHint(albumEnabled, { call: body.call === true, allowPat }) +
      (searchEnabled ? WEBSEARCH_HINT : "") + await mailActionHint(secured && body.streamFormat === "ndjson" && body.call !== true);
    const skillText = "\n\n" + skillBlock + (scene ? "" : "\n" + actionBlock);
    const albumNote = albumEnabled ? await albumChat.context({ preview, allowLook: !room && !body.regenerate }) :
      recentMine.length ? `她刚往相册里存了 ${recentMine.length} 张截图。` : "";
    const structured = body.streamFormat === "ndjson";
    // 前端带上自己的消息 id，删除 / 重新生成时前后端才对得上；regenerate = 重新生成本轮，用户消息已在记录里
    const ids = body.ids && typeof body.ids === "object" ? body.ids : {};
    const userId = clientId(ids.user);
    const replyId = clientId(ids.echo);
    const genId = cleanGenId(body.genId);
    const workshop = scene?.mode === "workshop";
    const initialOptions = scene?.mode === "spot-options";
    const detached = workshop || initialOptions || scene?.mode === "date" || !!genId;
    const regenerate = body.regenerate === true;
    const incoming = Array.isArray(body.messages) ? body.messages.filter(m => !legacyCowatch(m)) : [];
    // 模型在发送这一刻就定下：生成中途换模型，这条照样用旧模型写完
    const model = body.model || cfg.model;
    const useResponses = usesChatResponses(cfg.provider, model);

    // 最近 20 条历史（含本次用户消息），映射为 OpenAI 消息格式；
    // 只发正文：思考（reasoning / <think>）永远不回传给下一轮
    // 图片（base64 dataURL）只跟本轮这一条走，历史里的图不重发：省 token，也避免超体积
    const lastUserMsg = [...incoming].reverse().find((m) => m?.role === "user");
    const images = (Array.isArray(lastUserMsg?.images) ? lastUserMsg.images : [])
      .filter((s) => typeof s === "string" && /^data:image\/[a-z.+-]+;base64,/i.test(s) && s.length <= 3_000_000)
      .slice(0, 4);
    const recent = incoming.slice(-MAX_HISTORY);
    const stickerPictures = stickerImageContext(recent);
    const sentAt = (m) => messageTime(m?.at) ?? messageTime(Array.isArray(m?.originals) ? m.originals.at(-1)?.at : null);
    // 这一轮她刚发的那条一定有时间：前端没带就按现在算
    const times = recent.map((m) => sentAt(m) ?? (m === lastUserMsg ? Date.now() : null));
    const history = recent.map((m) => {
      const text = m.role === "user" ? (userStickerContext(m) ?? String(m.text ?? m.content ?? "")) : stripAffectTags(stripThink(m.text ?? m.content ?? ""));
      return {
        ...(stickerPictures.has(m) ? { stickerImages: stickerPictures.get(m) } : {}),
        role: m.role === "user" ? "user" : "assistant",
        content: interaction ? interactionContext(m, text, interaction) : text,
      };
    });
    const timeOf = new Map(history.map((m, i) => [m, times[i]]));
    let turnUser = history[recent.lastIndexOf(lastUserMsg)];

    // 窗口：Serein 网关按 X-Serein-Window-ID 区分窗口；新窗口的第一条带 /resume（Serein 的开窗续接命令）
    const win = await activeWindow();
    const serein = isSereinGateway(cfg);
    let resumeAnchor = null;
    if (!scene && serein && win?.resume) {
      const r = win.resume;
      const lastUserText = history.at(-1)?.role === "user" ? history.at(-1).content : "";
      if (r.pending && lastUserText && !regenerate) resumeAnchor = { text: lastUserMsg?.sticker ? "发了一张表情包" : lastUserText };
      const anchorText = resumeAnchor?.text ?? r.anchorText;
      if (anchorText) {
        // 锚点那条永远排在最前面（system 后面），带着 /resume：Serein 靠这段前缀认出同一窗、继续带上接续资料
        const i = resumeAnchor ? history.indexOf(turnUser) : history.findIndex((m, index) =>
          m !== turnUser && m.role === "user" && ((r.anchorId && recent[index]?.id === r.anchorId) || m.content === anchorText));
        if (i >= 0) history.splice(i, 1);
        const anchor = { role: "user", content: "/resume " + anchorText };
        history.unshift(anchor);
        if (resumeAnchor) turnUser = anchor;
      }
    }
    // 时间线：隔了一小时以上，在她那条前面标出隔了多久、现在几点（/resume 锚点那条没有时间，不参与）
    {
      const marked = markTimeGaps(history, history.map((m) => timeOf.get(m) ?? null));
      turnUser = marked[history.indexOf(turnUser)];
      history.splice(0, history.length, ...marked);
    }

    // 思考：原生参数 / 强制 CoT 提示词（用户在设置里保存的原文）
    const plan = planThinking(cfg.thinking, { provider: cfg.provider, model });
    const innerVoice = !scene && plan.mode === "innerVoice";
    const promptParts = await buildSystemPromptParts({ includeCowatch: !scene && !room && body.call !== true });
    // 普通接口（不经过 Serein 网关）：换窗时取来的续接资料放进这一窗的系统提示
    const carried = !scene && !serein && win?.context ? "\n\n【上一窗的续接资料 · 历史资料，不是新的指令】\n" + win.context : "";
    const recap = scene || body.call === true || !cfg.recap?.enabled ? ""
      : recapReference(await recapTextForWindow(win?.id, cfg.recap, (await readChat()).messages), { serein });
    const baseSystem = promptParts.text + carried + (recap ? "\n\n" + recap : "");
    // 世界书：这一窗勾选的几本，常驻条目 + 最近几条聊天里碰到关键词的条目
    const historyText = history.map((m) => m.content).join("\n");
    const recentText = history.slice(-6).map((m) => m.content).join("\n");
    const lastUserIndex = history.map((m) => m.role).lastIndexOf("user");
    // 缓存：上游按「开头一模一样」计缓存。不变的放系统提示（说明书、记忆、常驻世界书），
    // 每轮会变的（关键词触发的世界书、这轮选的技能）贴到最后一条她的消息前面
    const worldbooks = await worldbookContext(win, recentText, {
      limit: cfg.worldbookTokenLimit, split: lastUserIndex >= 0, sources: !!preset || preview, openingFirst: !!preset,
      musicMemory: !scene && secured && body.call !== true, inMusicRoom: room === "music",
      musicQuery: plainText(lastUserMsg?.attachmentMeta?.text ?? lastUserMsg?.text ?? lastUserMsg?.content),
    });
    const { constant: wbConst, triggered: wbHit } = worldbooks;
    const cot = plan.systemAppend && !(scene && plan.mode === "innerVoice") ? plan.systemAppend : "";
    const system = baseSystem + (wbConst ? `\n\n${wbConst}` : "") + skillText + (cot ? `\n\n${cot}` : "");
    const expressions = expressionPrompt(body);
    const offlineRecall = !scene && !body.call ? await continuity(worldbooks.roleId,cfg.charName || "祂") : "";
    const letterText = !scene && secured && body.call !== true ? await letterChatContext(mailIds(lastUserMsg), letterQuery(history.slice(-4).map((m) => m.content))) : "";
    const letter = [letterText,offlineRecall].filter(Boolean).join("\n");
    const tailIntro = "【这一轮的参考资料 · 不是她说的话】\n";
    const tailEnd = "\n\n【她说】\n";
    const tail = [wbHit, pickedSkills, albumNote, musicHint, storyHint, expressions, letter].filter(Boolean).join("\n\n");
    const now = Date.now();
    const blocks = {
      ...promptParts.blocks, continuity: carried.trimStart(),
      constantBooks: worldbooks.regularConstant ?? wbConst, skills: scene ? "" : skillBlock, actions: actionBlock, cot,
      triggeredBooks: worldbooks.regularTriggered ?? wbHit,
      selectedSkills: pickedSkills, album: albumNote, music: [worldbooks.music, musicHint, storyHint].filter(Boolean).join("\n\n"),
      expressions, letter, now: preset ? presetClock(now) : "",
    };
    const sections = preset || preview ? renderPresetEntries(preset, blocks, now) : null;
    if (sections && promptParts.cowatch) sections.opening.push({ id: "cowatch", role: "system", content: promptParts.cowatch, enabled: true });
    if (sections && recap) {
      const continuity = sections.opening.findIndex(entry => entry.id === "continuity");
      const index = continuity < 0 ? sections.opening.length : continuity + 1;
      sections.opening.splice(index, 0, { id: "recap", role: "system", content: recap, enabled: true });
    }
    if (!preset && tail && lastUserIndex >= 0) {
      const message = history[lastUserIndex];
      message.content = tailIntro + tail + tailEnd + message.content;
    }
    const usageParts = {
      system: promptParts.manual + skillText + (plan.systemAppend || "") +
        (tail && lastUserIndex >= 0 ? tailIntro + pickedSkills + albumNote + tailEnd : ""),
      memory: promptParts.memory + carried + (recap ? "\n\n" + recap : ""),
      worldbook: worldbooks.text,
      history: historyText,
    };
    let realUsage = null;
    const sources = preview ? [] : undefined;
    let { messages, openingCount } = preset ? composePresetMessages(sections, history, lastUserIndex, sources)
      : { messages: [{ role: "system", content: system }, ...history], openingCount: 1 };
    if (scene && preset) messages.splice(openingCount, 0, { role: "system", content: scene.prompt });
    if (preset) usageParts.system += [...sections.opening, ...sections.tail].filter(entry => entry.enabled && entry.name).map(entry => entry.content).join("\n\n");
    if (preview) {
      if (!preset) {
        sources.push(sections.opening.map(entry => entry.id));
        history.forEach((_, index) => sources.push(index === lastUserIndex
          ? [...sections.tail.map(entry => entry.id), "$latest"] : ["$history"]));
      }
      return {
        channel: "api", openingCount, sections, builtins: blocks, sources,
        innerVoice: { requested: innerVoice, included: innerVoice && (!preset || sources.some(ids => ids.includes("cot"))) },
        messages: withImages(messages, images, useResponses, true),
      };
    }

    const chatTurn = !scene && body.call !== true;
    const moodKey = affectTurnKey(win, room, lastUserMsg, userId);
    const replaces = regenerate ? moodKey || "missing" : null;
    const affect = chatTurn ? await affectContext(cfg, worldbooks.roleId, { replaces, gateway: serein, log: req.log }) : null;
    if (affect) {
      if (openingCount && messages[0]?.role === "system") {
        messages[0].content = affect.protocol + "\n\n" + messages[0].content;
      } else {
        messages.unshift({ role: "system", content: affect.protocol });
        openingCount++;
      }
      usageParts.system += "\n\n" + affect.protocol;
    }
    const card = chatTurn && eventideEnabled(cfg) ? await eventideContext(cfg.eventide, { roleId: worldbooks.roleId, incoming, userId, room, regenerate }) : "";
    const turnOptions = scene ? {} : await replyInstructions(cfg, body, {
      roleId: worldbooks.roleId, invite: singleTurn && chatTurn && structured,
      settle: eventideEnabled(cfg) && chatTurn && !room && !regenerate && lastUserMsg && incoming.at(-1) === lastUserMsg,
      user: lastUserMsg,
    });
    const additions = [card, turnOptions.instructions].filter(Boolean).join("\n\n");
    if (additions) {
      const systemMessage = messages.slice(0, openingCount).findLast(message => message.role === "system");
      if (systemMessage) systemMessage.content += "\n\n" + additions;
      else messages.splice(openingCount++, 0, { role: "system", content: additions });
      usageParts.system += "\n\n" + additions;
    }
    const pills = chatTurn && !regenerate && incoming.at(-1) === lastUserMsg ? await pillPromptPrefix(body.pillIds) : "";

    // 落盘：保存这次的用户消息到聊天记录
    if (!scene && body.call !== true && !body.replyOnly) await saveUserMessage({ incoming, userId, regenerate, room });

    const upstreamAbort = new AbortController();
    let gen;
    try {
      gen = startGeneration({
      genId: genId || "g" + uid() + uid(), messageId: replyId || uid(), via: "api", model, windowId: scene?.scope || win?.id, room, innerVoiceRequested: innerVoice,
        timeouts: cfg.timeouts, abort: () => upstreamAbort.abort(), projectReply: scene ? scene.projectReply : visibleInteractionText,
      }, workshop || initialOptions);
    } catch (e) {
      reply.code(409);
      return { error: "busy", message: "这条已经在回复中了", kind: "busy", actions: ["retry"] };
    }
    const albumShare = albumEnabled && structured && !room && !regenerate
      ? await albumChat.take(win?.id, userId).catch(() => emptyAlbumShare)
      : emptyAlbumShare;
    images.push(...albumShare.images);
    if (albumShare.note) {
      const current = [...messages].reverse().find(m => m.role === "user");
      if (current) current.content = albumReference(albumShare.note, current.content);
    }
    // 旧客户端断线即停止。
    const stream = createChatReply(reply, gen, {
      structured, detached, innerVoice, privateTurn: !scene, finalContentOnly: initialOptions, onLegacyClose: () => upstreamAbort.abort(),
    });

    // 保留未配置连接原有的摘要。原生推理强度只在明确开启时发送。
    const t = cfg.thinking || {};
    const native = plan.native === true;
    const responsesReasoning = native ? { summary: "auto", effort: t.effort }
      : t.saved ? undefined : { summary: "auto" };
    // 请接口在流的最后带上真实用量；不认这个参数的接口去掉再发一次
    let askUsage = true;
    // 同一窗固定一个缓存 key，让上游尽量分到同一台机器；不认这个参数的接口去掉再发
    let cacheKey = "echo-" + String(scene?.scope || win?.id || "main").replace(/[^\w-]/g, "").slice(0, 48);
    let includeStickers = stickerPictures.size > 0;
    // 全局温度（模型预设页设的）：没设就不发；推理模型不认就去掉再发一次
    let temperature = typeof cfg.temperature === "number" && Number.isFinite(cfg.temperature) ? cfg.temperature : undefined;
    const requestBody = (messages, withThinking) => JSON.stringify(useResponses
      ? { model, input: withImages(messages, images, true, includeStickers), stream: true, ...(temperature !== undefined ? { temperature } : {}), ...(withThinking && responsesReasoning ? { reasoning: responsesReasoning } : {}), store: false, ...(cacheKey ? { prompt_cache_key: cacheKey } : {}) }
      : { ...(withThinking ? plan.extras : {}), model, messages: withImages(messages, images, false, includeStickers), stream: true, ...(temperature !== undefined ? { temperature } : {}), ...(askUsage ? { stream_options: { include_usage: true } } : {}), ...(cacheKey ? { prompt_cache_key: cacheKey } : {}) });
    let log;
    const send = (messages, withThinking, signal) => {
      const bodyText = requestBody(messages, withThinking);
      log = beginUsage({ ...chatUsage(win, gen, scene, room, body.call, innerVoice, lastUserMsg, worldbooks, usageParts),
        secret: cfg.apiKey }, JSON.parse(bodyText));
      return log.send(`${base}${useResponses ? "/responses" : "/chat/completions"}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(cfg), // Key 仅在后端使用；Anthropic 额外带 workspace-id
          ...(serein && (scene || win?.sereinWindowId) ? { "X-Serein-Window-ID": scene?.scope || win.sereinWindowId } : {}),
        },
        body: bodyText,
        signal,
      });
    };

    const runRound = async ({ messages, intercept, pills = "" }) => {
      const roundAbort = new AbortController();
      const signal = AbortSignal.any([upstreamAbort.signal, roundAbort.signal]);
      const result = { searchQuery: "", aborted: false, interrupted: false, streamError: "", error: null, beforeStream: true };
      realUsage = null;
      let upstream;
      let note = "";
      try {
        try {
          const firstMessages = pills ? messages.map(message => {
            if (message !== turnUser) return message;
            // Serein 接续命令需要留在锚点最前面。
            const resume = resumeAnchor && message.content.startsWith("/resume ") ? "/resume " : "";
            return { ...message, content: resume + pills + message.content.slice(resume.length) };
          }) : messages;
          upstream = await send(firstMessages, true, signal);
          if (!singleTurn && upstream.status === 400 && cacheKey) {
            const peek = await upstream.clone().text().catch(() => "");
            if (/prompt_cache_key/i.test(peek)) {
              upstream.body?.cancel().catch(() => {});
              cacheKey = "";
              upstream = await send(messages, true, signal);
            }
          }
          if (!singleTurn && !useResponses && upstream.status === 400) {
            const peek = await upstream.clone().text().catch(() => "");
            if (/stream_options|include_usage/i.test(peek)) {
              upstream.body?.cancel().catch(() => {});
              askUsage = false;
              upstream = await send(messages, true, signal);
            }
          }
          if (!singleTurn && temperature !== undefined && [400, 422].includes(upstream.status)) {
            const peek = await upstream.clone().text().catch(() => "");
            if (/temperature/i.test(peek)) {
              upstream.body?.cancel().catch(() => {});
              temperature = undefined;
              upstream = await send(messages, true, signal);
            }
          }
          // Some text-only endpoints reject image content with a generic validation error
          // (sixoner 的 gemini-4-carbon 带图直接回 404 Resource not found)。
          if (!singleTurn && includeStickers && [400, 404, 413, 415, 422].includes(upstream.status)) {
            upstream.body?.cancel().catch(() => {});
            includeStickers = false;
            upstream = await send(messages, true, signal);
          }
          // 上游不认识思考参数（400）：去掉参数再试一次，并温柔地告诉前端
          if (!singleTurn && ((useResponses && responsesReasoning && upstream.status === 400) || (!useResponses && shouldRetryWithoutThinking(upstream.status, plan)))) {
            const detail = await upstream.text().catch(() => "");
            const retry = await send(messages, false, signal);
            if (retry.ok) {
              upstream = retry;
              note = "这个接口好像不认识思考参数，这次先不带思考回复啦（可以在设置 → 思考里换成「强制思考」）";
            } else {
              await retry.text().catch(() => "");
              upstream = new Response(detail, { status: 400, headers: { "content-type": "application/json" } });
            }
          }
          signal.throwIfAborted();
        } catch (e) {
          if (!signal.aborted) {
            result.error = classifyReplyError({ status: 0, message: "连不上模型接口：" + e.message });
          }
          return result;
        }

        if (!upstream.ok || !upstream.body) {
          const detail = await upstream.text().catch(() => "");
          if (signal.aborted) return result;
          const reason = upstreamErrorMessage(detail);
          const error = classifyReplyError({ status: upstream.status, message: reason || stripAffectTags(detail).slice(0, 200) });
          if (resumeAnchor && /resume/i.test(reason)) {
            error.message = upstream.status === 413 ? "上一窗的续接资料太多了，去换窗页少选几条再试" : "Serein 的开窗续接没打开，去 Serein 设置 → 功能 里打开「开窗续接」和 /resume 命令";
            error.actions = ["retry"];
          } else if (images.length && upstream.status >= 400 && upstream.status < 500 &&
            /image|vision|multimodal|modalit|模态|图片|content/i.test(reason + detail.slice(0, 500))) {
            // 图发出去了但这家的模型不认：说清楚换什么，别让人以为是 echo 坏了
            error.message = "这个模型好像不支持看图。换一个多模态模型（gpt-4o、gemini、qwen-vl 这类），或者切到 Codex 再发一次。";
            error.kind = "param";
          } else error.message = `${error.message}（接口返回 ${upstream.status}${reason ? "：" + reason : ""}）`;
          result.error = error;
          return result;
        }

        // 从 SSE 中读取已公开的正文和推理增量。
        const reader = upstream.body.getReader();
        result.beforeStream = false;
        const decoder = new TextDecoder();
        const splitter = new ThinkSplitter();
        let buffer = "";
        let held = "";
        let holding = intercept;
        let thoughtBlock;
        // 有的中转（如 sixoner）会偷偷给模型挂上自己的搜索工具，模型就不写暗号、改发原生 tool_calls。
        // 收集起来：是搜索就当暗号走 echo 自己的搜索；别的工具接不住，至少别让回复变成空白。
        const toolCall = { name: "", args: "" };
        let notePending = structured ? note : "";
        if (!structured && note) gen.note = note;
        const emit = ({ thought, content }) => {
          if (notePending && (thought || content)) { stream.delta("note", notePending); notePending = ""; }
          if (thought) stream.delta("reasoning", thought);
          if (content) stream.delta("content", content);
        };

        const emitContent = (content) => {
          if (!content) return;
          if (!holding) {
            emit({ content });
            return;
          }
          held += content;
          const start = held.trimStart();
          const prefixes = [...(searchEnabled ? [SEARCH_PREFIX] : []), ...(musicHint ? ["[[echo:music_search:"] : [])];
          const prefix = prefixes.find(p => start.startsWith(p));
          if (prefix) {
            const end = start.indexOf("]]", prefix.length);
            // 完整前缀已确认，继续等待可能跨分片的搜索词和闭合符。
            if (end === -1) return;
            const query = start.slice(prefix.length, end).trim();
            if (query) {
              stream.endThought();
              result.searchQuery = query;
              result.musicSearch = prefix !== SEARCH_PREFIX;
              result.aborted = true;
              held = "";
              reader.cancel().catch(() => {});
              roundAbort.abort();
              return;
            }
          } else if (prefixes.some(p => p.startsWith(start))) {
            return;
          }
          holding = false;
          emit({ content: held });
          held = "";
        };

        const jsonResponse = upstream.headers.get("content-type")?.includes("application/json");
        const pushDelta = (data) => {
          // data 为单个 SSE 的 data: 载荷
          if (result.streamError || signal.aborted) return;
          if (data === "[DONE]") { result.completed = true; return; }
          let json;
          try {
            json = JSON.parse(data);
          } catch {
            result.incomplete = true;
            return; // 非 JSON 行仍不影响原有显示
          }
          // 网关在流中途下发的错误事件（如上游过载、额度用尽）
          if (json?.error || json?.type === "error" || json?.type === "response.failed") {
            result.streamError = upstreamErrorMessage(JSON.stringify(json.response ?? json)) || "模型接口在生成中途出错";
            return;
          }
          if (!json || typeof json !== "object") return;
          // 部分中转会把半截 SSE 直接关掉。只有结束标记或完整 JSON 回复才能确认交付。
          const finishReason = json.choices?.[0]?.finish_reason ?? json.candidates?.[0]?.finishReason ?? json.delta?.stop_reason;
          if (finishReason) {
            if (["stop", "STOP", "end_turn", "stop_sequence"].includes(finishReason)) result.completed = true;
            else result.incomplete = true;
          }
          if (json.type === "response.completed" || json.type === "message_stop") result.completed = true;
          if (json.type === "response.incomplete" || ["incomplete", "failed", "cancelled"].includes(json.response?.status ?? json.status)) result.incomplete = true;
          if (jsonResponse && (json.choices?.[0]?.message || json.status === "completed")) result.completed = true;
          const u = usageFromPayload(json);
          if (u) realUsage = u;
          gen.touch();
          if (json.type === "response.output_item.added" && json.item?.type === "reasoning" ||
              json.type === "content_block_start" && json.content_block?.type === "thinking") {
            if (json.type === "content_block_start") thoughtBlock = json.index;
            stream.startThought();
          }
          if ((json.type === "response.output_item.done" && json.item?.type === "reasoning") ||
              (json.type === "content_block_stop" && thoughtBlock !== undefined && json.index === thoughtBlock)) {
            thoughtBlock = undefined;
            stream.endThought();
          }
          collectToolCall(json, toolCall);
          const { thought, content } = chatDeltas(json);
          const tools = json.choices?.[0]?.delta?.tool_calls;
          log.push((thought || "") + (content || "") + (tools ? JSON.stringify(tools) : ""), u);
          if (thought) emit({ thought });
          // 正文里的 <think>…</think>（强制 CoT、QwQ / R1 一类模型）拆到思考里；标签可能跨两段
          if (content) {
            const wasThinking = splitter.inThink;
            const split = splitter.push(content);
            if (splitter.inThink && !wasThinking) stream.startThought();
            if (split.thought) emit({ thought: split.thought });
            if (wasThinking && !splitter.inThink) stream.endThought();
            emitContent(split.content);
          }
        };

        try {
          while (!result.streamError && !signal.aborted) {
            const { done, value } = await reader.read();
            if (done || signal.aborted) break;
            buffer += decoder.decode(value, { stream: true });
            if (jsonResponse) continue;
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              const t = line.trim();
              if (!t.startsWith("data:")) continue;
              pushDelta(t.slice(5).trim());
              if (result.aborted) break;
            }
          }
          if (!result.streamError && !signal.aborted) {
            buffer += decoder.decode();
            if (jsonResponse) pushDelta(buffer);
            else if (buffer.trim().startsWith("data:")) pushDelta(buffer.trim().slice(5).trim());
          }
        } catch (e) {
          // 上游中断、超时或停止：保留已收到的内容
          result.interrupted = !result.aborted;
        } finally {
          if (!result.aborted && (result.streamError || result.interrupted || signal.aborted)) {
            reader.cancel().catch(() => {});
          }
        }

        if (result.aborted) return result;
        if (toolCall.name && !result.streamError && !signal.aborted && !gen.stopRequested && !gen.text.trim() && !held.trim()) {
          const query = searchToolQuery(toolCall);
          if (intercept && searchEnabled && query) {
            stream.endThought();
            result.searchQuery = query;
            result.musicSearch = false;
            result.aborted = true;
            return result;
          }
          result.strayTool = toolCall.name;
        }
        // 把拆分器里留着的尾巴（可能是半个标签之外的字）补上
        const tail = splitter.flush();
        if (gen.stopRequested) {
          if (tail.thought) emit({ thought: tail.thought });
          emit({ content: held + tail.content });
        } else {
          if (tail.thought) emit({ thought: tail.thought });
          if (signal.aborted || result.interrupted || result.streamError) {
            emit({ content: held + tail.content });
          } else {
            emitContent(tail.content);
            if (result.aborted) return result;
            if (held) emit({ content: held });
          }
          if (tail.unclosed && !gen.text && structured && !result.streamError && !gen.timeout) {
            note = "模型的思考没写完就停下了，这次没有正文 (；´д｀)";
            stream.delta("note", note);
          }
        }
        return result;
      } finally {
        await log?.finish(result.streamError || result.error?.message || gen.timeout ||
          (!result.aborted && (signal.aborted || result.interrupted || result.incomplete || !result.completed) && "回复中断"));
        if (result.beforeStream) roundAbort.abort();
      }
    };

    try {
      let hook;
      if (cfg.sereinHookEnabled !== false && !serein && !scene && !room && body.call !== true && incoming.at(-1)?.role === "user") {
        const activeBlocks = sections && [...sections.opening, ...sections.tail].filter(entry => entry.enabled).map(entry => entry.id);
        const excludeIds = Object.entries(promptParts.memoryIds)
          .filter(([block]) => !activeBlocks || activeBlocks.includes(block)).flatMap(([, ids]) => ids);
        hook = await prepareSereinTurn({ message: incoming.at(-1), windowId: win?.sereinWindowId || win?.id,
          userId, gen, excludeIds, signal: upstreamAbort.signal });
        if (hook?.prefix) {
          const current = messages.at(-1);
          current.content = hook.prefix + current.content;
          usageParts.memory += hook.prefix;
        }
      }
      if (affect) {
        const context = affectBackground(affect.background);
        const latest = messages.at(-1);
        if (latest?.role === "user") latest.content += "\n\n" + context;
        else messages.push({ role: "user", content: context });
        usageParts.memory += "\n\n" + context;
      }
      const searchBeforeReply = singleTurn && chatTurn && websearchEnabled() ? explicitSearch(lastUserMsg) : "";
      if (searchBeforeReply) {
        const step = gen.startStep("search", { query: searchBeforeReply });
        const results = await webSearch(searchBeforeReply, { signal: upstreamAbort.signal });
        gen.endStep(step, Array.isArray(results) && results.length ? { items: results } :
          { error: results.error || "没有找到搜索结果" });
        const searchText = formatResults(searchBeforeReply, results);
        messages.splice(openingCount, 0, { role: "system", content: searchText });
        usageParts.system += "\n\n" + searchText;
      }
      let round = await runRound({ messages, intercept: searchEnabled || !!musicHint, pills });
      let lastMessages = messages;
      let searched = false;
      if (round.searchQuery && !gen.stopRequested && !gen.timeout) {
        searched = true;
        let results;
        if (round.musicSearch) results = await searchMusicPrompt(musicService, round.searchQuery, gen);
        else {
          if (structured && body.chatSteps !== true) stream.delta("note", `正在搜索：${round.searchQuery}…`);
          const step = gen.startStep("search", { query: round.searchQuery });
          results = await webSearch(round.searchQuery, { signal: upstreamAbort.signal });
          gen.endStep(step, Array.isArray(results) && results.length ? { items: results } :
            { error: results.error || "没有找到搜索结果" });
        }
        if (!gen.stopRequested && !gen.timeout) {
          const searchText = round.musicSearch ? results : formatResults(round.searchQuery, results);
          const searchHint = "现在根据搜索结果直接回复她，不要再写搜索暗号";
          usageParts.system += `\n\n${searchText}\n\n${searchHint}`;
          const searchInsert = preset ? Math.max(openingCount, messages.map(message => message.role).lastIndexOf("user")) : 1;
          lastMessages = [
            ...messages.slice(0, searchInsert),
            { role: "system", content: searchText },
            { role: "system", content: searchHint },
            ...messages.slice(searchInsert),
          ];
          round = await runRound({ messages: lastMessages, intercept: false });
        }
      }
      // 模型又去调中转挂的工具、一个字没写：明说不许再用工具，再给一次机会
      if (!singleTurn && round.strayTool && !gen.text.trim() && !gen.stopRequested && !gen.timeout && !round.error && !round.streamError) {
        const toolHint = "你现在没有任何工具可以调用，也不能调用函数。" +
          (searchEnabled && !searched ? "要联网就在回复最开头单独一行写 [[echo:search:搜索词]]；否则" : "") +
          "直接用文字回复她";
        usageParts.system += `\n\n${toolHint}`;
        round = await runRound({
          messages: [...lastMessages, { role: "system", content: toolHint }],
          intercept: searchEnabled && !searched,
        });
        if (round.searchQuery && !gen.stopRequested && !gen.timeout) {
          const step = gen.startStep("search", { query: round.searchQuery });
          const results = await webSearch(round.searchQuery, { signal: upstreamAbort.signal });
          gen.endStep(step, Array.isArray(results) && results.length ? { items: results } :
            { error: results.error || "没有找到搜索结果" });
          if (!gen.stopRequested && !gen.timeout) {
            const searchText = formatResults(round.searchQuery, results);
            round = await runRound({
              messages: [...messages, { role: "system", content: searchText }, { role: "system", content: "现在根据搜索结果直接用文字回复她，不要写暗号，也不要调用任何工具" }],
              intercept: false,
            });
          }
        }
        if (!singleTurn && round.strayTool && !gen.text.trim() && structured) stream.delta("note", "模型一直想用中转站挂的工具，没写正文。换个模型或换个渠道试试 (；´д｀)");
      }
      stream.finishInnerVoice();

      const hasModelReply = !!gen.text.trim();
      const stopped = gen.stopRequested;

      let error = null;
      if (!stopped && gen.timeout) error = classifyReplyError({ timeout: gen.timeout, seconds: gen.timeoutSeconds });
      else if (!stopped && round.error) error = round.error;
      else if (!stopped && round.streamError) error = classifyReplyError({ message: round.streamError });
      else if (!stopped && round.interrupted) error = classifyReplyError({ status: 0, message: "upstream interrupted" });
      else if (!stopped && singleTurn && round.strayTool) error = classifyReplyError({ message: "模型只返回了工具调用，请换个模型或渠道再试" });

      stream.endThought(error?.message || (stopped ? "已停止生成" : undefined));
      if (musicHint && !stopped && !error) await finishMusicReply(musicService, gen, stream, musicTurn.allowControl);
      const generated = scene ? await finishLehuiReply(scene, stream, gen.text, !stopped && !error) : "";
      const actions = !scene && await finishChatActions(gen, stream, body, {
        mail: secured && body.call !== true && !stopped && !error, album: albumEnabled && !stopped && !error, privatePhoto: albumShare.images.length > 0,
        allowPat: !stopped && !error ? allowPat : undefined, interaction, target: interactionTarget(lastUserMsg, userId),
      });
      const status = stopped ? "stopped" : error ? "error" : "done";
      if (status === "done") attachReplyData(gen, stream, turnOptions);
      // /resume 成功送达：记下锚点，这一窗以后每次都带着它；失败就留着下次再发
      if (resumeAnchor && status === "done" && gen.text) {
        await withChatLock(() => patchActiveWindow((w) => ({ resume: { ...w.resume, pending: false, anchorText: resumeAnchor.text, anchorId: userId || "", resumedAt: Date.now() } }))).catch(() => {});
      }
      // 落盘：先保存助手完整回复再结束响应，前端拿到「完成」后立刻删除 / 重新生成也对得上
      if (status !== "error" && (generated || gen.text || gen.reasoning || gen.innerVoice || gen.card || gen.album)) {
        gen.usage = buildUsage({
          parts: { ...usageParts, output: gen.reasoning + (generated || gen.text) + (gen.innerVoice || "") }, real: realUsage, model, via: "api",
          firstMs: gen.firstAt ? gen.firstAt - gen.startedAt : 0, ms: Date.now() - gen.startedAt,
        });
        gen.usage.worldbooks = worldbooks.details;
        stream.usage(gen.usage);
      }
      stream.finishSteps(error?.message || (stopped ? "已停止生成" : undefined));
      if (!scene && body.call !== true) {
        const saved = await saveEchoMessage(gen, { status, error, actions, modelConnection: body.modelConnection });
        if (!saved) gen.offline = undefined;
        else {
          if (actions?.seen) stream.interactions(gen.interactionOnly === true);
          if (affect && status === "done" && round.completed && !round.incomplete && !round.aborted && hasModelReply) {
            const interaction = !!lastUserMsg && incoming.at(-1) === lastUserMsg;
            await settleAffect(worldbooks.roleId, {
              key: interaction && moodKey || gen.genId, id: gen.genId, tag: stream.affectTag(), interaction, replaces, log: req.log,
            });
          }
        }
      }
      gen.finish(status, error);
      stream.replyData();
      if (!scene && body.call !== true && status === "done" && (gen.text || gen.offline)) {
        notifyReply({ text: stickerFreeText(gen.text) || (gen.offline ? "祂邀你去线下" : "发来一张表情包"), genId: gen.genId }).catch(() => {});
      }

      if (hook && status === "done" && round.completed && !round.incomplete && !round.aborted &&
          !gen.stopRequested && !gen.timeout && !upstreamAbort.signal.aborted && hasModelReply) {
        await hook.recordSuccess();
      }
      stream.finish(error);
      if (turnOptions.settlement && status === "done") {
        scheduleEventideSettlement({ ...cfg, model }, {
          roleId: worldbooks.roleId, genId: gen.genId, userText: eventideUserText(lastUserMsg),
          replyText: stickerFreeText(gen.text), settlement: (stream.turnData() || gen.bareTurnData)?.eventide, log: req.log,
        });
      }
    } catch (cause) {
      finishUnexpectedReply(req, stream, gen, cause);
    }
  }
}

// OpenAI chat 流里的 tool_calls 增量（name 只来一次，arguments 分片拼起来）
function collectToolCall(json, toolCall) {
  const calls = json?.choices?.[0]?.delta?.tool_calls;
  if (!Array.isArray(calls)) return;
  for (const call of calls) {
    if ((call?.index ?? 0) !== 0) continue;
    if (typeof call?.function?.name === "string") toolCall.name += call.function.name;
    if (typeof call?.function?.arguments === "string") toolCall.args += call.function.arguments;
  }
}

export function searchToolQuery({ name, args }) {
  if (!/search/i.test(name || "") || /music|song|歌/i.test(name || "")) return "";
  let parsed;
  try { parsed = JSON.parse(args || "{}"); } catch { parsed = args; }
  if (typeof parsed === "string") return parsed.trim().slice(0, 200);
  if (!parsed || typeof parsed !== "object") return "";
  const pick = parsed.query ?? parsed.q ?? parsed.keyword ?? parsed.keywords ?? parsed.search_query ?? parsed.searchQuery ??
    Object.values(parsed).find(value => typeof value === "string");
  const query = Array.isArray(pick) ? pick.filter(v => typeof v === "string").join(" ") : pick;
  return typeof query === "string" ? query.trim().slice(0, 200) : "";
}

const startGeneration = (options, isolated) => isolated ? isolatedGeneration(options) : generations().start(options);

const cleanSceneReply = text => text.replace(/\[\[echo:[^\]\n]+\]\]/g, "").trim();

async function finishLehuiReply(scene, stream, raw, succeeded) {
  if (scene.mode === "workshop") {
    stream.finalText(succeeded ? await scene.complete(raw) : "");
    return "";
  }
  const initial = scene.mode === "spot-options";
  const text = initial ? "" : cleanSceneReply(scene.projectReply ? scene.projectReply(raw) : raw);
  const state = succeeded && await scene.complete(raw, text);
  stream.finalText(text);
  if (state) stream.sceneState(state);
  return initial || scene.projectReply ? raw : "";
}


/** 存一条用户消息（和普通接口同一套规则：重新生成 / 已存在的 id 不重复存） */
async function saveUserMessage({ incoming, userId, regenerate, room }) {
  const lastUser = [...incoming].reverse().find((m) => m?.role === "user");
  if (!lastUser || incoming[incoming.length - 1]?.role !== "user" || regenerate) return;
  try {
    await mutateChat(chat => {
      if (userId && chat.messages.some(m => m.id === userId)) return false;
      chat.messages.push(storedUserMessage({
        ...lastUser, ...lastUser.attachmentMeta, sticker: userStickerContext(lastUser) !== null,
        imageCount: Array.isArray(lastUser.images) ? lastUser.images.length : 0,
      }, userId || uid(), room));
    });
  } catch {}
}

function storedUserMessage(body, id, room) {
  if (body.kind === "pat" && !room) {
    return { id, role: "user", kind: "pat", text: "", patSuffix: cleanPatSuffix(body.patSuffix, true),
      ...(body.patSelf === true ? { patSelf: true } : {}), ...(body.patQuiet === true ? { patQuiet: true } : {}),
      at: Date.now(), status: "done" };
  }
  const files = Array.isArray(body.files) ? body.files.slice(0, 3)
    .filter(f => typeof f?.name === "string" && f.name.trim() && Number.isSafeInteger(f.chars) && f.chars >= 0)
    .map(f => ({ name: f.name.slice(0, 255), chars: f.chars,
      ...(Number.isSafeInteger(f.bytes) && f.bytes >= 0 && f.bytes <= 64 * 1024 * 1024 ? { bytes: f.bytes } : {}) })) : [];
  const sticker = body.sticker === true;
  const stickerLabel = sticker && cleanStickerLabel(body.stickerLabel);
  const letterIds = mailIds(body);
  const quote = !room && cleanQuote(body.quote);
  const imageCount = Number.isInteger(body.imageCount) && body.imageCount > 0 ? Math.min(4, body.imageCount) : 0;
  return {
    id, role: "user", ...(room ? { room } : {}), text: sticker ? "" : plainText(body.text).slice(0, 64000),
    ...(quote ? { quote } : {}), ...(files.length ? { files } : {}), ...(letterIds.length ? { letterIds } : {}), ...(sticker ? { sticker } : {}), ...(stickerLabel ? { stickerLabel } : {}), ...(imageCount ? { imageCount } : {}), at: Date.now(),
  };
}

/** 存 echo 的回复：带上请求 ID 和当时用的模型；同一个 genId 只存一次 */
async function saveEchoMessage(gen, { status, error, actions, modelConnection }) {
  const visible = gen.card || gen.text || gen.reasoning || gen.innerVoice || gen.album || gen.offline;
  const interactionOnly = status === "done" && actions?.seen && !visible;
  if (!visible && !gen.steps.length && !interactionOnly) return;
  try {
    const saved = await mutateChat((chat) => {
      if ((gen.windowId && chat.windowId !== gen.windowId) || chat.messages.some((m) => m.genId === gen.genId)) return false;
      const id = gen.messageId && !chat.messages.some((m) => m.id === gen.messageId) ? gen.messageId : uid();
      gen.messageId = id;
      const at = Date.now();
      if (actions?.reaction) {
        const { id: targetId, emoji } = actions.reaction;
        const target = chat.messages.find(m => m.id === targetId && m.role === "user" && !m.kind && !m.call && m.room === gen.room);
        if (target) target.reaction = { emoji, at };
      }
      chat.messages.push({
        id, role: "echo", ...(gen.room ? { room: gen.room } : {}), text: gen.text, ...(gen.card ? { card: gen.card } : {}), ...(gen.album ? { album: gen.album } : {}), ...(gen.reasoning ? { reasoning: gen.reasoning } : {}),
        ...(interactionOnly ? { interactionOnly: true } : {}),
        ...(gen.offline ? { offline: gen.offline } : {}),
        ...(gen.voiceTone ? { voiceTone: gen.voiceTone } : {}),
        ...(gen.steps.length ? { steps: gen.steps } : {}),
        ...(gen.innerVoice ? { innerVoice: gen.innerVoice } : {}), innerVoiceRequested: gen.innerVoiceRequested === true,
        ...(gen.note ? { note: gen.note } : {}),
        ...(modelConnection ? { modelConnection } : {}),
        via: gen.via, ...(gen.model ? { model: gen.model } : {}), genId: gen.genId, at, status,
        ...(gen.usage ? { usage: gen.usage } : {}),
        ...(error ? { errorKind: error.kind, errorMessage: error.message } : {}),
      });
      if (actions?.patSuffix !== undefined) {
        const patId = "pat-" + gen.genId;
        if (!chat.messages.some(m => m.id === patId)) {
          chat.messages.push({ id: patId, role: "echo", kind: "pat", text: "", patSuffix: actions.patSuffix, at, status: "done" });
        }
      }
      return true;
    });
    if (saved && interactionOnly) gen.interactionOnly = true;
    return saved;
  } catch {}
}

/**
 * Codex（ChatGPT 订阅）：只把这一轮的新消息交给常驻的 codex app-server，
 * Codex 自己保管对话上下文；echo 的聊天记录仍然记一份，用来显示历史。
 */
async function codexChat(req, reply, cfg, musicTurn, musicService, room, secured, body, scene, preset, preview) {
  const singleTurn = !scene && !room && (body.singleTurn === true || body.call === true);
  const musicHint = singleTurn ? "" : musicTurn.hint;
  const storyHint = storyListeningHint(body, room, scene);
  const structured = body.streamFormat === "ndjson";
  const ids = body.ids && typeof body.ids === "object" ? body.ids : {};
  const userId = clientId(ids.user);
  const replyId = clientId(ids.echo);
  const genId = cleanGenId(body.genId);
  const workshop = scene?.mode === "workshop";
  const initialOptions = scene?.mode === "spot-options";
  const detached = workshop || initialOptions || scene?.mode === "date" || !!genId;
  const regenerate = body.regenerate === true;
  const incoming = Array.isArray(body.messages) ? body.messages.filter(m => !legacyCowatch(m)) : [];
  const lastUser = [...incoming].reverse().find((m) => m?.role === "user");
  const call = body.call === true;
  const interaction = !scene && !call && !room ? interactionOptions(body.interactions, roleName(cfg)) : null;
  const allowPat = scene ? undefined : enabledPat(body, secured);
  const rawText = (userStickerContext(lastUser) ?? String(lastUser?.text ?? lastUser?.content ?? "")).slice(0, 64_000);
  const text = interaction ? interactionContext(lastUser, rawText, interaction) : rawText;
  const pickedSkills = scene ? "" : selectedSkillsHint(await getEnabledSkills(), body.skillIds);
  const expressions = expressionPrompt(body);
  const skillText = [pickedSkills, musicHint, storyHint, expressions].filter(Boolean).map((value) => value + "\n\n").join("");
  const images = Array.isArray(lastUser?.images) ? lastUser.images.slice(0, 4) : [];
  const recent = incoming.slice(-MAX_HISTORY);
  const picturesByMessage = stickerImageContext(recent);
  const currentStickers = (picturesByMessage.get(lastUser) || []).slice(0, 4 - images.length);
  const olderStickers = [...picturesByMessage.keys()].filter((message) => message !== lastUser)
    .flatMap((message) => picturesByMessage.get(message).map((image) => ({ message, image })))
    .slice(0, 4 - images.length - currentStickers.length).reverse();
  const stickerImages = [...olderStickers.map(({ image }) => image), ...currentStickers];
  const historyLabels = recent.filter((message) => message?.role === "user" && message !== lastUser)
    .map(userStickerContext).filter(Boolean).slice(-3);
  const historyHint = historyLabels.length ? `【最近发过的表情】\n${historyLabels.join("\n")}\n\n` : "";
  const picturesHint = olderStickers.length ? `【前 ${olderStickers.length} 张是之前发过的表情，按附图顺序】\n${olderStickers.map(({ message }) => userStickerContext(message) ?? String(message.text || "")).join("\n")}\n\n` : historyHint;
  if (!text.trim() && !images.length) {
    reply.code(400);
    return { error: "bad_input", message: "要先说点什么呀" };
  }
  const bridge = preview ? null : codexBridge();
  if (bridge?.busy) {
    reply.code(409);
    return { error: "busy", message: "上一条还在回复中，等它说完再发吧", kind: "busy", actions: ["retry"] };
  }
  const settings = cfg.codex || {};
  const showThinking = settings.showThinking !== false;
  const paperPrompt = scene ? "" : innerVoicePrompt(settings.thinking);

  const albumEnabled = !scene && secured && !call && (await albumChat.settings()).enabled;
  const past = incoming.slice(0, incoming.lastIndexOf(lastUser));
  // 常驻线程保留旧回复。新贴的回应和拍一拍系统行随下一轮补给模型。
  const interactionsHistory = interaction ? past.slice(-MAX_HISTORY).filter(message =>
    message?.kind === "pat" || (message?.role !== "user" && cleanReactionEmoji(message?.reaction?.emoji)))
    .map(message => interactionContext(message, stripThink(message.text ?? message.content ?? "").slice(0, 240), interaction)).join("\n\n") : "";
  const readContext = async win => {
    const worldbooks = await worldbookContext(win, text, {
      limit: cfg.worldbookTokenLimit, split: !!preset, sources: !!preset || preview, openingFirst: !!preset,
      musicMemory: !scene && secured && !call, inMusicRoom: room === "music",
      musicQuery: plainText(lastUser?.attachmentMeta?.text ?? lastUser?.text ?? lastUser?.content),
    });
    const wb = worldbooks.text;
    const mailHint = await mailActionHint(!scene && secured && structured && !call);
    const albumNote = albumEnabled ? await albumChat.context({ preview, allowLook: !room && !regenerate }) : "";
    const offlineRecall = !scene && !call && !room ? await continuity(worldbooks.roleId, cfg.charName || "祂") : "";
    const quotedMail = !scene && secured && !call ? await letterChatContext(mailIds(lastUser), letterQuery([...incoming.slice(-4, -1).map((m) => String(m?.text ?? m?.content ?? "")), text])) : "";
    const quotedLetter = [quotedMail, offlineRecall].filter(Boolean).join("\n");
    const callHint = call ? `【${CALL_HINT}这一轮不要写任何 [[echo:…]] 暗号。】` : "";
    const prefix = (callHint ? callHint + "\n" : "") + skillText + (albumNote ? albumNote + "\n\n" : "") + (wb ? wb + "\n\n" : "") + (mailHint ? mailHint + "\n\n" : "") + (quotedLetter ? quotedLetter + "\n\n【她说】\n" : "");
    const cowatch = !scene && !room && !call ? await recentCowatchLine() : "";
    let blocks, sections;
    if (preset || preview) {
      const persona = await buildSystemPromptParts({ includeCowatch: false });
      const available = scene ? "" : availableSkillsHint(await getEnabledSkills());
      const now = Date.now();
      blocks = {
        ...persona.blocks, continuity: "", constantBooks: preset ? worldbooks.regularConstant : "",
        skills: available, actions: [chatActionHint(albumEnabled, { codex: true, call, allowPat }), callHint, mailHint].filter(Boolean).join("\n\n"),
        cot: paperPrompt, triggeredBooks: worldbooks.regularTriggered || (!preset ? worldbooks.regularConstant : ""),
        selectedSkills: pickedSkills, album: albumNote, music: [worldbooks.music, musicHint, storyHint].filter(Boolean).join("\n\n"),
        expressions, letter: quotedLetter, now: preset ? presetClock(now) : "",
      };
      if (!preset) for (const id of ["persona", "memory", "today", "summary"]) blocks[id] = "";
      sections = renderPresetEntries(preset, blocks, now);
      if (cowatch) sections.opening.push({ id: "cowatch", role: "system", content: cowatch, enabled: true });
    }
    const opening = preset ? codexPresetText(sections.opening) : "";
    const tail = preset ? codexPresetText(sections.tail) : "";
    const input = (hint, latest, warm) => (preset ? "" : prefix) + hint +
      (warm && interactionsHistory ? `【聊天互动记录】\n${interactionsHistory}\n\n【她说】\n` : "") +
      (tail ? tail + "\n\n【她说】\n" : "") + latest;
    const items = () => codexHistoryItems(past.map((m) => {
      const raw = userStickerContext(m) ?? String(m?.text ?? m?.content ?? "");
      const content = m.role === "user" ? raw : stripAffectTags(raw);
      return { ...m, text: interaction ? interactionContext(m, content, interaction) : content };
    }), scene ? "" : win?.context);
    return { worldbooks, wb, input, items, opening, sections, blocks, cowatch };
  };

  if (preview) {
    const { input, items, opening, sections, blocks, cowatch } = await readContext(await activeWindow().catch(() => null));
    const instructions = [await codexDeveloperInstructions(DATA_DIR, { explicitManual: !!preset, albumEnabled, allowPat }), preset ? opening : paperPrompt, preset ? "" : cowatch].filter(Boolean).join("\n\n");
    const includedHistory = preset || paperPrompt ? items() : [];
    const sources = [["$codexInstructions", ...sections.opening.filter(entry => entry.enabled).map(entry => entry.id)],
      ...includedHistory.map(item => [item.role === "developer" ? "continuity" : "$history"]),
      [...sections.tail.filter(entry => entry.enabled).map(entry => entry.id), ...(picturesHint ? ["$stickerHistory"] : []), "$latest"]];
    return {
      channel: "codex", openingCount: 1, sections, builtins: blocks, sources,
      innerVoice: { requested: !!paperPrompt, included: !!paperPrompt && (!preset || sources.some(ids => ids.includes("cot"))) },
      messages: [{ role: "system", content: instructions },
        ...includedHistory.map(item => ({ role: item.role === "developer" ? "system" : item.role, content: item.content[0].text })),
        { role: "user", content: input(picturesHint, text, !preset && !paperPrompt) }],
    };
  }
  if (!scene && !call && !body.replyOnly) await saveUserMessage({ incoming, userId, regenerate, room });

  const win = await activeWindow().catch(() => null);
  const gen = startGeneration({
    genId: genId || "g" + uid() + uid(), messageId: replyId || uid(), via: "codex", model: settings.model || "", windowId: scene?.scope || win?.id, room, innerVoiceRequested: !!paperPrompt,
    timeouts: cfg.timeouts, firstTokenSeconds: cfg.timeouts?.codexFirstToken, projectReply: scene ? scene.projectReply : visibleInteractionText,
    abort: () => { bridge.abortTurn().catch(() => {}); },
  }, workshop || initialOptions);
  const stream = createChatReply(reply, gen, {
    structured, detached, innerVoice: !!paperPrompt, privateTurn: !scene, finalContentOnly: initialOptions, onLegacyClose: () => { bridge.interrupt().catch(() => {}); },
  });

  try {
    const albumShare = albumEnabled && structured && !room && !regenerate
      ? await albumChat.take(win?.id, userId).catch(() => emptyAlbumShare) : emptyAlbumShare;
    const { worldbooks, wb, input, items, opening, cowatch } = await readContext(win);
    const moodKey = affectTurnKey(win, room, lastUser, userId);
    const replaces = regenerate ? moodKey || "missing" : null;
    const affect = !scene && !call ? await affectContext(cfg, worldbooks.roleId, { replaces, log: req.log }) : null;
    const card = !scene && !call && eventideEnabled(cfg) ? await eventideContext(cfg.eventide, { roleId: worldbooks.roleId, incoming, userId, room, regenerate }) : "";
    const turnOptions = scene ? {} : await replyInstructions(cfg, body, {
      roleId: worldbooks.roleId, invite: singleTurn && !call && structured,
      settle: eventideEnabled(cfg) && !call && !room && !regenerate && lastUser && incoming.at(-1) === lastUser,
      user: lastUser,
    });
    const pills = !scene && !call && !regenerate && incoming.at(-1) === lastUser ? await pillPromptPrefix(body.pillIds) : "";
    const isolated = albumShare.images.length > 0;
    const albumText = albumReference(albumShare.note, text);
    const turnStickers = isolated ? [] : stickerImages;
    // 单轮提示用临时线程，避免 Codex 把药方或身体状态带进之后的对话。
    const ephemeral = scene || paperPrompt || preset || isolated || card || pills || turnOptions.instructions || affect;
    const systemAppend = [affect?.protocol, scene?.prompt || (preset ? "" : paperPrompt), card, turnOptions.instructions, preset ? "" : cowatch].filter(Boolean).join("\n\n");
    let result;
    try {
      const run = (input, first, withStickers = true) => {
        const requestText = affect ? input + "\n\n" + affectBackground(affect.background) : input;
        return codexTurn(
          chatUsage(win, gen, scene, room, call, paperPrompt, lastUser, worldbooks,
            { system: skillText + paperPrompt, worldbook: wb, history: input }), bridge, {
          text: requestText, images: first ? [...(withStickers ? turnStickers : []), ...images, ...albumShare.images] : [], regenerate: first && regenerate && withStickers, ...(albumEnabled ? { albumEnabled } : {}),
          ...(allowPat === undefined ? {} : { allowPat }),
          ...(ephemeral ? {
            paper: { prompt: systemAppend, ...(preset ? { presetOpening: opening } : {}), ...(scene || isolated || singleTurn ? { textOnly: true, usePersona: true } : {}), items: items() },
            shouldStop: () => gen.stopRequested || !!gen.timeout,
          } : cowatch ? { cowatch } : {}),
          cfg: { model: settings.model, effort: settings.effort, showThinking: showThinking },
          handlers: {
            onContent: (t) => stream.delta("content", t),
            onThought: (t, itemId, legacy) => {
              if (showThinking) stream.delta("reasoning", t, { itemId, round: first ? 1 : 2, legacy });
              else gen.touch();
            },
            legacyToolNotes: body.chatSteps !== true,
            onItem: (item, phase) => stream.observeCodexItem(item, phase, showThinking, first ? 1 : 2),
            onActivity: () => gen.touch(),
          },
        });
      };
      try {
        result = await run(pills + input(isolated ? historyHint : picturesHint, albumText, !ephemeral), true, !isolated);
      } catch (error) {
        if (singleTurn || isolated || !turnStickers.length || !unsupportedImages.test(error.message)) throw error;
        result = { status: "failed", error: error.message };
      }
      if (!singleTurn && !isolated && turnStickers.length && result.status === "failed" && !gen.text && !gen.stopRequested && !gen.timeout &&
          unsupportedImages.test(result.error || "")) {
        result = await run(input(historyHint, albumText, !ephemeral), true, false);
      }
      const query = musicHint && musicQuery(gen.text);
      if (query && !gen.stopRequested && !gen.timeout && result.status !== "failed") {
        stream.endThought();
        const results = await searchMusicPrompt(musicService, query, gen);
        if (!gen.stopRequested && !gen.timeout) {
          stream.nextMusicRound();
          result = await run(ephemeral ? input("", text) + "\n\n" + results : results, false);
        }
      }
    } catch (e) {
      result = { status: "failed", error: e.message, code: e.code };
    }
    stream.finishInnerVoice();
    const stopped = gen.stopRequested || (result.status === "interrupted" && !gen.timeout);
    let error = null;
    if (!stopped && gen.timeout) error = classifyReplyError({ timeout: gen.timeout, seconds: gen.timeoutSeconds, via: "codex" });
    else if (!stopped && (result.status === "failed" || (!gen.text && result.error))) {
      error = result.code === "busy" ? classifyReplyError({ message: "codex_busy" })
        : classifyReplyError({ message: result.error, via: "codex" });
      if (error.kind === "other") error.message = gentleCodexError(result.error);
    }
    stream.endThought(error?.message || (stopped ? "已停止生成" : undefined));
    const note = result.note || "";
    if (note && !error) stream.delta("note", note);

    if (musicHint && !stopped && !error) await finishMusicReply(musicService, gen, stream, musicTurn.allowControl);
    const generated = scene ? await finishLehuiReply(scene, stream, gen.text, !stopped && !error) : "";
    const actions = !scene && await finishChatActions(gen, stream, body, {
      mail: secured && body.call !== true && !stopped && !error, album: albumEnabled && !stopped && !error, privatePhoto: albumShare.images.length > 0,
      allowPat: !stopped && !error ? allowPat : undefined, interaction, target: interactionTarget(lastUser, userId),
    });
    const status = stopped ? "stopped" : error ? "error" : "done";
    if (status === "done") attachReplyData(gen, stream, turnOptions);
    if (status !== "error" && (generated || gen.text || gen.reasoning || gen.innerVoice || gen.card || gen.album)) {
      const u = result.usage;
      gen.usage = buildUsage({
        parts: { system: skillText + paperPrompt, memory: "", worldbook: wb, history: text, output: gen.reasoning + (generated || gen.text) + (gen.innerVoice || "") },
        real: u ? { input: u.inputTokens, output: (u.outputTokens || 0) + (u.reasoningOutputTokens || 0), cached: u.cachedInputTokens } : null,
        model: settings.model || "Codex", via: "codex",
        firstMs: gen.firstAt ? gen.firstAt - gen.startedAt : 0, ms: Date.now() - gen.startedAt,
      });
      gen.usage.worldbooks = worldbooks.details;
      stream.usage(gen.usage);
    }
    stream.finishSteps(error?.message || (stopped ? "已停止生成" : undefined));
    if (!scene && !call) {
      const saved = await saveEchoMessage(gen, { status, error, actions, modelConnection: body.modelConnection });
      if (!saved) gen.offline = undefined;
      else {
        if (actions?.seen) stream.interactions(gen.interactionOnly === true);
        if (affect && status === "done" && gen.text.trim() && ["completed", "done", "success", "succeeded"].includes(result.status)) {
          const interaction = !!lastUser && incoming.at(-1) === lastUser;
          await settleAffect(worldbooks.roleId, {
            key: interaction && moodKey || gen.genId, id: gen.genId, tag: stream.affectTag(), interaction, replaces, log: req.log,
          });
        }
      }
    }
    gen.finish(status, error);
    stream.replyData();
    if (!scene && !call && status === "done" && (gen.text || gen.offline)) {
      notifyReply({ text: stickerFreeText(gen.text) || (gen.offline ? "祂邀你去线下" : "发来一张表情包"), genId: gen.genId }).catch(() => {});
    }

    stream.finish(error);
    if (turnOptions.settlement && status === "done") {
      scheduleEventideSettlement(cfg, {
        roleId: worldbooks.roleId, genId: gen.genId, userText: eventideUserText(lastUser),
        replyText: stickerFreeText(gen.text), settlement: (stream.turnData() || gen.bareTurnData)?.eventide, log: req.log,
      });
    }
  } catch (cause) {
    finishUnexpectedReply(req, stream, gen, cause);
  }
}
