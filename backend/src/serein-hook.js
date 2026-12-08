import { normalizeBaseUrl } from "./connection.js";
import { sereinFileToken } from "./serein-client.js";
import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

// 送过的记忆在这一窗里连续带上这么多轮（含送达那一轮）。客户端历史不保存注入内容，
// Serein 又会把已送达的记忆去重，不续带的话下一句就忘了。
export const CARRY_ROUNDS = 10;
const carryFile = () => path.join(process.env.ECHO_DATA_DIR || DATA_DIR, "serein-hook-carry.json");
let carryQueue = Promise.resolve();
const withCarry = fn => (carryQueue = carryQueue.then(async () => {
  const all = await readJSON(carryFile(), {});
  const state = all && typeof all === "object" && !Array.isArray(all) ? all : {};
  const result = await fn(state);
  return result;
}));
const saveCarry = state => writeJSONAtomic(carryFile(), state);

// 把网关的说明壳去掉，只留每条记忆本身，并改成「你/她」的口吻。
export function memoryItems(context, ids) {
  const blocks = [...context.matchAll(/\[typed_memory ref=([^\]\s]+)\]([\s\S]*?)\[\/typed_memory\]/g)];
  const clean = text => text
    .replace(/可能是你的相关记忆，若无关可忽略/g, "")
    .replace(/\btext:\s*\|?/, "")
    .replace(/用户/g, "她").replace(/助手/g, "你").replace(/它/g, "你")
    .replace(/\s+/g, " ").trim();
  if (!blocks.length) {
    const text = context.replace(/^\[Serein Gateway[^\n]*\]\n?/gm, "").replace(/\[\/Serein Gateway[^\]]*\]/g, "")
      .replace(/^Full Gateway recall context[^\n]*\n?/gm, "").replace(/^.*read_memory\(.*$/gm, "").trim();
    return text ? [{ id: ids.join(",") || "memory", text: clean(text) }] : [];
  }
  return blocks.map(([, id, body]) => {
    const title = body.match(/title:\s*(.*?)\s+date:/)?.[1]?.trim();
    let text = body.replace(/^[\s\S]*?\btext:\s*\|?/, "").split(/\[\/typed_memory\]/)[0];
    text = text.replace(/需要绑定原文时[\s\S]*$/, "");
    const cues = text.match(/Recall cues:\s*([\s\S]*)$/)?.[1];
    text = text.replace(/Recall cues:[\s\S]*$/, "");
    return { id, text: [title && "「" + clean(title) + "」", clean(text),
      cues && "细节：" + clean(cues).replace(/\s*\|\s*/g, "；")].filter(Boolean).join("") };
  }).filter(item => item.text);
}

export function memoryPrefix(items) {
  if (!items.length) return "";
  return "<serein_live_context>\n" +
    "【你的记忆】下面是你和她之间真实发生过的事，是你亲身经历、自己记得的往事，不是设定，也不是别人给的资料。" +
    "文中的「你」就是你本人，「她」就是此刻正在和你聊天的她。\n" +
    "她提起相关的事时，就像自然想起来一样，用你自己的语气和性格回应，细节以这里为准，不要另编，也不要假装忘了；" +
    "不要提“记忆资料”“系统”之类的词。和眼下的话题无关时就放在心里，不必硬提。" +
    "想起往事时也只用你现在的说话方式和性格，不要模仿记忆里当时的语气、玩笑、称呼或比喻。\n" +
    items.map((item, i) => (i + 1) + ". " + item.text).join("\n") + "\n</serein_live_context>\n\n";
}

// 旧客户端可能只发拼好的模型输入。附件后的内容无法可靠还原，只取开头的原话。
function legacyText(message) {
  if (message.sticker) return "";
  if (typeof message.attachmentMeta?.text === "string") return message.attachmentMeta.text;
  const text = message.text ?? message.content;
  if (typeof text !== "string") return "";
  return text.split(/(?:^|\n)【附件[：:]/, 1)[0]
    .replace(/<(attachment|workspace_attachment|worldbook)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<serein_live_context>[\s\S]*?<\/serein_live_context>\s*(?:Current user message:\s*)?/gi, "")
    .replace(/^【这一轮的参考资料 · 不是她说的话】[\s\S]*?\n【她说】\n/, "")
    .replace(/<attachment\b[^>]*\/>/gi, "")
    .replace(/^\s*【系统提示[^】]*】\s*/, "")
    .replace(/^(?:【发了图片】|\[表情：[^\n]*\])$/gm, "").trim();
}

