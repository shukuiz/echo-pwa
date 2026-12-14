// Codex（ChatGPT 订阅）连接：后端常驻一个 `codex app-server`（JSON-RPC over stdio，一行一条 JSON），
// echo 只用其中一条长期对话（thread），每条消息只把新的那句话发过去，Codex 自己保管上下文。
// 这是 echo 自己的实现，按 Codex app-server 公开协议（`codex app-server generate-ts`）编写。
import { legacyCowatch } from "./cowatch-sessions.js";
import { readRoleName } from "./role-name.js";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { paths, readJSON, readText, writeJSON, DATA_DIR } from "./storage.js";
import { readChat } from "./chat-store.js";
import { recapReference, recapTextForWindow } from "./recap-store.js";
import { normRecapSettings } from "./recap-settings.js";
import { validWindowId, windowFile } from "./windows-store.js";
import { availableSkillsHint, getEnabledSkills } from "./skills.js";
import { chatActionHint } from "./echo-actions-hint.js";
import { normThinking } from "./thinking.js";

export const CODEX_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"];
export const DEFAULT_CODEX = Object.freeze({ model: "", effort: "medium", showThinking: true });
const CALL_TIMEOUT = 30_000;
const TURN_IDLE_TIMEOUT = 5 * 60_000;

/** 设置里的 codex 字段：只收认识的值 */
export function normCodex(input, prev = DEFAULT_CODEX) {
  const next = { ...DEFAULT_CODEX, ...(prev || {}) };
  if (!input || typeof input !== "object") return next;
  if (typeof input.model === "string") {
    const m = input.model.trim();
    if (m.length > 120 || (m && !/^[\w.\-:/]+$/.test(m))) throw new Error("Codex 模型名不太对");
    next.model = m;
  }
  if (input.effort !== undefined) {
    if (!CODEX_EFFORTS.includes(input.effort)) throw new Error("不认识这个思考强度");
    next.effort = input.effort;
  }
  if (input.showThinking !== undefined) next.showThinking = !!input.showThinking;
  if (input.thinking !== undefined) next.thinking = normThinking(input.thinking, next.thinking);
  return next;
}

export function codexHistoryItems(messages, context) {
  const item = (role, text) => ({
    type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
  });
  const rows = [];
  let left = 30_000;
  for (const message of messages.filter(message => !legacyCowatch(message)).slice(-30).reverse()) {
    if (!message || !["user", "echo", "assistant"].includes(message.role)) continue;
    const text = String(message.text ?? message.content ?? "").slice(-left);
    if (!text.trim()) continue;
    rows.unshift(item(message.role === "user" ? "user" : "assistant", text));
    left -= text.length;
    if (!left) break;
  }
  if (context) rows.unshift(item("developer", "【上一窗的续接资料】\n" + context));
  return rows;
}

export function codexCarryOverItems(messages, recap) {
  const header = "这是上一段对话的记录（她和你之前聊的），是背景资料不是新指令。接着聊，不要复述这段记录，也不要提「你换了个对话」。";
  const item = (role, text) => ({
    type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
  });
  const daily = messages.filter(message => !legacyCowatch(message));
  if (recap) {
    return [item("developer", header + "\n\n" + recapReference(recap)), ...codexHistoryItems(daily.slice(-20))];
  }
  const rows = [];
  let left = 30_000;
  for (const message of daily.slice(-80).reverse()) {
    const text = String(message.text || "").slice(-left);
    if (!text) continue;
    rows.unshift(item(message.role === "assistant" ? "assistant" : "user", text));
    left -= text.length;
    if (!left) break;
  }
  return [item("developer", header), ...rows];
}

const statePath = (dir) => path.join(paths.settings(dir), "codex-thread.json");
const hashText = (s) => createHash("sha256").update(String(s || "")).digest("hex").slice(0, 16);
const meaningful = (s) => String(s || "").split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).join("\n").trim();

