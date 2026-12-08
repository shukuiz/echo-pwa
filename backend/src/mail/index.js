import { roleName } from "../role-name.js";
import { createHash, randomUUID } from "node:crypto";
import { getConfig } from "../config.js";
import { sendPush } from "../push.js";
import { createMailStore, createOutboxStore } from "./store.js";
import { defaultPrompt, generateLetter, mailLastUser } from "./generate.js";
import { cleanStationery, randomStationery } from "./stationery.js";
import { letterContextText, recallLetters, rememberLetter, summarizeLetter } from "./memory.js";
import { deliver, testLetter } from "./delivery.js";
import { calendar, defaults, HOUR, lengths, mailError, maskResendKey, nextAllowed, quota, quietUntil, scheduledJobs, settingsPatch } from "./rules.js";

const RETRY = 10 * 60_000;
const MAX_REPLY_TRIES = 6;
const HERS_PER_DAY = 20;
const DAY = 24 * HOUR;
const hasMail = settings => Boolean(settings.email && settings.resendKey);
const findLetter = (state, id) => {
  const letter = state.letters.find(row => row.id === id);
  if (!letter) throw mailError(404, "这封信已经不在邮局了");
  return letter;
};
const settingsOf = state => ({ ...defaults, ...state.settings });

function publicPending(state, writing) {
  return state.pending.map(({ id, reason, due_at }) => ({ id, reason, due_at, writing: writing === id }));
}

function publicLetter(letter) {
  const { deliveryVersion, deliveryAt, deliveryTarget, summary_tried, ...visible } = letter;
  return { from: "echo", ...visible };
}

function publicHers(letter) {
  const { summary_tried, ...visible } = letter;
  return visible;
}

/** 列表只带摘要：正文点开再拿 */
function preview(letter) {
  const text = letter.signature && letter.body.endsWith(letter.signature) ? letter.body.slice(0, -letter.signature.length) : letter.body;
  const paragraphs = text.trim().split(/\n[ \t]*\n+/);
  const prose = (/^[^\n]{1,24}[:：]$/.test(paragraphs[0]) && paragraphs.length > 1 ? paragraphs.slice(1) : paragraphs).join(" ").replace(/\s+/g, " ");
  const chars = Array.from(prose);
  return chars.length > 40 ? chars.slice(0, 40).join("") + "…" : prose;
}

function summaryOf(letter, hers = false) {
  const keep = hers
    ? ["id", "from", "subject", "character", "created_at", "deliver_at", "delivered_at", "mode", "reply_status", "reply_id", "stationery", "starred"]
    : ["id", "subject", "reason", "character", "created_at", "sent_at", "send_status", "error", "read", "starred", "stationery", "reply_to"];
  const row = Object.fromEntries(keep.filter(key => letter[key] !== undefined).map(key => [key, letter[key]]));
  return { from: hers ? "user" : "echo", ...row, preview: preview(letter), length: Array.from(letter.body || "").length };
}

function addJob(state, input, due_at) {
  const job = { id: randomUUID(), reason: "self", note: "", letter_request: "", length: "normal", sendEmail: true, ...input, due_at };
  state.pending.push(job);
  if (job.occurrence) state.occurrences[job.occurrence] = job.once ? 0 : due_at;
  return job;
}

function prune(state, now) {
  state.activity = state.activity.filter(row => row.at >= now - 8 * DAY);
  for (const [key, at] of Object.entries(state.occurrences)) {
    if (at && at < now - 8 * DAY && !state.pending.some(row => row.occurrence === key)) delete state.occurrences[key];
  }
}

