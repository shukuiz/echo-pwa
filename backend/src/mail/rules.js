export const HOUR = 3600_000;
const DAY = 24 * HOUR;
const SHANGHAI = 8 * HOUR;
export const reasons = { self: "自己想写", absent: "久未见", anniversary: "纪念日", request: "你要的" };
export const lengths = { short: "150–300", normal: "300–600", long: "600–900" };
export const defaults = {
  email: "", senderName: "", resendKey: "", allowSelf: true, absentHours: 48,
  weekly: false, weekday: 1, anniversaries: [], dailyMax: 1, weeklyMax: 3,
  quietStart: "00:00", quietEnd: "08:00", modelPresetId: "", prompt: "",
};

export const mailError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

export function settingsPatch(current, patch = {}) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw mailError(400, "邮局设置无效");
  const next = { ...current };
  for (const [name, max] of Object.entries({ email: 254, senderName: 80, resendKey: 200, modelPresetId: 24, prompt: 40_000 })) {
    if (!(name in patch)) continue;
    const v = patch[name];
    if (typeof v !== "string" || v.length > max) throw mailError(400, "邮局设置的文字格式或长度无效");
    if (name === "resendKey" && v === maskResendKey(current.resendKey) && v) continue;
    next[name] = name === "prompt" && v.trim() ? v : v.trim();
  }
  if (/[<>\r\n\x00-\x1f]/.test(next.senderName)) throw mailError(400, "发件人名称格式不正确");
  if (next.email && !/^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(next.email)) throw mailError(400, "收件邮箱格式不正确");
  if (next.resendKey && !/^re_[A-Za-z0-9_-]{5,}$/.test(next.resendKey)) throw mailError(400, "Resend API Key 格式不正确");
  for (const [name, min, max] of [["absentHours", 1, 8760], ["weekday", 0, 6], ["dailyMax", 1, 24], ["weeklyMax", 1, 100]]) {
    if (!(name in patch)) continue;
    const v = patch[name];
    if (!Number.isInteger(v) || v < min || v > max) throw mailError(400, "邮局的时间或封数超出范围");
    next[name] = v;
  }
  for (const name of ["allowSelf", "weekly"]) {
    if (!(name in patch)) continue;
    if (typeof patch[name] !== "boolean") throw mailError(400, "邮局开关设置无效");
    next[name] = patch[name];
  }
  for (const name of ["quietStart", "quietEnd"]) {
    if (!(name in patch)) continue;
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(patch[name])) throw mailError(400, "免打扰时间需要用 HH:MM");
    next[name] = patch[name];
  }
  if ("anniversaries" in patch) {
    if (!Array.isArray(patch.anniversaries) || patch.anniversaries.length > 50) throw mailError(400, "最多可以设置 50 个纪念日");
    next.anniversaries = patch.anniversaries.map(item => {
      const { name, date, repeat } = item || {};
      if (typeof name !== "string" || !name.trim() || name.length > 80 || typeof date !== "string" ||
          !/^\d{2}-\d{2}$/.test(date) || new Date(`2000-${date}T00:00:00Z`).toJSON()?.slice(5, 10) !== date ||
          typeof repeat !== "boolean") throw mailError(400, "纪念日需要名称、有效的月日和重复设置");
      return { name: name.trim(), date, repeat };
    });
  }
  return next;
}

export const maskResendKey = key => key ? `re_****${key.slice(-4)}` : "";

export function calendar(now) {
  const date = new Date(now + SHANGHAI);
  const hour = date.getUTCHours();
  const weekday = date.getUTCDay();
  const dayStart = Math.floor((now + SHANGHAI) / DAY) * DAY - SHANGHAI;
  const weekStart = dayStart - ((weekday + 6) % 7) * DAY;
  return {
    date: date.toISOString().slice(0, 10), time: date.toISOString().slice(11, 16), dayStart, weekStart,
    weekday: "星期" + "日一二三四五六"[weekday],
    timeOfDay: hour < 4 ? "深夜" : hour < 7 ? "清晨" : hour < 12 ? "上午" : hour < 17 ? "午后" : hour < 20 ? "傍晚" : "夜里",
  };
}

export function quota(activity, settings, now) {
  const { dayStart, weekStart } = calendar(now);
  return {
    today: Math.max(0, settings.dailyMax - activity.filter(row => row.at >= dayStart).length),
    week: Math.max(0, settings.weeklyMax - activity.filter(row => row.at >= weekStart).length),
  };
}

function minutes(time) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

export function quietUntil(settings, now) {
  const { time, dayStart } = calendar(now);
  const start = minutes(settings.quietStart);
  const end = minutes(settings.quietEnd);
  const minute = minutes(time);
  if (start === end || (start < end ? minute < start || minute >= end : minute < start && minute >= end)) return now;
  return dayStart + end * 60_000 + (start > end && minute >= start ? DAY : 0);
}

export function nextAllowed(activity, settings, reason, now) {
  const { dayStart, weekStart } = calendar(now);
  const available = quota(activity, settings, now);
  const previous = activity.find(row => row.reason === reason);
  let due = Math.max(now, previous ? previous.at + DAY : now,
    available.today ? now : dayStart + DAY, available.week ? now : weekStart + 7 * DAY);
  return quietUntil(settings, due);
}

export function scheduledJobs(state, settings, now, lastUserAt) {
  const { date, weekStart } = calendar(now);
  const jobs = [];
  if (lastUserAt && now - lastUserAt >= settings.absentHours * HOUR && lastUserAt > (state.absentHandled ?? 0)
      && (state.lastSentAt ?? 0) < lastUserAt) {
    jobs.push({ reason: "absent", occurrence: `absent/${lastUserAt}`, lastUserAt });
  }
  const weekDue = weekStart + ((settings.weekday + 6) % 7) * DAY + 21 * HOUR;
  if (settings.weekly && now >= weekDue && now < weekDue + 3 * HOUR) jobs.push({ reason: "self", occurrence: `weekly/${weekStart}` });
  for (const item of settings.anniversaries) {
    if (item.date !== date.slice(5)) continue;
    const prefix = `anniversary/${item.date}/${item.name}`;
    if (Object.hasOwn(state.occurrences, prefix)) continue;
    jobs.push({
      reason: "anniversary", note: item.name,
      occurrence: item.repeat ? `${prefix}/${date.slice(0, 4)}` : prefix,
      ...(item.repeat ? {} : { once: true }),
    });
  }
  return jobs.filter(job => !Object.hasOwn(state.occurrences, job.occurrence) && !state.pending.some(row => row.occurrence === job.occurrence));
}