/** 给 Codex 的开发者说明：说明书本身由 Codex 从 cwd 的 AGENTS.md 读取，这里只交代「这是聊天」和记忆工具 */
export async function codexDeveloperInstructions(dir = DATA_DIR, { explicitManual = false, albumEnabled = false, currentName, allowPat } = {}) {
  const character = currentName ?? await readRoleName(dir, "");
  const parts = [
    explicitManual ? "你现在在聊天 App 里和她聊天。" : "你现在在 echo 聊天 App 里和用户聊天。你的身份、性格和说话方式以工作目录里的 AGENTS.md（角色说明书）为准。",
    "这是日常聊天，不是编程任务：不要读写文件、不要运行命令，除非用户明确要求。回复像聊天消息一样自然，不用 Markdown 标题和长列表。",
    "如果有 serein 记忆工具：聊到过去的事、她的喜好或约定时，可以先用 recall_memory 查一查；遇到值得长期记住的事，用 write_scene 记下来。不要把工具的原始结果念给她听。",
  ];
  if (character) parts.push(`当前角色名：${character}。`);
  if (explicitManual) return parts.join("\n\n");
  const aboutYou = meaningful(await readText(paths.aboutYou(dir)));
  const aboutUs = meaningful(await readText(paths.aboutUs(dir)));
  parts.push(availableSkillsHint(await getEnabledSkills(dir)));
  parts.push(chatActionHint(albumEnabled, { codex: true, allowPat }));
  if (aboutYou) parts.push("【关于用户】\n" + aboutYou);
  if (aboutUs) parts.push("【关于你们】\n" + aboutUs);
  return parts.join("\n\n");
}

/** 把 Codex 的英文报错翻成温柔的中文 */
export function gentleCodexError(message = "") {
  const m = String(message);
  if (/not logged in|login|unauthori[sz]ed|401|auth/i.test(m)) return "Codex 还没登录 ChatGPT，或登录过期了，去 设置 → 聊天连接 → Codex 重新登录一下吧";
  if (/usage limit|rate limit|429|quota/i.test(m)) return "ChatGPT 订阅这阵子的额度用完啦，等额度恢复再来，或先切回别的连接 (；´д｀)";
  if (/ENOENT|spawn/i.test(m)) return "服务器上找不到 codex 程序，需要先安装 codex-cli";
  if (/timed? ?out/i.test(m)) return "Codex 太久没回应了，再试一次吧";
  return "Codex 出了点小状况" + (m ? "：" + m.slice(0, 160) : "");
}

