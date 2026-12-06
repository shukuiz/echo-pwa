import path from "node:path";
import { readJSON, writeJSONAtomic } from "./storage.js";

const HOUR = 3_600_000, DAY = 24 * HOUR, GAP = 5 * 60_000, LATE_MIN = 30 * 60_000;

export function listeningClock(timeZone) {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const local = at => {
    const { year, month, day, hour, minute, second } = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
    return { day: `${year}-${month}-${day}`, hour: Number(hour), hourMillis: Number(minute) * 60000 + Number(second) * 1000 + at % 1000 };
  };
  const shiftDay = (day, amount) => new Date(Date.parse(day + "T00:00:00Z") + amount * DAY).toISOString().slice(0, 10);
  // Find local 05:00 using the timezone at the boundary, including DST changes.
  const boundary = day => {
    const target = Date.parse(day + "T05:00:00Z");
    let guess = target;
    for (let i = 0; i < 4; i++) {
      const value = local(guess);
      const delta = target - (Date.parse(value.day + "T00:00:00Z") + value.hour * HOUR + value.hourMillis);
      if (!delta) break;
      guess += delta;
    }
    return guess;
  };
  return { local, shiftDay, boundary };
}

const artistsOf = row => String(row.artist || "").split(/\s+\/\s+/).filter(Boolean);
const segmentsOf = row => row.segments?.length ? row.segments : [{ at: row.startedAt, seconds: row.listenedSec }];
const song = row => `《${row.name}》`;

export function detectListeningAnomalies(records, { from, to, local, since = 0 }) {
  const rows = records.filter(row => !row.roomId && row.startedAt >= since).sort((a, b) => a.startedAt - b.startedAt);
  const intervals = [];
  // 0 点到 5 点：只听一两首歌不算熬夜（常常是睡前听一首就睡了），累计够久才记
  const lateFrom = to - 5 * HOUR;
  let late, lateMillis = 0;
  for (const row of rows) {
    for (const segment of segmentsOf(row)) {
      const end = Math.min(to, segment.at + segment.seconds * 1000);
      if (end > segment.at) intervals.push({ start: segment.at, end });
      const start = Math.max(from, lateFrom, segment.at);
      if (end <= start) continue;
      lateMillis += end - start;
      late ??= { hour: local(start).hour, row };
    }
  }
  intervals.sort((a, b) => a.start - b.start);
  const hits = [];
  if (late && lateMillis >= LATE_MIN) hits.push(`凌晨 ${late.hour} 点还在听${song(late.row)}，0 点到 5 点一共听了 ${Math.round(lateMillis / 60000)} 分钟`);

  const played = rows.filter(row => row.startedAt >= from && row.startedAt < to);
  let previous, repeat = 0, mostRepeated;
  for (const row of played) {
    const adjacent = previous?.id === row.id && row.startedAt - previous.end <= GAP;
    if (row.repeated === true || row.repeated === undefined) {
      repeat = adjacent ? repeat + 1 : 1;
      if (repeat >= 5 && (!mostRepeated || repeat > mostRepeated.count)) mostRepeated = { row, count: repeat };
    } else repeat = 0;
    previous = { id: row.id, end: Math.max(...segmentsOf(row).map(s => s.at + s.seconds * 1000)) };
  }
  if (mostRepeated) hits.push(`单曲循环${song(mostRepeated.row)} ${mostRepeated.count} 遍`);

  const baseline = rows.filter(row => row.startedAt >= from - 30 * DAY && row.startedAt < from);
  const prior = new Map(), today = new Map();
  if (baseline.length >= 7) {
    for (const row of baseline) for (const artist of artistsOf(row)) prior.set(artist, (prior.get(artist) ?? 0) + 1);
    for (const row of played) for (const artist of artistsOf(row)) {
      const group = today.get(artist) ?? { count: 0, ids: new Set() };
      group.count++;
      group.ids.add(row.id);
      today.set(artist, group);
    }
    const newArtist = [...today].filter(([name, group]) => group.count >= 5 && group.ids.size >= 3 && (prior.get(name) ?? 0) <= 1)
      .sort((a, b) => b[1].count - a[1].count)[0];
    if (newArtist) hits.push(`突然听了 平时很少听的歌手 ${newArtist[0]} 的歌，共 ${newArtist[1].count} 次`);
  }

  let continuous = 0, longest = 0, lastEnd = 0;
  for (const { start, end } of intervals) {
    if (start - lastEnd > GAP) continuous = 0;
    const begins = Math.max(start, lastEnd);
    const thresholdAt = begins + 3 * HOUR - continuous;
    continuous += Math.max(0, end - begins);
    if (thresholdAt >= from && continuous > 3 * HOUR) longest = Math.max(longest, continuous);
    lastEnd = Math.max(lastEnd, end);
  }
  if (longest > 3 * HOUR) hits.push(`一口气听了 ${Math.floor(longest / HOUR)} 小时 ${Math.floor(longest % HOUR / 60000)} 分钟`);
  return hits.join("；");
}

export function createAnomalyMemory({ dir, history, preferences, timeZone, now = () => Date.now() }) {
  const file = path.join(dir, "music-anomalies.json");
  const { local, boundary, shiftDay } = listeningClock(timeZone);
  let scanning;
  const enabled = prefs => Boolean(prefs.cookie && prefs.noticeAnomalies !== false);
  const read = () => readJSON(file, { scanned: "", notes: [] });
  async function scan() {
    const prefs = await preferences();
    if (!enabled(prefs)) return;
    const { day, hour } = local(now());
    const cycle = hour >= 5 ? day : shiftDay(day, -1);
    const state = await read();
    const since = prefs.anomalySince || 0;
    if (state.scanned === cycle && (state.since || 0) === since) return;
    const rows = await history.rows();
    // Revisit the three-day window on each daily pass so offline reports can arrive late.
    const notes = [2, 1, 0].flatMap(offset => {
      const day = shiftDay(cycle, -offset), previous = shiftDay(day, -1);
      const from = boundary(previous), to = boundary(day);
      const value = detectListeningAnomalies(rows, { from, to, local, since });
      return value ? [{ at: to, text: `${previous.slice(5)} 05:00 至 ${day.slice(5)} 05:00，${value}` }] : [];
    });
    const latest = await preferences();
    if (enabled(latest) && (latest.anomalySince || 0) === since) await writeJSONAtomic(file, { scanned: cycle, since, notes }, { mode: 0o600 });
  }
  return {
    scan() {
      scanning ??= scan().finally(() => { scanning = undefined; });
      return scanning;
    },
    async latest() {
      const prefs = await preferences();
      if (!enabled(prefs)) return "";
      const state = await read();
      const at = now();
      return state.notes.findLast(note => note.at > at - 3 * DAY && note.at <= at && note.at >= (prefs.anomalySince || 0))?.text || "";
    },
  };
}
