import { request } from "node:https";
import { connect as connectTLS } from "node:tls";
import { balanceProxy, proxySocket } from "../keychain-balance.js";
import { calendar, mailError } from "./rules.js";

const endpoint = new URL("https://api.resend.com/emails");
const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const lines = value => escape(value).replace(/\n/g, "<br>");
const serif = "font-family:'Songti SC','Noto Serif SC',serif";
function paperDate(at) {
  const [, month, day] = calendar(at).date.split("-").map(Number);
  const digits = "〇一二三四五六七八九";
  const number = n => n < 10 ? digits[n] : (n >= 20 ? digits[Math.floor(n / 10)] : "") + "十" + (n % 10 ? digits[n % 10] : "");
  return number(month) + "月" + number(day) + "日";
}

function frontendLink(letter, env) {
  if (!letter.id) return "";
  try {
    const url = new URL(env.ECHO_FRONTEND_URL || env.ECHO_APP_URL || env.ECHO_AUTH_ORIGIN || env.NEXT_PUBLIC_SITE_URL);
    return ["https:", "http:"].includes(url.protocol) ? new URL(`/mail/${encodeURIComponent(letter.id)}`, url).href : "";
  } catch { return ""; }
}

export function formatEmail(letter, env = process.env) {
  const header = [paperDate(letter.created_at), letter.meta.timeOfDay, letter.meta.weather].filter(Boolean).join(" · ");
  const signature = letter.signature || "";
  const prose = signature && letter.body.endsWith(signature) ? letter.body.slice(0, -signature.length).trimEnd() : letter.body;
  const paragraphs = prose.split(/\n[ \t]*\n+/).map(value => `<p style="margin:0 0 14px">${lines(value)}</p>`).join("");
  const link = frontendLink(letter, env);
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#F4F1EA" style="background:#F4F1EA"><tr>
<td align="center" style="padding:22px 18px 30px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#FAF7F0" style="max-width:560px;background:#FAF7F0;border-radius:4px">
<tr><td style="padding:26px 26px 24px;color:#2B2925">
<div style="text-align:center;color:#8A857A;font-size:12px;letter-spacing:1px">${escape(header)}</div>
<h1 style="margin:10px 0 16px;text-align:center;${serif};font-size:19px;font-weight:400">${escape(letter.subject)}</h1>
<table role="presentation" align="center" width="28" cellspacing="0" cellpadding="0"><tr><td height="1" bgcolor="#C9C2B3" style="font-size:1px;line-height:1px">&nbsp;</td></tr></table>
<div style="padding-top:16px;${serif};font-size:15px;line-height:1.9">${paragraphs}
<div style="text-align:right">${lines(signature)}</div></div>
${letter.ps ? `<div style="margin-top:16px;padding-top:12px;border-top:1px solid #D8D1C2;${serif};font-size:14px;line-height:1.9"><span style="color:#8A857A;font:11px sans-serif">P.S.</span> ${lines(letter.ps)}</div>` : ""}
</td></tr></table>
${link ? `<div style="padding-top:16px;font:11px sans-serif"><a href="${escape(link)}" style="color:#827D71">在 echo 里打开</a></div>` : ""}
</td></tr></table></body></html>`;
  const text = [header, letter.subject, prose, signature, letter.ps && `P.S. ${letter.ps}`, link && `在 echo 里打开：${link}`].filter(Boolean).join("\n\n");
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
  };
}