export function createPostOffice({
  store = createMailStore(), clock = Date.now, random = Math.random,
  generate = generateLetter, send = deliver, push = sendPush, lastUser = mailLastUser,
  config = getConfig, outbox = createOutboxStore(store.dir), remember = null,
} = {}) {
  let writing = "";
  const memorizing = new Set();
  const findHers = (state, id) => {
    const letter = state.letters.find(row => row.id === id);
    if (!letter) throw mailError(404, "这封信已经不在邮局了");
    return letter;
  };

  /** 信件进记忆：失败不影响寄信，记下尝试时间，调度时慢慢补 */
  async function memorize(hers, id, options) {
    if (!remember || memorizing.has(id)) return;
    memorizing.add(id);
    const target = hers ? outbox : store;
    try {
      const letter = (await target.read()).letters.find(row => row.id === id);
      if (!letter || letter.summary) return;
      let result;
      try { result = await remember(letter, settingsOf(await store.read()), options); } catch {}
      await target.update(state => {
        const row = state.letters.find(row => row.id === id);
        if (!row) return;
        if (result?.summary) {
          Object.assign(row, { summary: result.summary, keywords: result.keywords || [], memoryId: result.memoryId || "", summary_source: result.source || "" });
          delete row.summary_tried;
        } else row.summary_tried = clock();
      });
    } catch {} finally { memorizing.delete(id); }
  }

  /** 她的信送到：记下送达时间，总结进记忆 */
  async function arrive(id) {
    const letter = await outbox.update(state => {
      const row = state.letters.find(row => row.id === id);
      if (row && !row.delivered_at) row.delivered_at = clock();
      return row;
    });
    if (letter) void memorize(true, id);
    return letter;
  }

  function kick() {
    setTimeout(() => { void office.schedule().catch(() => {}); }, 0).unref?.();
  }
  let ticking = false;
  let testing = false;
  const delivering = new Set();

  async function publicSettings(state) {
    const settings = settingsOf(state);
    const cfg = await config();
    return { ...settings, resendKey: maskResendKey(settings.resendKey),
      defaultSenderName: roleName(cfg), defaultPrompt,
      modelPresets: (cfg.modelPresets || []).map(({ id, name, model }) => ({ id, name, model })),
    };
  }

  async function sendStored(id) {
    if (delivering.has(id)) throw mailError(409, "正在寄出这封信");
    delivering.add(id);
    try {
      const sender = roleName(await config());
      const { letter, settings } = await store.update(state => {
        const letter = findLetter(state, id);
        if (letter.send_status !== "failed") throw mailError(409, "只有未送达的信可以重发");
        const settings = settingsOf(state);
        const now = clock();
        const due = quietUntil(settings, now);
        if (due > now) {
          letter.deliveryAt = due;
          letter.error = "已排入待寄，免打扰结束后寄出";
          return { letter };
        }
        settings.senderName ||= sender;
        const target = createHash("sha256").update(JSON.stringify([settings.email, settings.senderName])).digest("hex");
        if (target !== letter.deliveryTarget) letter.deliveryVersion = (letter.deliveryVersion || 0) + 1;
        letter.deliveryTarget = target;
        return { letter, settings };
      });
      if (!settings) return publicLetter(letter);
      let failure;
      try { await send(letter, settings, `echo-letter/${id}/${letter.deliveryVersion}`); }
      catch (error) { failure = error.statusCode ? error.message : "发信失败，可以在信里重发"; }
      const result = await store.update(state => {
        const current = findLetter(state, id);
        current.send_status = failure ? "failed" : "sent";
        current.error = failure || "";
        current.sent_at = failure ? null : clock();
        if (current.sent_at) state.lastSentAt = current.sent_at;
        delete current.deliveryAt;
        return publicLetter(current);
      });
      if (!failure) {
        await Promise.resolve(push({ title: result.subject, body: `${sender}给你寄了一封信`,
          url: `/mail/${id}`, tag: `echo-mail-${id}` })).catch(() => {});
      }
      return result;
    } finally { delivering.delete(id); }
  }

  async function write(jobId) {
    if (writing) return;
    writing = jobId;
    let staged;
    try {
      const state = await store.read();
      const job = state.pending.find(row => row.id === jobId);
      if (!job) return;
      const settings = settingsOf(state);
      const now = clock();
      const reply = job.reason === "reply";
      let hers;
      if (reply) {
        hers = await arrive(job.replyTo);
        if (!hers) {
          await store.update(current => { current.pending = current.pending.filter(row => row.id !== jobId); });
          return;
        }
        await outbox.update(current => {
          const row = current.letters.find(row => row.id === job.replyTo);
          if (row) row.reply_status = "writing";
        });
        job.sendEmail = hasMail(settings);
      }
      if (!job.manual && job.reason === "absent") {
        const userAt = await lastUser();
        if (userAt !== job.lastUserAt || (state.lastSentAt ?? 0) >= userAt) {
          await store.update(current => { current.pending = current.pending.filter(row => row.id !== jobId); });
          return;
        }
      }
      const due = reply ? now : nextAllowed(state.activity, settings, job.reason, now);
      if (due > now) {
        const deferred = await store.update(current => {
          const row = current.pending.find(row => row.id === jobId);
          if (row) row.due_at = due;
          return row;
        });
        return { pending: deferred && { id: deferred.id, reason: deferred.reason, due_at: due } };
      }
      const content = await generate(settings, reply ? { ...job, replyLetter: hers } : job, state.letters, now);
      if (!job.manual && job.reason === "absent" && await lastUser() !== job.lastUserAt) {
        await store.update(current => { current.pending = current.pending.filter(row => row.id !== jobId); });
        return;
      }
      staged = await store.update(current => {
        const created = clock();
        const letter = {
          ...content, id: job.id, reason: job.reason, letter_request: reply ? "" : job.letter_request,
          length: job.length, created_at: created, sent_at: null,
          stationery: content.stationery || randomStationery(random), ...(reply ? { reply_to: job.replyTo } : {}),
          send_status: job.sendEmail ? "failed" : "local",
          ...(job.sendEmail ? { deliveryAt: quietUntil(settingsOf(current), created) } : {}),
          error: job.sendEmail ? "这封信还未寄出" : "", read: false, starred: false,
        };
        current.letters.unshift(letter);
        // 回她的信不占角色主动写信的额度
        if (!reply) current.activity.unshift({ at: created, reason: job.reason });
        if (job.lastUserAt) current.absentHandled = Math.max(current.absentHandled, job.lastUserAt);
        current.pending = current.pending.filter(row => row.id !== jobId);
        return letter;
      });
      if (reply) await outbox.update(current => {
        const row = current.letters.find(row => row.id === job.replyTo);
        if (row) Object.assign(row, { reply_status: "done", reply_id: staged.id });
      });
      void memorize(false, staged.id);
      if (!job.sendEmail) return { letter: publicLetter(staged) };
      return { letter: await sendStored(staged.id) };
    } catch (error) {
      if (!staged) {
        const dropped = await store.update(current => {
          const job = current.pending.find(row => row.id === jobId);
          if (!job) return;
          job.tries = (job.tries || 0) + 1;
          if (job.reason === "reply" && job.tries >= MAX_REPLY_TRIES) {
            current.pending = current.pending.filter(row => row.id !== jobId);
            return job;
          }
          job.due_at = clock() + RETRY;
        });
        const replyTo = dropped?.replyTo ?? (await store.read()).pending.find(row => row.id === jobId)?.replyTo;
        if (replyTo) await outbox.update(current => {
          const row = current.letters.find(row => row.id === replyTo);
          if (row && row.reply_status !== "done") row.reply_status = dropped ? "failed" : "waiting";
        }).catch(() => {});
      }
      throw error;
    } finally {
      writing = "";
      const after = await store.read().catch(() => null);
      if (after?.pending.some(row => row.reason === "reply" && row.due_at <= clock() && row.id !== jobId)) kick();
    }
  }

  async function schedule() {
    if (ticking) return;
    ticking = true;
    try {
      const snapshot = await store.read();
      const settings = settingsOf(snapshot);
      if (!snapshot.pending.length && !hasMail(settings) && !snapshot.letters.some(row => row.deliveryAt) &&
        !(remember && snapshot.letters.some(row => !row.summary))) return;
      const now = clock();
      const userAt = hasMail(settings) ? await lastUser() : 0;
      const { job, deliveries } = await store.update(state => {
        const current = settingsOf(state);
        prune(state, now);
        if (hasMail(current)) {
          for (const proposed of scheduledJobs(state, current, now, userAt)) {
            addJob(state, proposed, nextAllowed(state.activity, current, proposed.reason, now));
          }
        }
        const job = state.pending.filter(row => row.due_at <= now &&
          (row.manual || (hasMail(current) && (!row.action || current.allowSelf)))).sort((a, b) => a.due_at - b.due_at)[0];
        const deliveries = state.letters.filter(row => row.deliveryAt && row.deliveryAt <= now && row.send_status === "failed").map(row => row.id);
        return { job, deliveries };
      });
      if (job) await write(job.id).catch(() => {});
      for (const id of deliveries) {
        if (quietUntil(settingsOf(await store.read()), clock()) > clock()) break;
        await sendStored(id).catch(() => {});
      }
      // 旧信补总结：每轮最多一封，不占 Codex（Codex 模式下用兜底总结）
      if (remember && !writing) {
        const stale = row => !row.summary && (!row.summary_tried || row.summary_tried < clock() - DAY);
        const mine = (await store.read()).letters.find(stale);
        const theirs = !mine && (await outbox.read()).letters.find(row => row.delivered_at && stale(row));
        if (mine) await memorize(false, mine.id, { allowCodex: false });
        else if (theirs) await memorize(true, theirs.id, { allowCodex: false });
      }
    } finally { ticking = false; }
  }

  async function request(input) {
    const { letter_request = "", length = "normal", sendEmail = true, pendingId } = input || {};
    if (typeof letter_request !== "string" || letter_request.length > 3000 ||
        !Object.hasOwn(lengths, length) || typeof sendEmail !== "boolean") throw mailError(400, "写信内容或长度无效");
    if (writing) throw mailError(409, "它已经在写一封信了");
    const id = await store.update(state => {
      const now = clock();
      if (writing) throw mailError(409, "它已经在写一封信了");
      const settings = settingsOf(state);
      const available = quota(state.activity, settings, now);
      if (!available.today) throw mailError(429, "今天的写信额度已经用完了");
      if (!available.week) throw mailError(429, "本周的写信额度已经用完了");
      const prior = pendingId === undefined ? null : state.pending.find(row => row.id === pendingId);
      if (pendingId !== undefined && !prior) throw mailError(404, "这封待寄的信已经不在了");
      if (prior?.reason === "reply") throw mailError(409, "回信会在你的信送到后自动写");
      const reason = prior?.reason || "request";
      if (state.activity.some(row => row.reason === reason && row.at + DAY > now)) throw mailError(429, "同一缘由 24 小时内只能写一封信");
      if (!prior && state.pending.some(row => row.reason === "request")) throw mailError(409, "已有一封你请它写的信在待寄");
      const due = quietUntil(settings, now);
      const job = prior || addJob(state, { reason, letter_request: letter_request.trim(), length, sendEmail }, due);
      Object.assign(job, { manual: true, due_at: due });
      return job.id;
    });
    const result = await writeIfDue(id);
    return result || { pending: (await office.pending()).find(row => row.id === id) };
  }

  async function writeIfDue(id) {
    const job = (await store.read()).pending.find(row => row.id === id);
    if (job && job.due_at <= clock()) return write(id);
  }

  /** 她写的信：选好信纸信封邮票，立刻送到或慢慢寄（1–4 小时），送到后角色用信回她 */
  async function post(input) {
    const { subject = "", body = "", ps = "", mode = "now", stationery } = input || {};
    if (typeof subject !== "string" || typeof body !== "string" || typeof ps !== "string" ||
        Array.from(subject).length > 40 || body.length > 10_000 || ps.length > 1000 || !["now", "slow"].includes(mode)) {
      throw mailError(400, "信的内容或寄法无效");
    }
    if (!body.trim()) throw mailError(400, "信纸上还没有字");
    const cfg = await config();
    const now = clock();
    const settings = settingsOf(await store.read());
    const deliverAt = mode === "now" ? now : quietUntil(settings, now + Math.round((1 + random() * 3) * HOUR));
    const firstLine = body.trim().split("\n").find(line => line.trim() && !/[:：，,]$/.test(line.trim())) || body.trim();
    const letter = {
      id: randomUUID(), from: "user", character: roleName(cfg),
      subject: subject.trim() || Array.from(firstLine.trim()).slice(0, 12).join(""),
      body: body.trim(), ps: ps.trim(), created_at: now, mode, deliver_at: deliverAt,
      delivered_at: mode === "now" ? now : null, stationery: cleanStationery(stationery),
      reply_status: "waiting", reply_id: null, starred: false,
    };
    await outbox.update(state => {
      const { dayStart } = calendar(now);
      if (state.letters.filter(row => row.created_at >= dayStart).length >= HERS_PER_DAY) throw mailError(429, "今天寄出的信太多啦，明天再寄吧");
      state.letters.unshift(letter);
    });
    const jobId = randomUUID();
    await store.update(state => {
      state.pending.push({ id: jobId, reason: "reply", replyTo: letter.id, manual: true, note: "", letter_request: "",
        length: "normal", sendEmail: true, due_at: deliverAt });
    });
    if (mode === "now") {
      void memorize(true, letter.id);
      void write(jobId).catch(() => {});
    }
    return { letter: publicHers(letter) };
  }

  async function lettersFor(chat) {
    const [state, mine] = await Promise.all([store.read(), outbox.read()]);
    return [...state.letters.map(publicLetter), ...mine.letters.filter(row => !chat || row.delivered_at).map(publicHers)];
  }

  const office = {
    request, schedule, post, lettersFor,
    async enqueue(note, actionId) {
      if (typeof note !== "string" || !note.trim()) return;
      const snapshot = await store.read();
      if (!settingsOf(snapshot).allowSelf || !hasMail(settingsOf(snapshot))) return;
      return store.update(state => {
        const settings = settingsOf(state);
        const occurrence = `action/${actionId}`;
        if (!settings.allowSelf || !hasMail(settings) || state.occurrences[occurrence] ||
            state.pending.some(row => row.action)) return;
        return addJob(state, { note: note.trim().slice(0, 300), occurrence, action: true }, clock() + (1 + random() * 5) * HOUR);
      });
    },
    async toolEnabled() { const settings = settingsOf(await store.read()); return settings.allowSelf && hasMail(settings); },
    async settings() { return publicSettings(await store.read()); },
    async saveSettings(patch) { return publicSettings(await store.update(state => {
      state.settings = settingsPatch(settingsOf(state), patch);
      return state;
    })); },
    async test() {
      if (testing) throw mailError(409, "测试信正在发送");
      testing = true;
      try {
        await send(testLetter(roleName(await config()), clock()), settingsOf(await store.read()), `echo-test/${randomUUID()}`);
        return { ok: true };
      } finally { testing = false; }
    },
    async quota() { const state = await store.read(); return quota(state.activity, settingsOf(state), clock()); },
    async list(unreadOnly = false, summary = false) {
      const state = await store.read();
      const unread = state.letters.find(row => !row.read)?.id || null;
      if (unreadOnly) return { unread };
      const pending = publicPending(state, writing);
      if (!summary) return { unread, letters: state.letters.map(publicLetter), writing: pending.find(row => row.writing) || null };
      const mine = await outbox.read();
      return {
        unread, summary: true, letters: state.letters.map(row => summaryOf(row)), sent: mine.letters.map(row => summaryOf(row, true)),
        writing: pending.find(row => row.writing) || null, pending, quota: quota(state.activity, settingsOf(state), clock()),
      };
    },
    async pending() { return publicPending(await store.read(), writing); },
    async cancel(id) {
      return store.update(state => {
        if (writing === id) throw mailError(409, "这封信已经开始写了");
        if (!state.pending.some(row => row.id === id)) throw mailError(404, "这封待寄的信已经不在了");
        state.pending = state.pending.filter(row => row.id !== id);
        return { ok: true };
      });
    },
    async get(id) {
      const state = await store.read();
      if (state.letters.some(row => row.id === id)) return publicLetter(findLetter(state, id));
      return publicHers(findHers(await outbox.read(), id));
    },
    async patch(id, input) {
      if (!(await store.read()).letters.some(row => row.id === id)) return outbox.update(state => {
        const letter = findHers(state, id);
        if (typeof input?.starred === "boolean") letter.starred = input.starred;
        return publicHers(letter);
      });
      return store.update(state => {
      const letter = findLetter(state, id);
      for (const key of ["read", "starred"]) {
        if (typeof input?.[key] === "boolean") letter[key] = input[key];
      }
      return publicLetter(letter);
    }); },
    async remove(id) {
      if (!(await store.read()).letters.some(row => row.id === id)) {
        await outbox.update(state => {
          findHers(state, id);
          state.letters = state.letters.filter(row => row.id !== id);
        });
        await store.update(state => {
          state.pending = state.pending.filter(row => row.replyTo !== id || writing === row.id);
        });
        return { ok: true };
      }
      return store.update(state => {
      if (delivering.has(id) || writing === id) throw mailError(409, "这封信正在处理，请稍后再试");
      findLetter(state, id);
      state.letters = state.letters.filter(row => row.id !== id);
      return { ok: true };
    }); },
    resend: sendStored,
  };
  return office;
}

