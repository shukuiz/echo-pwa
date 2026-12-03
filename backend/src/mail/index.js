import { createHash, randomUUID } from "node:crypto";
import { getConfig } from "../config.js";
import { sendPush } from "../push.js";
import { createMailStore } from "./store.js";
import { defaultPrompt, generateLetter, mailLastUser, roleName } from "./generate.js";
import { deliver, testLetter } from "./delivery.js";
import { defaults, HOUR, lengths, mailError, maskResendKey, nextAllowed, quota, quietUntil, scheduledJobs, settingsPatch } from "./rules.js";

const RETRY = 10 * 60_000;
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
  const { deliveryVersion, deliveryAt, deliveryTarget, ...visible } = letter;
  return visible;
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
  config = getConfig,
} = {}) {
  let writing = "";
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
        await Promise.resolve(push({ title: result.subject, body: `${result.character}给你寄了一封信`,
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
      if (!job.manual && job.reason === "absent") {
        const userAt = await lastUser();
        if (userAt !== job.lastUserAt || (state.lastSentAt ?? 0) >= userAt) {
          await store.update(current => { current.pending = current.pending.filter(row => row.id !== jobId); });
          return;
        }
      }
      const due = nextAllowed(state.activity, settings, job.reason, now);
      if (due > now) {
        const deferred = await store.update(current => {
          const row = current.pending.find(row => row.id === jobId);
          if (row) row.due_at = due;
          return row;
        });
        return { pending: deferred && { id: deferred.id, reason: deferred.reason, due_at: due } };
      }
      const content = await generate(settings, job, state.letters, now);
      if (!job.manual && job.reason === "absent" && await lastUser() !== job.lastUserAt) {
        await store.update(current => { current.pending = current.pending.filter(row => row.id !== jobId); });
        return;
      }
      staged = await store.update(current => {
        const created = clock();
        const letter = {
          ...content, id: job.id, reason: job.reason, letter_request: job.letter_request,
          length: job.length, created_at: created, sent_at: null,
          send_status: job.sendEmail ? "failed" : "local",
          ...(job.sendEmail ? { deliveryAt: quietUntil(settingsOf(current), created) } : {}),
          error: job.sendEmail ? "这封信还未寄出" : "", read: false, starred: false,
        };
        current.letters.unshift(letter);
        current.activity.unshift({ at: created, reason: job.reason });
        if (job.lastUserAt) current.absentHandled = Math.max(current.absentHandled, job.lastUserAt);
        current.pending = current.pending.filter(row => row.id !== jobId);
        return letter;
      });
      if (!job.sendEmail) return { letter: publicLetter(staged) };
      return { letter: await sendStored(staged.id) };
    } catch (error) {
      if (!staged) await store.update(current => {
        const job = current.pending.find(row => row.id === jobId);
        if (job) job.due_at = clock() + RETRY;
      });
      throw error;
    } finally { writing = ""; }
  }

  async function schedule() {
    if (ticking) return;
    ticking = true;
    try {
      const snapshot = await store.read();
      const settings = settingsOf(snapshot);
      if (!snapshot.pending.length && !hasMail(settings) && !snapshot.letters.some(row => row.deliveryAt)) return;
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

  const office = {
    request, schedule,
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
    async list(unreadOnly = false) {
      const state = await store.read();
      const unread = state.letters.find(row => !row.read)?.id || null;
      return unreadOnly ? { unread } : { unread, letters: state.letters.map(publicLetter), writing: publicPending(state, writing).find(row => row.writing) || null };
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
    async get(id) { return publicLetter(findLetter(await store.read(), id)); },
    async patch(id, input) { return store.update(state => {
      const letter = findLetter(state, id);
      for (const key of ["read", "starred"]) {
        if (typeof input?.[key] === "boolean") letter[key] = input[key];
      }
      return publicLetter(letter);
    }); },
    async remove(id) { return store.update(state => {
      if (delivering.has(id) || writing === id) throw mailError(409, "这封信正在处理，请稍后再试");
      findLetter(state, id);
      state.letters = state.letters.filter(row => row.id !== id);
      return { ok: true };
    }); },
    resend: sendStored,
  };
  return office;
}

export const postOffice = createPostOffice();

export function startMail() {
  const run = () => postOffice.schedule().catch(() => console.warn("邮局调度暂时失败"));
  const timer = setInterval(run, RETRY);
  timer.unref();
  void run();
}

export async function letterChatContext(ids) {
  const letters = await Promise.all([...new Set(ids)].filter(id => typeof id === "string" && /^[\da-f-]{36}$/i.test(id))
    .slice(-5).map(id => postOffice.get(id).catch(() => null)));
  return letters.filter(Boolean).map(letter => `她在回这封信：${letter.subject}\n${letter.body}`).join("\n\n");
}
