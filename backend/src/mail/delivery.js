import { request } from "node:https";
import { connect as connectTLS } from "node:tls";
import { balanceProxy, proxySocket } from "../keychain-balance.js";
import { calendar, mailError } from "./rules.js";
import { paperHeader, renderLetterEmail, splitLetter } from "./email-html.js";
import { randomStationery } from "./stationery.js";

const endpoint = new URL("https://api.resend.com/emails");

function frontendLink(letter, env) {
  if (!letter.id) return "";
  try {
    const url = new URL(env.ECHO_FRONTEND_URL || env.ECHO_APP_URL || env.ECHO_AUTH_ORIGIN || env.NEXT_PUBLIC_SITE_URL);
    return ["https:", "http:"].includes(url.protocol) ? new URL(`/mail/${encodeURIComponent(letter.id)}`, url).href : "";
  } catch { return ""; }
}

/** 寄到邮箱的样子：和 App 邮局里同一封信同一套信纸 / 信封 / 邮票（见 email-html.js） */
export function formatEmail(letter, env = process.env) {
  const link = frontendLink(letter, env);
  const { html } = renderLetterEmail(letter, { env, link });
  const { prose, signature } = splitLetter(letter);
  const text = [paperHeader(letter), letter.subject, prose, signature, letter.ps && `P.S. ${letter.ps}`, link && `在 echo 里打开：${link}`].filter(Boolean).join("\n\n");
  return { html, text };
}

export async function deliver(letter, settings, idempotencyKey) {
  if (!settings.email || !settings.resendKey) throw mailError(400, "请先在邮局设置填写收件邮箱和 Resend API Key");
  let proxy;
  try { proxy = balanceProxy(); } catch { throw mailError(502, "发信代理配置无效，需要 socks5h"); }
  if (!proxy) throw mailError(502, "后端尚未配置发信所需的 socks5h 代理");
  const sender = (settings.senderName || letter.character || "TA").replace(/[<>\x00-\x1f]/g, "").trim() || "TA";
  const payload = JSON.stringify({ from: `${sender} <onboarding@resend.dev>`, to: [settings.email],
    subject: letter.subject, ...formatEmail(letter) });
  const signal = AbortSignal.timeout(18_000);
  let socket;
  try {
    socket = await proxySocket(proxy, endpoint, undefined, signal);
    await new Promise((resolve, reject) => {
      const req = request(endpoint, {
        method: "POST", signal, createConnection: () => connectTLS({ socket, servername: endpoint.hostname }),
        headers: { Authorization: `Bearer ${settings.resendKey}`, "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload), "Idempotency-Key": idempotencyKey },
      }, res => {
        res.on("error", reject);
        res.resume();
        if (res.statusCode >= 200 && res.statusCode < 300) resolve();
        else {
          const detail = { 401: "请检查 API Key", 403: "请检查 Key 权限及收件邮箱是否为 Resend 账号邮箱", 429: "请求太频繁，请稍后再试" }[res.statusCode];
          reject(mailError(502, `Resend 返回 HTTP ${res.statusCode}${detail ? `，${detail}` : ""}`));
        }
      });
      req.on("error", reject);
      req.end(payload);
    });
  } catch (error) {
    if (error.statusCode) throw error;
    throw mailError(502, signal.aborted ? "发信超时，可以在信里重发" : "连不上 Resend，请检查发信代理");
  } finally {
    socket?.destroy();
  }
}

export function testLetter(character, now) {
  return {
    subject: "邮局测试信", body: "你的邮局已经可以寄信了。", ps: "", character,
    signature: character, created_at: now, meta: { timeOfDay: calendar(now).timeOfDay },
    stationery: randomStationery(),
  };
}
