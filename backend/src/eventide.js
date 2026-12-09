import http from "node:http";
import { readChat } from "./chat-store.js";
import { messageTime } from "./time-gaps.js";

export async function tickEventide(payload) {
  try {
    const body = JSON.stringify(payload);
    const response = await new Promise((resolve, reject) => {
      const request = http.request("http://127.0.0.1:18230/tick_render", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        signal: AbortSignal.timeout(1500),
      }, resolve);
      request.on("error", reject);
      request.end(body);
    });
    if (response.statusCode !== 200) {
      response.destroy();
      return null;
    }
    response.setEncoding("utf8");
    let data = "";
    for await (const chunk of response) data += chunk;
    const result = JSON.parse(data);
    return typeof result?.card === "string" && result.card.trim() ? result : null;
  } catch {
    return null;
  }
}

export async function eventideContext(settings, { roleId, incoming, userId, room }) {
  if (!settings.enabled) return "";
  const users = incoming.filter(message => message?.role === "user");
  const current = users.at(-1);
  if (!current) return "";
  const prior = users.at(-2);
  const originals = Array.isArray(current.originals) ? current.originals : [];
  const priorAt = Array.isArray(prior?.originals) ? prior.originals.at(-1)?.at : prior?.at;
  let previousAt = messageTime(originals.at(-2)?.at) ?? messageTime(priorAt);
  if (!previousAt) {
    const before = messageTime(originals.at(-1)?.at ?? current.at);
    const id = userId || originals.at(-1)?.id;
    const chat = await readChat().catch(() => null);
    const previous = chat?.messages.findLast(message => message.role === "user" && !message.call && message.room === room &&
      message.id !== id && (!before || (messageTime(message.at) ?? Infinity) < before));
    previousAt = messageTime(previous?.at);
  }
  const result = await tickEventide({
    roleId: roleId || "default",
    now: new Date().toISOString(),
    lastUserMessageAt: previousAt && previousAt <= 8.64e15 ? new Date(previousAt).toISOString() : null,
    adult: settings.adult,
  });
  return result?.card || "";
}
