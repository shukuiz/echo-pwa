// 聊天转发：拼 System Prompt + 最近 20 条消息，流式转发 OpenAI 兼容接口的正文和推理字段
import { getConfig, authHeaders } from "../config.js";
import { buildSystemPromptParts } from "../prompt.js";
import { worldbookText } from "../worldbooks.js";
import { buildUsage, usageFromPayload, logUsage } from "../usage.js";
import { uid, paths, readJSON, DATA_DIR } from "../storage.js";
import { readChat, mutateChat } from "../chat-store.js";
import { generations, cleanGenId } from "../generations.js";
import { classifyReplyError } from "../reply-errors.js";
import { activeWindow, patchActiveWindow } from "../windows-store.js";
import { isSereinGateway, isSwitching } from "../windows.js";
import { planThinking, ThinkSplitter, stripThink, shouldRetryWithoutThinking } from "../thinking.js";
import { codexBridge, gentleCodexError } from "../codex.js";
import { getSkills } from "../skills.js";
import { CALL_HINT, ECHO_ACTIONS_HINT } from "../echo-actions-hint.js";
import { webSearch, formatResults, WEBSEARCH_HINT, websearchEnabled } from "../websearch.js";
import { notifyReply } from "../reply-notification.js";

const MAX_HISTORY = 30; // 前端按 10 条一块滚动发 20~29 条，开头尽量不变，好命中上游缓存
const MAX_DELETE = 500;
const SEARCH_PREFIX = "[[echo:search:";
/** 前端生成的消息 id：只收短的安全字符，其它一律由后端生成 */
const clientId = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : null);

/** 归一化 base url：去掉末尾斜杠 */
const normBase = (u) => String(u || "").replace(/\/+$/, "");
const plainText = (value) => typeof value === "string" ? value : "";

function chatDeltas(payload) {
  if (payload.type === "response.reasoning_summary_text.delta") return { thought: plainText(payload.delta) };
  if (payload.type === "response.output_text.delta") return { content: plainText(payload.delta) };
  if (payload.delta?.type === "thinking_delta") return { thought: plainText(payload.delta.thinking) };
  if (payload.delta?.type === "text_delta") return { content: plainText(payload.delta.text) };

  const choice = payload.choices?.[0];
  const event = choice?.delta ?? choice?.message;
  const parts = Array.isArray(event?.content) ? event.content : payload.candidates?.[0]?.content?.parts;
  const isThought = (part) => part?.thought === true || part?.type === "thinking" || part?.type === "reasoning";
  const thoughtParts = Array.isArray(parts)
    ? parts.filter(isThought).map((part) => plainText(part.thinking ?? part.text)).join("")
    : "";
  const details = Array.isArray(event?.reasoning_details)
    ? event.reasoning_details.map((part) => part?.type === "reasoning.summary" ? plainText(part.summary)
      : part?.type === "reasoning.text" ? plainText(part.text) : "").join("")
    : "";
  return {
    thought: details || plainText(event?.reasoning_content) || plainText(event?.reasoning) ||
      plainText(event?.thinking) || plainText(event?.reasoning_summary) || thoughtParts,
    content: plainText(event?.content) || (Array.isArray(parts)
      ? parts.filter((part) => !isThought(part)).map((part) => plainText(part?.text)).join("")
      : ""),
  };
}

/**
 * 把最后一条 user 消息换成多模态 content（文本 + 图片）。
 * chat/completions 用 text / image_url，responses 用 input_text / input_image，字段名不能混。
 */
function withImages(messages, images, responses) {
  const out = messages.slice();
  let i = out.length - 1;
  while (i >= 0 && out[i].role !== "user") i--;
  if (i < 0) return messages;
  const text = typeof out[i].content === "string" ? out[i].content : "";
  out[i] = {
    role: "user",
    content: responses
      ? [...(text ? [{ type: "input_text", text }] : []), ...images.map((image_url) => ({ type: "input_image", image_url }))]
      : [...(text ? [{ type: "text", text }] : []), ...images.map((url) => ({ type: "image_url", image_url: { url } }))],
  };
  return out;
}