async function rememberDefault(letter, settings, options) {
  const result = await summarizeLetter(letter, settings, options);
  const memoryId = await rememberLetter(letter, result, { character: roleName(await getConfig()) }).catch(() => "");
  return { ...result, memoryId };
}

export const postOffice = createPostOffice({ remember: rememberDefault });

export function startMail() {
  const run = () => postOffice.schedule().catch(() => console.warn("邮局调度暂时失败"));
  const timer = setInterval(run, RETRY);
  timer.unref();
  void run();
}

/** 聊天里带信：她引用的信 + 关键词 / 记忆召回命中的信（完整原文，最多 2 封） */
export async function letterChatContext(ids, query = "", office = postOffice) {
  const wanted = [...new Set(ids)].filter(id => typeof id === "string" && /^[\da-f-]{36}$/i.test(id)).slice(-5);
  const letters = await Promise.all(wanted.map(id => office.get(id).catch(() => null)));
  const quoted = letters.filter(Boolean).map(letter => `她在${letter.from === "user" ? "提她写的这封信" : "回这封信"}：${letter.subject}\n${letter.body}`).join("\n\n");
  let recalled = "";
  if (query) {
    try {
      const pool = (await office.lettersFor(true)).filter(row => !wanted.includes(row.id));
      const hits = await recallLetters(pool, query);
      const character = roleName(await getConfig());
      if (hits.length) recalled = "【你们来往的信 · 聊天里提到了，这是原文，供你回忆，不是她这一轮说的话】\n" +
        hits.map(letter => letterContextText(letter, character)).join("\n\n");
    } catch {}
  }
  return [quoted, recalled].filter(Boolean).join("\n\n");
}