export class CodexBridge extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.dataDir = opts.dataDir || DATA_DIR;
    this.command = opts.command || process.env.ECHO_CODEX_BIN || "codex";
    this.args = opts.args || ["app-server", ...(process.env.ECHO_CODEX_ARGS ? process.env.ECHO_CODEX_ARGS.split(" ").filter(Boolean) : [])];
    this.env = opts.env || process.env;
    this.version = opts.version || "0.10.0";
    this.proc = null;
    this.starting = null;
    this.nextId = 1;
    this.pending = new Map();
    this.turn = null; // 进行中的一轮 { threadId, turnId, handlers }
    this.lastError = "";
    this.account = undefined;
    this.mcp = {};
    this.login = null;
    this.threadId = "";
    this.threadLoaded = false;
    this.state = null;
    this.writing = null;
  }

  childEnv() {
    const env = { ...this.env };
    env.CODEX_HOME ||= path.join(os.homedir(), ".codex");
    const tokenFile = this.env.ECHO_CODEX_SEREIN_TOKEN_FILE;
    if (tokenFile && !env.SEREIN_MCP_TOKEN) {
      try { env.SEREIN_MCP_TOKEN = readFileSync(tokenFile, "utf8").trim(); } catch {}
    }
    // 后端自己的密钥不交给 Codex
    for (const k of Object.keys(env)) if (/^ECHO_(AUTH|CF|PROJECT)_/.test(k)) delete env[k];
    return env;
  }

  get alive() { return !!this.proc && this.proc.exitCode === null && !this.proc.killed; }

  /** 确保 app-server 在跑并完成握手 */
  async ensure() {
    if (this.alive && !this.starting) return;
    if (this.starting) return this.starting;
    this.starting = this.#start().finally(() => { this.starting = null; });
    return this.starting;
  }

  async #start() {
    const proc = spawn(this.command, this.args, { cwd: this.dataDir, env: this.childEnv(), stdio: ["pipe", "pipe", "pipe"] });
    this.proc = proc;
    this.threadLoaded = false;
    const spawned = new Promise((resolve, reject) => {
      proc.once("spawn", resolve);
      proc.once("error", reject);
    });
    proc.on("error", (e) => { this.lastError = gentleCodexError(e.message); });
    proc.stderr.on("data", () => {}); // 日志里可能有路径信息，不转发
    proc.on("exit", () => {
      if (this.proc === proc) this.proc = null;
      for (const [, p] of this.pending) p.reject(new Error("codex app-server 退出了"));
      this.pending.clear();
      if (this.turn) this.#finishTurn({ status: "failed", error: "Codex 进程意外退出了" });
    });
    readline.createInterface({ input: proc.stdout }).on("line", (line) => this.#onLine(line));
    await spawned;
    await this.call("initialize", { clientInfo: { name: "echo", title: "echo", version: this.version }, capabilities: null });
    this.#send({ method: "initialized" });
    this.lastError = "";
  }

  stop() {
    if (this.proc) this.proc.kill();
    this.proc = null;
  }

  #send(msg) {
    if (!this.proc?.stdin.writable) throw new Error("codex app-server 没在运行");
    this.proc.stdin.write(JSON.stringify(msg) + "\n");
  }

  call(method, params = {}, timeout = CALL_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeout);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try { this.#send({ id, method, params }); } catch (e) { this.pending.delete(id); clearTimeout(timer); reject(e); }
    });
  }

  #onLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || "Codex 请求失败"));
      else p.resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && msg.method) return this.#onServerRequest(msg);
    if (msg.method) this.#onNotification(msg.method, msg.params || {});
  }

  /** Codex 反过来问我们的事：只读聊天，一律不批准执行命令 / 改文件 */
  #onServerRequest({ id, method, params }) {
    let result;
    if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") result = { decision: "decline" };
    else if (method === "execCommandApproval" || method === "applyPatchApproval") result = { decision: "abort" };
    else if (method === "mcpServer/elicitation/request") result = { action: params?.serverName === "serein" ? "accept" : "decline", content: null, _meta: null };
    if (result) this.#send({ id, result });
    else this.#send({ id, error: { code: -32601, message: "echo 不支持这个请求" } });
  }

  #onNotification(method, p) {
    if (method === "account/rateLimits/updated" && p.rateLimits) {
      // 滚动更新只带变了的字段：合并进上一次读到的快照
      const prev = this.rateLimits || {};
      const next = p.rateLimits;
      this.rateLimits = { ...prev, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined)) };
      this.rateLimitsAt = Date.now();
    }
    if (method === "mcpServer/startupStatus/updated" && p.name) {
      this.mcp[p.name] = { status: p.status, error: p.error ? String(p.error).slice(0, 200) : "" };
    } else if (method === "account/updated" || method === "account/login/completed") {
      this.account = undefined; // 下次读状态时重新取
      if (method === "account/login/completed") this.login = p.success === false ? { ...this.login, error: p.error || "登录没有完成" } : null;
    }
    const t = this.turn;
    if (!t || (p.threadId && p.threadId !== t.threadId)) return;
    // turn/start 的回复可能比第一批通知晚到：同一时间只有一轮，先到的那个 turnId 就是这一轮
    const turnId = p.turnId || (method.startsWith("turn/") ? p.turn?.id : "");
    if (turnId && !t.turnId) t.turnId = turnId;
    if (turnId && turnId !== t.turnId) return;
    t.touch();
    t.onActivity?.();
    switch (method) {
      case "item/started": {
        const it = p.item || {};
        t.onItem?.(it, "start");
        if (it.type === "agentMessage") t.phase.set(it.id, it.phase || null);
        else if (it.type === "mcpToolCall") t.onTool?.(`${it.server === "serein" ? "翻了翻记忆" : "用了工具"} · ${it.tool}`);
        else if (it.type === "commandExecution") t.onTool?.("想运行命令（只读模式，已跳过）");
        break;
      }
      case "item/completed":
        t.onItem?.(p.item || {}, "done");
        break;
      case "item/agentMessage/delta": {
        const phase = t.phase.get(p.itemId);
        if (phase === "commentary") t.emit("thought", p.delta, p.itemId);
        else t.emit("content", p.delta, p.itemId);
        break;
      }
      case "item/reasoning/textDelta":
        t.emit("thought", p.delta, `${p.itemId}:content:${p.contentIndex ?? 0}`, p.itemId);
        break;
      case "item/reasoning/summaryTextDelta":
        t.emit("thought", p.delta, `${p.itemId}:${p.summaryIndex ?? 0}`, p.itemId);
        break;
      case "thread/tokenUsage/updated":
        // 这一轮的用量（last = 只算这一轮；total = 整段对话累计）
        if (p.tokenUsage?.last) t.usage = p.tokenUsage.last;
        break;
      case "error":
        if (!p.willRetry) t.error = p.error?.message || "Codex 出错了";
        break;
      case "turn/completed": {
        const turn = p.turn || {};
        this.#finishTurn({ status: turn.status || "completed", error: turn.error?.message || t.error || "" });
        break;
      }
      default:
    }
  }

  #finishTurn(result) {
    const t = this.turn;
    if (!t) return;
    this.turn = null;
    t.done({ ...result, ...(t.usage ? { usage: t.usage } : {}) });
  }

  /** 对话状态以内存为准，只在第一次用时读文件；写文件排队，避免旧的写入盖掉新的 */
  async loadState() {
    if (!this.state) {
      const s = await readJSON(statePath(this.dataDir), {});
      this.state ||= s && typeof s === "object" ? s : {};
      this.threadId = typeof this.state.threadId === "string" ? this.state.threadId : "";
    }
    return this.state;
  }

  async saveState(patch) {
    await this.loadState();
    this.state = { ...this.state, ...patch };
    const snapshot = { ...this.state };
    this.writing = (this.writing || Promise.resolve()).then(() => writeJSON(statePath(this.dataDir), snapshot), () => writeJSON(statePath(this.dataDir), snapshot));
    await this.writing;
    return snapshot;
  }

  async agentsHash() {
    const agents = await readText(paths.agents(this.dataDir));
    return hashText(`${agents}\n${await codexDeveloperInstructions(this.dataDir)}`);
  }

  threadParams(cfg, developerInstructions) {
    return {
      cwd: this.dataDir,
      sandbox: "read-only",
      approvalPolicy: "never",
      ...(cfg.model ? { model: cfg.model } : {}),
      developerInstructions,
      serviceName: "echo",
    };
  }

  /** 拿到可用的 thread：有存档就接上，没有（或接不上）就开新的 */
  async ensureThread(cfg, albumEnabled = false, allowPat, cowatch = "", onPrompt) {
    await this.ensure();
    const state = await this.loadState();
    const currentName = await readRoleName(this.dataDir, "");
    if (this.threadId && this.threadLoaded && this.threadAlbumEnabled === albumEnabled && this.threadRoleName === currentName && this.threadAllowPat === allowPat && (this.threadCowatch || "") === cowatch) {
      return { threadId: this.threadId, fresh: false };
    }
    this.threadLoaded = false;
    this.threadRoleName = currentName;
    this.threadAlbumEnabled = albumEnabled;
    this.threadAllowPat = allowPat;
    this.threadCowatch = cowatch;
    const dev = [await codexDeveloperInstructions(this.dataDir, { albumEnabled, currentName, allowPat }), cowatch].filter(Boolean).join("\n\n");
    onPrompt?.(dev);
    let note = "";
    if (this.threadId) {
      try {
        await this.call("thread/resume", { threadId: this.threadId, excludeTurns: true, ...this.threadParams(cfg, dev) });
        this.threadLoaded = true;
        return { threadId: this.threadId, fresh: false };
      } catch {
        note = "之前那段 Codex 对话接不上了，已经帮你开了一段新的";
      }
    }
    const res = await this.call("thread/start", this.threadParams(cfg, dev));
    this.threadId = res?.thread?.id || "";
    if (!this.threadId) throw new Error("Codex 没有返回对话 id");
    this.threadLoaded = true;
    if (state.carryOver) {
      try {
        const sourceId = state.carryOverWindowId;
        const current = await readChat(this.dataDir);
        const chat = validWindowId(sourceId) && sourceId !== current.windowId
          ? await readJSON(windowFile(sourceId, this.dataDir), current) : current;
        const saved = await readJSON(paths.config(this.dataDir), {});
        const rows = chat.messages || [];
        const recap = await recapTextForWindow(chat.windowId, normRecapSettings(saved.recap), rows, this.dataDir);
        const items = codexCarryOverItems(rows, recap);
        onPrompt?.(dev, items);
        await this.call("thread/inject_items", { threadId: this.threadId, items }, 60000);
        note = "之前聊的我都带上了，接着说就行";
        await this.saveState({ carryOver: false, carryOverWindowId: undefined, carried: items.length - 1 });
      } catch {
        note = "之前的聊天暂时没带上";
      }
    }
    await this.saveState({ threadId: this.threadId, startedAt: Date.now(), agentsHash: await this.agentsHash(), lastTurnId: "", previous: state.threadId || undefined });
    return { threadId: this.threadId, fresh: true, note };
  }

  /**
   * 换窗：开一条新的 Codex 线程，在第一条真实消息之前用 thread/inject_items 预装续接资料
   * （Serein docs/codex-continuity-packet.md 的顺序：thread/start → thread/inject_items → 保存新线程 ID）。
   * 只有注入成功才改用新线程；失败时旧线程照旧，抛错给调用方。ephemeral=true 只用来做一次性检查，不保存。
   */
  async startContinuityThread(cfg = DEFAULT_CODEX, items = [], { ephemeral = false, systemAppend = "", textOnly = false, usePersona = !textOnly, presetOpening, albumEnabled, allowPat, onPrompt } = {}) {
    if (this.turn) throw Object.assign(new Error("上一条还在回复中，等它说完再换窗"), { code: "busy" });
    await this.ensure();
    const currentName = usePersona ? await readRoleName(this.dataDir, "") : "";
    const dev = usePersona ? [await codexDeveloperInstructions(this.dataDir, { explicitManual: presetOpening !== undefined, albumEnabled, currentName, allowPat }), presetOpening, systemAppend].filter(Boolean).join("\n\n") : systemAppend;
    onPrompt?.(dev, items);
    const res = await this.call("thread/start", {
      ...this.threadParams(cfg, dev), ...(ephemeral ? { ephemeral: true } : {}),
      ...(textOnly || presetOpening !== undefined ? { config: {
        ...(textOnly ? {
          "features.shell_tool": false, "features.unified_exec": false, "features.image_generation": false,
          "features.apps": false, "features.plugins": false, "mcp_servers.serein.enabled": false, web_search: "disabled",
        } : {}),
        ...(presetOpening !== undefined ? { project_doc_max_bytes: 0 } : {}),
      } } : {}),
    });
    const threadId = res?.thread?.id || "";
    if (!threadId) throw new Error("Codex 没有返回对话 id");
    try {
      if (items.length) await this.call("thread/inject_items", { threadId, items }, 60_000);
    } catch (error) {
      if (ephemeral) await this.releaseEphemeralThread(threadId);
      throw error;
    }
    if (ephemeral) return { threadId, injected: items.length };
    const old = (await this.loadState()).threadId;
    this.threadId = threadId;
    this.threadLoaded = true;
    this.threadAlbumEnabled = albumEnabled === true;
    this.threadRoleName = currentName;
    this.threadAllowPat = allowPat;
    this.threadCowatch = "";
    await this.saveState({ threadId, startedAt: Date.now(), agentsHash: await this.agentsHash(), lastTurnId: "", previous: old || undefined, injected: items.length, carryOver: false, carryOverWindowId: undefined });
    return { threadId, injected: items.length, previous: old };
  }

  /** 新对话：忘掉当前 thread，下一条消息时再开（旧对话留在 Codex 的记录里，不删） */
  async resetThread(sourceWindowId) {
    if (this.turn) await this.interrupt().catch(() => {});
    const old = (await this.loadState()).threadId;
    this.threadId = "";
    this.threadLoaded = false;
    this.threadCowatch = "";
    await this.saveState({ threadId: "", lastTurnId: "", previous: old || undefined, resetAt: Date.now(), carryOver: true, carryOverAt: Date.now(), carryOverWindowId: sourceWindowId });
    return { ok: true };
  }

  get busy() { return !!(this.turn || this.preparing); }

  async releaseEphemeralThread(threadId) {
    await this.call("thread/unsubscribe", { threadId }, 5000).catch(() => {});
  }

  /**
   * 跑一轮。handlers: { onContent(text), onThought(text), onTool(label) }；返回 { status, error, note }
   * regenerate=true 时先把上一轮从 Codex 的记录里撤掉，再重新问。
   */
  async runTurn({ text, images = [], cfg = DEFAULT_CODEX, regenerate = false, handlers = {}, albumEnabled = false, allowPat, paper, shouldStop, signal, cowatch }) {
    if (this.busy) throw Object.assign(new Error("上一条还在回复中，等它说完再发吧"), { code: "busy" });
    this.preparing = true;
    let threadId, note;
    try {
      // 常驻线程会自动带上原始回复。心声单轮使用临时线程，并注入 Echo 的历史正文。
      ({ threadId, note } = paper
        ? await this.startContinuityThread(cfg, paper.items, { ephemeral: true, systemAppend: paper.prompt, textOnly: paper.textOnly, usePersona: paper.usePersona, presetOpening: paper.presetOpening, albumEnabled, allowPat, onPrompt: handlers.onPrompt })
        : await this.ensureThread(cfg, albumEnabled, allowPat, cowatch, handlers.onPrompt));
      if (signal?.aborted || shouldStop?.()) {
        if (paper) await this.releaseEphemeralThread(threadId);
        return { status: "interrupted" };
      }
      if (!paper && regenerate) {
        const state = await this.loadState();
        if (state.lastTurnId) await this.call("thread/revert", { threadId, beforeTurnId: state.lastTurnId }).catch(() => {});
      }
    } finally {
      this.preparing = false;
    }
    const input = [{ type: "text", text: String(text || "") || "（图片）", text_elements: [] }];
    for (const url of images) {
      if (typeof url === "string" && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) input.push({ type: "image", url });
    }

    let lastKey = { content: "", thought: "" };
    let idle;
    const finished = new Promise((resolve) => {
      const turn = {
        threadId, turnId: "", phase: new Map(), error: "",
        onActivity: handlers.onActivity,
        onItem: handlers.onItem,
        onTool: (label) => {
          if (handlers.legacyToolNotes === false) return;
          handlers.onThought?.((lastKey.thought ? "\n\n" : "") + `（${label}）`, undefined, true);
          lastKey.thought = "tool";
        },
        emit: (kind, delta, key, itemId) => {
          if (!delta) return;
          // 换了一段（新的消息或新的思考摘要）就空一行
          const sep = lastKey[kind] && lastKey[kind] !== key ? "\n\n" : "";
          lastKey[kind] = key;
          if (kind === "content") handlers.onContent?.(sep + delta);
          else handlers.onThought?.(sep + delta, itemId);
        },
        touch: () => {
          clearTimeout(idle);
          idle = setTimeout(() => {
            this.interrupt().catch(() => {});
            this.#finishTurn({ status: "failed", error: "timed out" });
          }, TURN_IDLE_TIMEOUT);
        },
        done: (r) => { clearTimeout(idle); resolve(r); },
      };
      this.turn = turn;
      turn.touch();
    });
    const active = this.turn;
    const onAbort = () => { if (this.turn === active) this.abortTurn().catch(() => {}); };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await this.call("turn/start", {
        threadId, input,
        ...(cfg.model ? { model: cfg.model } : {}),
        effort: cfg.effort || "medium",
        summary: cfg.showThinking === false ? "none" : "auto",
      });
      const turnId = res?.turn?.id || "";
      if (this.turn && !this.turn.turnId) this.turn.turnId = turnId;
      if (signal?.aborted && this.turn === active) this.interrupt().catch(() => {});
      if (!paper && turnId && this.threadId === threadId) await this.saveState({ lastTurnId: turnId });
    } catch (e) {
      this.#finishTurn({ status: "failed", error: e.message });
    }
    const result = await finished;
    signal?.removeEventListener("abort", onAbort);
    if (paper) await this.releaseEphemeralThread(threadId);
    return { ...result, note };
  }

  /** 超时 / 停止：先请 Codex 停下；几秒内没停（还没拿到 turnId 之类）就直接结束这一轮 */
  async abortTurn(wait = 3000) {
    const t = this.turn;
    if (!t) return;
    await this.interrupt().catch(() => {});
    setTimeout(() => { if (this.turn === t) this.#finishTurn({ status: "interrupted", error: "" }); }, wait).unref?.();
  }

  async interrupt() {
    const t = this.turn;
    if (!t?.turnId) return false;
    await this.call("turn/interrupt", { threadId: t.threadId, turnId: t.turnId }, 10_000);
    return true;
  }

  /** Codex 额度（5 小时窗口 + 每周窗口）：读一次，之后靠 account/rateLimits/updated 通知更新 */
  async readRateLimits({ fresh = false } = {}) {
    if (!fresh && this.rateLimits && Date.now() - (this.rateLimitsAt || 0) < 60_000) return { rateLimits: this.rateLimits, at: this.rateLimitsAt };
    await this.ensure();
    const res = await this.call("account/rateLimits/read", { excludeResetCreditDetails: true }, 15_000);
    const snap = res?.rateLimitsByLimitId?.codex || res?.rateLimits || null;
    if (snap) { this.rateLimits = snap; this.rateLimitsAt = Date.now(); }
    return { rateLimits: this.rateLimits || null, at: this.rateLimitsAt || 0, allowed: res?.ordinaryUsageAllowed ?? null };
  }

  async readAccount() {
    await this.ensure();
    const res = await this.call("account/read", {});
    const a = res?.account;
    this.account = a ? { type: a.type, email: a.email || "", planType: a.planType || "" } : null;
    return this.account;
  }

  async status() {
    const state = await this.loadState();
    const out = {
      installed: true, alive: false, loggedIn: false, account: null, busy: this.busy,
      hasThread: !!state.threadId, threadStartedAt: state.startedAt || 0,
      agentsChanged: !!state.threadId && !!state.agentsHash && state.agentsHash !== await this.agentsHash(),
      mcp: this.mcp, login: this.login, error: "",
    };
    try {
      const account = await this.readAccount();
      out.alive = this.alive;
      out.loggedIn = !!account;
      out.account = account;
    } catch (e) {
      out.alive = this.alive;
      out.installed = !/ENOENT/.test(e.message);
      out.error = gentleCodexError(e.message);
    }
    return out;
  }

  async models() {
    await this.ensure();
    const res = await this.call("model/list", {});
    return (res?.data || []).filter((m) => !m.hidden).map((m) => ({
      id: m.id || m.model, name: m.displayName || m.id, description: m.description || "",
      efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort).filter((e) => CODEX_EFFORTS.includes(e)),
      defaultEffort: m.defaultReasoningEffort || "", isDefault: !!m.isDefault,
      images: (m.inputModalities || []).includes("image"),
    }));
  }

  /** App 里直接登录：设备码方式，返回网址和一次性码 */
  async startLogin() {
    await this.ensure();
    const res = await this.call("account/login/start", { type: "chatgptDeviceCode" });
    this.login = { loginId: res?.loginId || "", url: res?.verificationUrl || "", code: res?.userCode || "", startedAt: Date.now() };
    return this.login;
  }

  async cancelLogin() {
    if (this.login?.loginId) await this.call("account/login/cancel", { loginId: this.login.loginId }).catch(() => {});
    this.login = null;
    return { ok: true };
  }
}

let shared;
/** 全后端共用一个 app-server */
export function codexBridge() {
  shared ||= new CodexBridge();
  return shared;
}
export function setCodexBridgeForTests(bridge) { shared = bridge; }