/** 从 OpenAI / New API / Serein（FastAPI detail）风格的错误体里取出可读原因 */
function upstreamErrorMessage(text) {
  try {
    const j = JSON.parse(text);
    const m =
      j?.error?.message ??
      (typeof j?.detail === "string" ? j.detail : j?.detail?.message) ??
      j?.message ??
      (typeof j?.error === "string" ? j.error : "");
    return typeof m === "string" ? m.slice(0, 200) : "";
  } catch {
    return "";
  }
}

export default async function chatRoute(app) {
  // 读取历史聊天记录（供前端初始化）
  app.get("/api/chat/history", async () => readChat());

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

  // 流式聊天。请求体：{ messages: [{role,text}], model?, ids?, genId? }
  // 新版客户端接收 NDJSON，旧版继续接收纯文本。
  // 带 genId（请求 ID）的新客户端：断开连接不取消，后端照样写完并落盘；只有 POST /api/chat/stop 才取消
  app.post("/api/chat", async (req, reply) => {
    if (isSwitching()) {
      reply.code(409);
      return { error: "switching", message: "正在换窗，稍等一下再发", kind: "busy", actions: ["retry"] };
    }
    const cfg = await getConfig();
    if (cfg.apiMode === "codex") return codexChat(req, reply, cfg);
    if (!cfg.apiKey) {
      reply.code(400);
      return { error: "no_key", message: "后端还没有设置 API Key，请先到设置页保存", kind: "login", actions: ["settings"] };
    }
    const base = normBase(cfg.proxyUrl);
    if (!/^https?:\/\//i.test(base)) {
      reply.code(400);
      return { error: "bad_base", message: "还没选择接口，或接口地址不是 http(s):// 开头", kind: "param", actions: ["settings"] };
    }

    const body = req.body || {};
    const searchEnabled = body.call !== true && websearchEnabled();
    const skillIds = Array.isArray(body.skillIds) ? body.skillIds.filter(x => typeof x === "string").slice(0,3) : [];
    const skills = (await getSkills()).filter(s => skillIds.includes(s.id) && s.enabled !== false);
    const pickedSkills = skills.length ? "【这次要用到的技能】\n" + skills.map((s) => `· ${s.name}：${s.prompt}`).join("\n") : "";
    const availableSkills = (await getSkills()).filter((s) => s.enabled !== false).slice(0, 8);
    const album = await readJSON(paths.albumIndex(DATA_DIR), { items: [] });
    const recentMine = (album.items || []).filter((item) => item.who === "mine" && Date.now() - item.at < 24 * 3600 * 1000).slice(0, 3);
    const skillText = "\n\n她没选技能时，明显合适的话你也可以按某个技能的思路做，但不用说出来。\n【可用技能】\n" + availableSkills.map((s) => `· ${s.name}：${s.desc}`).join("\n") +
      `\n她有一个自己的相册（你看不到里面），也有一个你的相册。她刚截图或存图的时候你只知道「她刚截了图」，看不到图本身。` +
      (body.call === true ? `\n\n${CALL_HINT}` : ECHO_ACTIONS_HINT) +
      (searchEnabled ? WEBSEARCH_HINT : "");
    const albumNote = recentMine.length ? `她刚往相册里存了 ${recentMine.length} 张截图。` : "";
    const structured = body.streamFormat === "ndjson";
    // 前端带上自己的消息 id，删除 / 重新生成时前后端才对得上；regenerate = 重新生成本轮，用户消息已在记录里
    const ids = body.ids && typeof body.ids === "object" ? body.ids : {};
    const userId = clientId(ids.user);
    const replyId = clientId(ids.echo);
    const genId = cleanGenId(body.genId);
    const detached = !!genId;
    const regenerate = body.regenerate === true;
    const incoming = Array.isArray(body.messages) ? body.messages : [];
    // 模型在发送这一刻就定下：生成中途换模型，这条照样用旧模型写完
    const model = body.model || cfg.model;
    const useResponses = cfg.provider === "openai" && typeof model === "string" &&
      /^(?:gpt-[56](?:[.\-]|$)|o[134](?:-|$))/i.test(model) && !/-(?:chat|codex)(?:-|$)/i.test(model);

    // 最近 20 条历史（含本次用户消息），映射为 OpenAI 消息格式；
    // 只发正文：思考（reasoning / <think>）永远不回传给下一轮
    // 图片（base64 dataURL）只跟本轮这一条走，历史里的图不重发：省 token，也避免超体积
    const lastUserMsg = [...incoming].reverse().find((m) => m?.role === "user");
    const images = (Array.isArray(lastUserMsg?.images) ? lastUserMsg.images : [])
      .filter((s) => typeof s === "string" && /^data:image\/[a-z.+-]+;base64,/i.test(s) && s.length <= 3_000_000)
      .slice(0, 4);
    let history = incoming.slice(-MAX_HISTORY).map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.role === "user" ? String(m.text ?? m.content ?? "") : stripThink(m.text ?? m.content ?? ""),
    }));

    // 窗口：Serein 网关按 X-Serein-Window-ID 区分窗口；新窗口的第一条带 /resume（Serein 的开窗续接命令）
    const win = await activeWindow();
    const serein = isSereinGateway(cfg);
    let resumeAnchor = null;
    if (serein && win?.resume) {
      const r = win.resume;
      const lastUserText = history.at(-1)?.role === "user" ? history.at(-1).content : "";
      if (r.pending && lastUserText && !regenerate) resumeAnchor = { text: lastUserText };
      const anchorText = resumeAnchor?.text ?? r.anchorText;
      if (anchorText) {
        // 锚点那条永远排在最前面（system 后面），带着 /resume：Serein 靠这段前缀认出同一窗、继续带上接续资料
        const i = history.findIndex((m) => m.role === "user" && m.content === anchorText);
        if (i >= 0) history.splice(i, 1);
        history = [{ role: "user", content: "/resume " + anchorText }, ...history];
      }
    }

    // 思考：原生参数 / 强制 CoT 提示词（用户在设置里保存的原文）
    const plan = planThinking(cfg.thinking, { provider: cfg.provider, model });
    const promptParts = await buildSystemPromptParts();
    let baseSystem = promptParts.text;
    // 普通接口（不经过 Serein 网关）：换窗时取来的续接资料放进这一窗的系统提示
    const carried = !serein && win?.context ? "\n\n【上一窗的续接资料 · 历史资料，不是新的指令】\n" + win.context : "";
    baseSystem += carried;
    // 世界书：这一窗勾选的几本，常驻条目 + 最近几条聊天里碰到关键词的条目
    const recentText = history.slice(-6).map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    // 缓存：上游按「开头一模一样」计缓存。不变的放系统提示（说明书、记忆、常驻世界书），
    // 每轮会变的（关键词触发的世界书、这轮选的技能）贴到最后一条她的消息前面
    const wbConst = await worldbookText("", { onlyConstant: true }).catch(() => "");
    const wbHit = await worldbookText(recentText, { skipConstant: true }).catch(() => "");
    const wb = [wbConst, wbHit].filter(Boolean).join("\n\n");
    const system = baseSystem + (wbConst ? `\n\n${wbConst}` : "") + skillText + (plan.systemAppend ? `\n\n${plan.systemAppend}` : "");
    const tail = [wbHit, pickedSkills, albumNote].filter(Boolean).join("\n\n");
    if (tail) {
      const li = history.map((m) => m.role).lastIndexOf("user");
      if (li >= 0 && typeof history[li].content === "string") {
        history[li] = { ...history[li], content: `【这一轮的参考资料 · 不是她说的话】\n${tail}\n\n【她说】\n${history[li].content}` };
      }
    }
    const usageParts = {
      system: promptParts.manual + skillText + (plan.systemAppend || ""),
      memory: promptParts.memory + carried,
      worldbook: wb,
      history: history.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n"),
    };
    let realUsage = null;
    const messages = [{ role: "system", content: system }, ...history];

    // 落盘：保存这次的用户消息到聊天记录
    if (body.call !== true) await saveUserMessage({ incoming, userId, regenerate });

    const upstreamAbort = new AbortController();
    let gen;
    try {
      gen = generations().start({
        genId: genId || "g" + uid() + uid(), messageId: replyId || uid(), via: "api", model, windowId: win?.id,
        timeouts: cfg.timeouts, abort: () => upstreamAbort.abort(),
      });
    } catch (e) {
      reply.code(409);
      return { error: "busy", message: "这条已经在回复中了", kind: "busy", actions: ["retry"] };
    }
    reply.header("X-Echo-Gen-Id", gen.genId);
    // 旧客户端：点「停止生成」或断网 = 断开连接，同步取消上游，避免网关继续生成并计费
    const onClientClose = () => {
      if (!detached && !reply.raw.writableFinished) { gen.stopRequested = true; upstreamAbort.abort(); }
    };
    reply.raw.on("close", onClientClose);
    const fail = (error, status) => {
      reply.raw.off("close", onClientClose);
      gen.finish("error", error);
      reply.code(status);
      return { error: "upstream", message: error.message, kind: error.kind, actions: error.actions, genId: gen.genId, detail: error.detail };
    };

    // 官方 /responses（gpt-5 / o 系列）：原生思考时带上强度；只有明确关掉才不要思考摘要
    const t = cfg.thinking || {};
    const responsesReasoning = plan.mode === "off" && t.saved
      ? undefined
      : { summary: "auto", ...(plan.mode === "native" ? { effort: t.effort } : {}) };
    // 请接口在流的最后带上真实用量；不认这个参数的接口去掉再发一次
    let askUsage = true;
    // 同一窗固定一个缓存 key，让上游尽量分到同一台机器；不认这个参数的接口去掉再发
    let cacheKey = "echo-" + String(win?.id || "main").replace(/[^\w-]/g, "").slice(0, 48);
    const requestBody = (messages, withThinking) => JSON.stringify(useResponses
      ? { model, input: images.length ? withImages(messages, images, true) : messages, stream: true, ...(responsesReasoning ? { reasoning: responsesReasoning } : {}), store: false, ...(cacheKey ? { prompt_cache_key: cacheKey } : {}) }
      : { ...(withThinking ? plan.extras : {}), model, messages: images.length ? withImages(messages, images, false) : messages, stream: true, ...(askUsage ? { stream_options: { include_usage: true } } : {}), ...(cacheKey ? { prompt_cache_key: cacheKey } : {}) });
    const send = (messages, withThinking, signal) => fetch(`${base}${useResponses ? "/responses" : "/chat/completions"}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(cfg), // Key 仅在后端使用；Anthropic 额外带 workspace-id
        ...(serein && win?.sereinWindowId ? { "X-Serein-Window-ID": win.sereinWindowId } : {}),
      },
      body: requestBody(messages, withThinking),
      signal,
    });

    // 响应头延迟到第一段正文再发：开头就出错时还能返回带原因的错误码
    let headersSent = false;
    const live = () => !reply.raw.destroyed && !reply.raw.writableEnded;
    const sendHeaders = () => {
      if (headersSent || !live()) return;
      headersSent = true;
      reply.hijack();
      reply.raw.writeHead(200, {
        ...reply.getHeaders(),
        "Content-Type": structured ? "application/x-ndjson; charset=utf-8" : "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
    };

    const writeDelta = (type, text) => {
      gen.push(type, text);
      if (!live()) return; // 前端离开了：后端照样往下写，回来时按 genId 接上
      sendHeaders();
      if (headersSent && live()) reply.raw.write(structured ? JSON.stringify({ type, text }) + "\n" : type === "content" ? text : "");
    };

    const runRound = async ({ messages, intercept }) => {
      const roundAbort = new AbortController();
      const signal = AbortSignal.any([upstreamAbort.signal, roundAbort.signal]);
      const result = { searchQuery: "", aborted: false, interrupted: false, streamError: "", error: null, httpStatus: 0, beforeStream: true };
      realUsage = null;
      let upstream;
      let note = "";
      try {
        try {
          upstream = await send(messages, true, signal);
          if (upstream.status === 400 && cacheKey) {
            const peek = await upstream.clone().text().catch(() => "");
            if (/prompt_cache_key/i.test(peek)) {
              upstream.body?.cancel().catch(() => {});
              cacheKey = "";
              upstream = await send(messages, true, signal);
            }
          }
          if (!useResponses && upstream.status === 400) {
            const peek = await upstream.clone().text().catch(() => "");
            if (/stream_options|include_usage/i.test(peek)) {
              upstream.body?.cancel().catch(() => {});
              askUsage = false;
              upstream = await send(messages, true, signal);
            }
          }
          // 上游不认识思考参数（400）：去掉参数再试一次，并温柔地告诉前端
          if (!useResponses && shouldRetryWithoutThinking(upstream.status, plan)) {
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
            result.httpStatus = 502;
          }
          return result;
        }

        if (!upstream.ok || !upstream.body) {
          const detail = await upstream.text().catch(() => "");
          if (signal.aborted) return result;
          const reason = upstreamErrorMessage(detail);
          const error = classifyReplyError({ status: upstream.status, message: reason || detail.slice(0, 200) });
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
          result.httpStatus = upstream.ok ? 502 : upstream.status || 502;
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
        let notePending = structured ? note : "";
        if (!structured && note) gen.note = note;
        const emit = ({ thought, content }) => {
          if (notePending && (thought || content)) { writeDelta("note", notePending); notePending = ""; }
          if (thought) writeDelta("reasoning", thought);
          if (content) writeDelta("content", content);
        };

        const emitContent = (content) => {
          if (!content) return;
          if (!holding) {
            emit({ content });
            return;
          }
          held += content;
          const start = held.trimStart();
          if (start.startsWith(SEARCH_PREFIX)) {
            const end = start.indexOf("]]", SEARCH_PREFIX.length);
            // 完整前缀已确认，继续等待可能跨分片的搜索词和闭合符。
            if (end === -1) return;
            const query = start.slice(SEARCH_PREFIX.length, end).trim();
            if (query) {
              result.searchQuery = query;
              result.aborted = true;
              held = "";
              reader.cancel().catch(() => {});
              roundAbort.abort();
              return;
            }
          } else if (held.length <= 18 && SEARCH_PREFIX.startsWith(start)) {
            return;
          }
          holding = false;
          emit({ content: held });
          held = "";
        };

        const pushDelta = (data) => {
          // data 为单个 SSE 的 data: 载荷
          if (data === "[DONE]" || result.streamError || signal.aborted) return;
          let json;
          try {
            json = JSON.parse(data);
          } catch {
            return; // 非 JSON 行忽略
          }
          // 网关在流中途下发的错误事件（如上游过载、额度用尽）
          if (json?.error || json?.type === "response.failed") {
            result.streamError = upstreamErrorMessage(JSON.stringify(json.response ?? json)) || "模型接口在生成中途出错";
            return;
          }
          if (!json || typeof json !== "object") return;
          const u = usageFromPayload(json);
          if (u) realUsage = u;
          gen.touch();
          const { thought, content } = chatDeltas(json);
          if (thought) emit({ thought });
          // 正文里的 <think>…</think>（强制 CoT、QwQ / R1 一类模型）拆到思考里；标签可能跨两段
          if (content) {
            const split = splitter.push(content);
            if (split.thought) emit({ thought: split.thought });
            emitContent(split.content);
          }
        };

        try {
          const jsonResponse = upstream.headers.get("content-type")?.includes("application/json");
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
        // 把拆分器里留着的尾巴（可能是半个标签之外的字）补上
        const tail = splitter.flush();
        if (gen.stopRequested) {
          gen.reasoning += tail.thought;
          gen.text += held + tail.content;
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
            writeDelta("note", note);
          }
        }
        return result;
      } finally {
        if (result.beforeStream) roundAbort.abort();
      }
    };

    let round;
    let searched = false;
    try {
      round = await runRound({ messages, intercept: searchEnabled });
      if (round.searchQuery && !gen.stopRequested && !gen.timeout) {
        searched = true;
        if (structured) writeDelta("note", `正在搜索：${round.searchQuery}…`);
        const results = await webSearch(round.searchQuery, { signal: upstreamAbort.signal });
        if (!gen.stopRequested && !gen.timeout) {
          const searchText = formatResults(round.searchQuery, results);
          usageParts.search = searchText;
          round = await runRound({
            messages: [
              messages[0],
              { role: "system", content: searchText },
              { role: "system", content: "现在根据搜索结果直接回复她，不要再写搜索暗号" },
              ...messages.slice(1),
            ],
            intercept: false,
          });
        }
      }
    } finally {
      reply.raw.off("close", onClientClose);
    }

    const stopped = gen.stopRequested;
    if (!searched && round.beforeStream && stopped && !headersSent && live()) {
      gen.finish("stopped");
      reply.code(499);
      return { error: "stopped", message: "已停止" };
    }

    let error = null;
    if (!stopped && gen.timeout) error = classifyReplyError({ timeout: gen.timeout, seconds: gen.timeoutSeconds });
    else if (!stopped && round.error) error = round.error;
    else if (!stopped && round.streamError) error = classifyReplyError({ message: round.streamError });
    else if (!stopped && round.interrupted) error = classifyReplyError({ status: 0, message: "upstream interrupted" });

    const errorStatus = gen.timeout ? 504 : round.httpStatus || 502;
    if (error && !searched && round.beforeStream && !headersSent && live()) {
      return fail(error, errorStatus);
    }

    const status = stopped ? "stopped" : error ? "error" : "done";
    // /resume 成功送达：记下锚点，这一窗以后每次都带着它；失败就留着下次再发
    if (resumeAnchor && status === "done" && gen.text) {
      await patchActiveWindow((w) => ({ resume: { ...w.resume, pending: false, anchorText: resumeAnchor.text, anchorId: userId || "", resumedAt: Date.now() } })).catch(() => {});
    }
    // 落盘：先保存助手完整回复再结束响应，前端拿到「完成」后立刻删除 / 重新生成也对得上
    if (status !== "error" && (gen.text || gen.reasoning)) {
      gen.usage = buildUsage({
        parts: { ...usageParts, output: gen.reasoning + gen.text }, real: realUsage, model, via: "api",
        firstMs: gen.firstAt ? gen.firstAt - gen.startedAt : 0, ms: Date.now() - gen.startedAt,
      });
      if (structured && live()) { sendHeaders(); if (headersSent && live()) reply.raw.write(JSON.stringify({ type: "usage", text: "", usage: gen.usage }) + "\n"); }
      logUsage({ ...gen.usage, msgId: gen.messageId, call: body.call === true || undefined, preview: gen.text.slice(0, 40) });
    }
    if (body.call !== true) await saveEchoMessage(gen, { status, error });
    if (body.call !== true && status === "done" && gen.text) {
      notifyReply({ text: gen.text, genId: gen.genId }).catch(() => {});
    }
    gen.finish(status, error);

    if (error && !headersSent && live()) {
      // 还没输出正文：直接返回错误，前端显示原因并可重试
      reply.code(errorStatus);
      reply.send({
        error: "upstream", message: error.message, kind: error.kind, actions: error.actions, genId: gen.genId,
        ...(round.beforeStream && error.detail !== undefined ? { detail: error.detail } : {}),
      });
    } else if (error && live()) {
      // 已输出部分正文：新客户端收到一行 error；旧客户端断开连接进入「失败可重试」
      if (structured) { reply.raw.write(JSON.stringify({ type: "error", text: error.message, kind: error.kind, actions: error.actions }) + "\n"); reply.raw.end(); }
      else reply.raw.destroy(new Error(error.message));
    } else if (live()) {
      sendHeaders();
      reply.raw.end();
    } else if (!headersSent) reply.hijack(); // 前端早就走了：结果已落盘，不用再回
  });
}

/** 存一条用户消息（和普通接口同一套规则：重新生成 / 已存在的 id 不重复存） */
async function saveUserMessage({ incoming, userId, regenerate }) {
  const lastUser = [...incoming].reverse().find((m) => m?.role === "user");
  if (!lastUser || incoming[incoming.length - 1]?.role !== "user" || regenerate) return;
  try {
    await mutateChat((chat) => {
      if (userId && chat.messages.some((m) => m.id === userId)) return false;
      chat.messages.push({ id: userId || uid(), role: "user", text: lastUser.text, at: Date.now() });
    });
  } catch {}
}

/** 存 echo 的回复：带上请求 ID 和当时用的模型；同一个 genId 只存一次 */
async function saveEchoMessage(gen, { status, error }) {
  if (!gen.text && !gen.reasoning) return;
  try {
    await mutateChat((chat) => {
      if (chat.messages.some((m) => m.genId === gen.genId)) return false;
      const id = gen.messageId && !chat.messages.some((m) => m.id === gen.messageId) ? gen.messageId : uid();
      gen.messageId = id;
      chat.messages.push({
        id, role: "echo", text: gen.text, ...(gen.reasoning ? { reasoning: gen.reasoning } : {}),
        ...(gen.note ? { note: gen.note } : {}),
        via: gen.via, ...(gen.model ? { model: gen.model } : {}), genId: gen.genId, at: Date.now(), status,
        ...(gen.usage ? { usage: gen.usage } : {}),
        ...(error ? { errorKind: error.kind, errorMessage: error.message } : {}),
      });
    });
  } catch {}
}

/**
 * Codex（ChatGPT 订阅）：只把这一轮的新消息交给常驻的 codex app-server，
 * Codex 自己保管对话上下文；echo 的聊天记录仍然记一份，用来显示历史。
 */
async function codexChat(req, reply, cfg) {
  const body = req.body || {};
  const structured = body.streamFormat === "ndjson";
  const ids = body.ids && typeof body.ids === "object" ? body.ids : {};
  const userId = clientId(ids.user);
  const replyId = clientId(ids.echo);
  const genId = cleanGenId(body.genId);
  const detached = !!genId;
  const regenerate = body.regenerate === true;
  const incoming = Array.isArray(body.messages) ? body.messages : [];
  const lastUser = [...incoming].reverse().find((m) => m?.role === "user");
  const text = String(lastUser?.text ?? lastUser?.content ?? "").slice(0, 64_000);
  const skillIds = Array.isArray(body.skillIds) ? body.skillIds.filter(x => typeof x === "string").slice(0,3) : [];
  const skills = (await getSkills()).filter(s => skillIds.includes(s.id) && s.enabled !== false);
  const skillText = skills.length ? "【这次要用到的技能】\n" + skills.map(s => `· ${s.name}：${s.prompt}`).join("\n") + "\n\n" : "";
  const images = Array.isArray(lastUser?.images) ? lastUser.images.slice(0, 4) : [];
  if (!text.trim() && !images.length) {
    reply.code(400);
    return { error: "bad_input", message: "要先说点什么呀" };
  }
  const bridge = codexBridge();
  if (bridge.busy) {
    reply.code(409);
    return { error: "busy", message: "上一条还在回复中，等它说完再发吧", kind: "busy", actions: ["retry"] };
  }
  const settings = cfg.codex || {};
  const showThinking = settings.showThinking !== false;

  const call = body.call === true;
  if (!call) await saveUserMessage({ incoming, userId, regenerate });

  const win = await activeWindow().catch(() => null);
  const gen = generations().start({
    genId: genId || "g" + uid() + uid(), messageId: replyId || uid(), via: "codex", model: settings.model || "", windowId: win?.id,
    timeouts: cfg.timeouts, firstTokenSeconds: cfg.timeouts?.codexFirstToken, abort: () => { bridge.abortTurn().catch(() => {}); },
  });
  reply.header("X-Echo-Gen-Id", gen.genId);

  let headersSent = false;
  const live = () => !reply.raw.destroyed && !reply.raw.writableEnded;
  const sendHeaders = () => {
    if (headersSent || !live()) return;
    headersSent = true;
    reply.hijack();
    reply.raw.writeHead(200, {
      ...reply.getHeaders(),
      "Content-Type": structured ? "application/x-ndjson; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
  };
  const write = (type, chunk) => {
    gen.push(type, chunk);
    if (!live()) return;
    sendHeaders();
    if (!headersSent || !live()) return;
    if (structured) reply.raw.write(JSON.stringify({ type, text: chunk }) + "\n");
    else if (type === "content") reply.raw.write(chunk);
  };

  // 旧客户端：断开 = 停止
  const onClose = () => {
    if (detached || reply.raw.writableFinished) return;
    gen.stopRequested = true;
    bridge.interrupt().catch(() => {});
  };
  reply.raw.on("close", onClose);

  // 世界书：Codex 自己记得上下文，只在聊到关键词时把那几条带上
  const wb = await worldbookText(text, { onlyTriggered: true }).catch(() => "");
  const prefix = (call ? `【${CALL_HINT}这一轮不要写任何 [[echo:…]] 暗号。】\n` : "") + skillText + (wb ? wb + "\n\n" : "");
  let result;
  try {
    result = await bridge.runTurn({
      text: prefix + text, images, regenerate,
      cfg: { model: settings.model, effort: settings.effort, showThinking: showThinking },
      handlers: {
        onContent: (t) => write("content", t),
        onThought: (t) => { if (showThinking) write("reasoning", t); else gen.touch(); },
        onActivity: () => gen.touch(),
      },
    });
  } catch (e) {
    result = { status: "failed", error: e.message, code: e.code };
  } finally {
    reply.raw.off("close", onClose);
  }
  const stopped = gen.stopRequested || (result.status === "interrupted" && !gen.timeout);
  let error = null;
  if (!stopped && gen.timeout) error = classifyReplyError({ timeout: gen.timeout, seconds: gen.timeoutSeconds, via: "codex" });
  else if (!stopped && (result.status === "failed" || (!gen.text && result.error))) {
    error = result.code === "busy" ? classifyReplyError({ message: "codex_busy" })
      : classifyReplyError({ message: result.error, via: "codex" });
    if (error.kind === "other") error.message = gentleCodexError(result.error);
  }
  const note = result.note || "";
  if (note && !error) write("note", note);

  const status = stopped ? "stopped" : error ? "error" : "done";
  if (status !== "error" && (gen.text || gen.reasoning)) {
    const u = result.usage;
    gen.usage = buildUsage({
      parts: { system: skillText, memory: "", worldbook: wb, history: text, output: gen.reasoning + gen.text },
      real: u ? { input: u.inputTokens, output: (u.outputTokens || 0) + (u.reasoningOutputTokens || 0), cached: u.cachedInputTokens } : null,
      model: settings.model || "Codex", via: "codex",
      firstMs: gen.firstAt ? gen.firstAt - gen.startedAt : 0, ms: Date.now() - gen.startedAt,
    });
    if (structured && live()) { sendHeaders(); if (headersSent && live()) reply.raw.write(JSON.stringify({ type: "usage", text: "", usage: gen.usage }) + "\n"); }
    logUsage({ ...gen.usage, msgId: gen.messageId, call: call || undefined, preview: gen.text.slice(0, 40) });
  }
  if (!call) await saveEchoMessage(gen, { status, error });
  if (!call && status === "done" && gen.text) {
    notifyReply({ text: gen.text, genId: gen.genId }).catch(() => {});
  }
  gen.finish(status, error);

  if (error && !headersSent && live()) {
    reply.code(error.kind === "busy" ? 409 : gen.timeout ? 504 : 502);
    return reply.send({ error: "codex", message: error.message, kind: error.kind, actions: error.actions, genId: gen.genId });
  }
  if (error && live()) {
    if (structured) { reply.raw.write(JSON.stringify({ type: "error", text: error.message, kind: error.kind, actions: error.actions }) + "\n"); reply.raw.end(); }
    else { reply.raw.destroy(new Error(error.message)); }
    return;
  }
  if (live()) {
    sendHeaders();
    reply.raw.end();
  } else if (!headersSent) reply.hijack();
}