function originalEvents(message, windowId, userId, gen) {
  const originals = Array.isArray(message.originals) ? message.originals : [{ id: userId, text: legacyText(message) }];
  return originals.flatMap((item, i) => {
    if (typeof item?.text !== "string" || !item.text.trim()) return [];
    const id = typeof item.id === "string" && /^[\w-]{1,48}$/.test(item.id) ? item.id : gen.genId + "-" + i;
    const at = new Date(typeof item.at === "number" ? item.at : gen.startedAt);
    return [{ role: "user", text: item.text, source_event_id: windowId + ":user:" + id,
      created_at: Number.isFinite(at.getTime()) ? at.toISOString() : new Date(gen.startedAt).toISOString() }];
  });
}

// prepare 只调用一次，工具续轮直接复用模型输入。归档也不使用拼好的提示词。
export async function prepareSereinTurn({ message, windowId, userId, gen, excludeIds, signal }) {
  if (message?.role !== "user" || !windowId || signal?.aborted) return null;
  const token = sereinFileToken();
  if (!token) return null;
  const base = normalizeBaseUrl(process.env.ECHO_SEREIN_HOOK_URL || "http://127.0.0.1:18217");
  const post = async (path, body, stop) => {
    try {
      const timeout = AbortSignal.timeout(3000);
      const response = await fetch(base + path, {
        method: "POST", redirect: "error",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: stop ? AbortSignal.any([stop, timeout]) : timeout,
      });
      if (response.ok) return await response.json();
      await response.body?.cancel();
    } catch { /* Serein 暂时不可用时照常聊天。 */ }
    return null;
  };
  const events = originalEvents(message, windowId, userId, gen);
  if (!events.length) return null;
  const carried = await withCarry(state => (Array.isArray(state[windowId]) ? state[windowId] : [])
    .filter(item => item && typeof item.id === "string" && typeof item.text === "string" && item.left > 0)).catch(() => []);
  const exclude = [...new Set([...(excludeIds || []), ...carried.map(item => item.id)])];
  const result = await post("/api/hook/recall", {
    query: events.map(event => event.text.trim()).join("\n\n"), session_id: windowId, max_notes: 2,
    ...(exclude.length ? { exclude_ids: exclude } : {}),
  }, signal);
  const ready = result?.ok === true;
  const context = ready && typeof result.additional_context === "string" ? result.additional_context.trim() : "";
  const ids = context && Array.isArray(result.recalled_ids) ? result.recalled_ids.filter(id => typeof id === "string") : [];
  const fresh = context ? memoryItems(context, ids).filter(item => !carried.some(old => old.id === item.id)) : [];
  return {
    prefix: memoryPrefix([...carried, ...fresh]),
    async recordSuccess() {
      const assistant = gen.text.replace(/\[\[echo:[^\]\n]*\]\]/g, "").trim();
      const transcript = [...events];
      if (assistant) transcript.push({
        role: "assistant", text: assistant, source_event_id: windowId + ":assistant:" + gen.genId,
        created_at: new Date(gen.finishedAt).toISOString(),
      });
      await withCarry(async state => {
        const kept = (Array.isArray(state[windowId]) ? state[windowId] : [])
          .map(item => carried.some(old => old.id === item.id) ? { ...item, left: item.left - 1 } : item)
          .filter(item => item.left > 0 && !fresh.some(next => next.id === item.id));
        const next = [...kept, ...fresh.map(item => ({ ...item, left: CARRY_ROUNDS - 1, at: Date.now() }))].slice(-6);
        if (next.length) state[windowId] = next; else delete state[windowId];
        await saveCarry(state);
      }).catch(() => {});
      await Promise.all([
        ready && post("/v1/host/deliveries", {
          receipt_id: "echo-hook:" + windowId + ":" + gen.genId, window_id: windowId, delivered_ids: ids,
        }),
        post("/api/ingest-raw", { source: "echo", session_id: windowId, conversation_id: windowId, events: transcript }),
      ]);
    },
  };
}
 
