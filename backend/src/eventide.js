import http from "node:http";
import { setImmediate } from "node:timers/promises";
import { readChat } from "./chat-store.js";
import { getRawConfig } from "./config.js";
import { messageTime } from "./time-gaps.js";
import { activeWindow } from "./windows-store.js";
import { worldbookContext } from "./worldbooks.js";

const pendingSettlements = new Map();
const SETTLEMENT_RESULTS = new Set(["neutral", "continued", "escalated", "interrupted", "cooled_down", "released"]);
const isoTime = at => at && at <= 8.64e15 ? new Date(at).toISOString() : null;

async function eventideRequest(endpoint, payload, deadline) {
  const timeout = AbortSignal.timeout(1500);
  const signal = deadline ? AbortSignal.any([timeout, deadline]) : timeout;
  signal.throwIfAborted();
  const body = payload ? JSON.stringify(payload) : undefined;
  const response = await new Promise((resolve, reject) => {
    const request = http.request(`http://127.0.0.1:18230${endpoint}`, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : undefined,
      signal,
    }, resolve);
    request.on("error", reject);
    request.end(body);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(`晚潮服务返回 HTTP ${response.statusCode}`);
  }
  response.setEncoding("utf8");
  let data = "";
  for await (const chunk of response) data += chunk;
  return JSON.parse(data);
}

export function eventideEnabled(cfg) {
  return cfg.mood?.engine === "eventide";
}

export async function activeRoleId() {
  const { roleId } = await worldbookContext(await activeWindow(), [], { limit: 0 });
  return roleId || "default";
}

export async function eventideState() {
  try {
    if (!eventideEnabled(await getRawConfig())) return null;
    const result = await eventideRequest(`/state?roleId=${encodeURIComponent(await activeRoleId())}`);
    return {
      cycle: result.cycleName || null, activeEvent: result.activeEventName || null,
      levels: Object.values(result.payload || {}).map(({ label, level }) => ({ label, level })),
    };
  } catch {
    return null;
  }
}

export function eventideUserText(message) {
  if (!message) return "";
  if (Array.isArray(message.originals) && message.originals.length)
    return message.originals.map(item => item?.text).filter(text => typeof text === "string").join("\n").slice(-6000);
  if (message.sticker) return "";
  const text = message.attachmentMeta?.text ?? message.text ?? message.content;
  return typeof text === "string" ? text.slice(-6000) : "";
}

export async function eventideContext(settings, { roleId, incoming, userId, room, regenerate }) {
  const users = incoming.filter(message => message?.role === "user");
  const current = users.at(-1);
  if (!current) return "";
  const prior = users.at(-2);
  const originals = Array.isArray(current.originals) ? current.originals : [];
  const currentAt = messageTime(originals.at(-1)?.at ?? current.at);
  const priorAt = Array.isArray(prior?.originals) ? prior.originals.at(-1)?.at : prior?.at;
  let previousAt = messageTime(originals.at(-2)?.at) ?? messageTime(priorAt);
  if (!previousAt) {
    const id = userId || originals.at(-1)?.id;
    const chat = await readChat().catch(() => null);
    const previous = chat?.messages.findLast(message => message.role === "user" && !message.call && message.room === room &&
      message.id !== id && (!currentAt || (messageTime(message.at) ?? Infinity) < currentAt));
    previousAt = messageTime(previous?.at);
  }
  const now = Date.now();
  const replyGap = previousAt ? (currentAt ?? now) - previousAt : Infinity;
  const recentReplies = !regenerate && replyGap >= 0 && replyGap < 30 * 60_000;
  try {
    const result = await eventideRequest("/tick_render", {
      roleId: roleId || "default", now: new Date(now).toISOString(), lastUserMessageAt: isoTime(previousAt),
      adult: settings.adult, callWords: settings.callWords, userText: regenerate ? "" : eventideUserText(current), recentReplies,
    });
    return typeof result?.card === "string" ? result.card : "";
  } catch {
    return "";
  }
}

export async function eventideSettlementPrompt({ roleId, userText, adult }) {
  try {
    const { prompt } = await eventideRequest("/settle_prompt", {
      roleId, userText, replyText: "（即你这一轮将写出的可见回复）", adult,
    });
    return typeof prompt === "string" ? prompt : "";
  } catch {
    return "";
  }
}

export function scheduleEventideSettlement(cfg, { roleId = "default", genId, userText, replyText, settlement, log }) {
  if (!eventideEnabled(cfg) || !replyText?.trim() || !SETTLEMENT_RESULTS.has(settlement?.settlement_result)) return;
  const now = new Date().toISOString();
  const task = (pendingSettlements.get(roleId) || Promise.resolve()).then(async () => {
    await setImmediate();
    if (!eventideEnabled(await getRawConfig())) return;
    await eventideRequest("/settle", {
      roleId, userText, replyText: replyText.slice(0, 6000), now, settlement, settlementId: genId,
    });
  }).catch(() => {
    log.warn("Eventide settlement failed");
  }).finally(() => {
    if (pendingSettlements.get(roleId) === task) pendingSettlements.delete(roleId);
  });
  pendingSettlements.set(roleId, task);
}

export async function checkEventideDream({ now, lastUserAt }) {
  try {
    const cfg = await getRawConfig();
    const { eventide } = cfg;
    if (!eventideEnabled(cfg) || !eventide.dreams) return null;
    const roleId = await activeRoleId();
    const { dream } = await eventideRequest("/dream_check", {
      roleId, now: new Date(now).toISOString(), lastUserMessageAt: isoTime(lastUserAt), adult: eventide.adult,
    });
    return typeof dream?.prompt === "string" && typeof dream.id === "string" ? { ...dream, roleId } : null;
  } catch {
    return null;
  }
}

export async function completeEventideDream(dream, { at, text, summary, tags }) {
  try {
    const cfg = await getRawConfig();
    if (!eventideEnabled(cfg) || !cfg.eventide.dreams) return;
    await eventideRequest("/dream_complete", {
      roleId: dream.roleId, dreamId: dream.id, now: new Date(at).toISOString(), text,
      summary: typeof summary === "string" ? summary.slice(0, 140) : "",
      tags: Array.isArray(tags) ? tags.filter(tag => typeof tag === "string").slice(0, 3) : [],
    });
  } catch {}
}
