import path from "node:path";
import { readFile } from "node:fs/promises";
import { writeJSONAtomic } from "./storage.js";
import { MusicError, musicId, text, https } from "./music-data.js";

const DAY = 86_400_000;

export function createListeningHistory(dir, serialize, timeZone) {
  const file = path.join(dir, "music-history.json");
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  });
  function local(at) {
    const parts = Object.fromEntries(formatter.formatToParts(at).map(p => [p.type, p.value]));
    return { day: [parts.year, parts.month, parts.day].join("-"), hour: Number(parts.hour) };
  }

  // All reads and writes share the queue, including pruning on the first read after a long absence.
  function update(entry) {
    return serialize(async () => {
      let saved;
      try { saved = JSON.parse(await readFile(file, "utf8")); }
      catch (error) { if (error.code !== "ENOENT") throw error; saved = []; }
      const cutoff = Date.now() - 60 * DAY;
      const rows = saved.filter(row => row.startedAt >= cutoff);
      let changed = rows.length !== saved.length;
      if (entry && entry.startedAt >= cutoff && entry.listenedSec >= 15) {
        const existing = rows.find(row => row.id === entry.id && row.startedAt === entry.startedAt);
        if (!existing) { rows.push(entry); changed = true; }
        else if (entry.listenedSec > existing.listenedSec) { existing.listenedSec = entry.listenedSec; changed = true; }
      }
      if (changed) {
        rows.sort((a, b) => b.startedAt - a.startedAt);
        await writeJSONAtomic(file, rows, { mode: 0o600 });
      }
      return rows;
    });
  }

  return {
    async record(body) {
      const id = musicId(body?.id), name = text(body.name);
      if (!name || !Number.isSafeInteger(body.startedAt) || body.startedAt <= 0 || body.startedAt > Date.now() + 60000 ||
          !Number.isFinite(body.listenedSec) || body.listenedSec < 0 || !Number.isSafeInteger(Math.floor(body.listenedSec))) {
        throw new MusicError(400, "收听记录的歌名、时间或时长无效");
      }
      await update({ id, name, artist: text(body.artist), cover: https(body.cover), startedAt: body.startedAt, listenedSec: Math.floor(body.listenedSec) });
    },
    async list({ day, limit } = {}) {
      if (day !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day + "T00:00:00Z").toJSON()?.slice(0, 10) !== day)) {
        throw new MusicError(400, "日期需要是 YYYY-MM-DD");
      }
      if (limit !== undefined && (!/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit)) || Number(limit) < 1)) {
        throw new MusicError(400, "条数需要是正整数");
      }
      const rows = await update();
      const collected = [];
      const max = limit !== undefined ? Number(limit) : day ? Infinity : 60;
      for (const row of rows) {
        const rowDay = local(row.startedAt).day;
        if (!day || rowDay === day) collected.push({ ...row, day: rowDay });
        if (collected.length === max) break;
      }
      return collected;
    },
    async summary() {
      const rows = await update();
      const today = local(Date.now()).day;
      const yesterday = new Date(Date.parse(today + "T00:00:00Z") - DAY).toISOString().slice(0, 10);
      const groups = { 今天: { songs: new Map(), seconds: 0 }, 昨晚: { songs: new Map(), seconds: 0 } };
      let shown = 0;
      for (const row of rows) {
        const { day, hour } = local(row.startedAt);
        if (day < yesterday) break;
        const group = day === today ? groups.今天 : day === yesterday && hour >= 18 ? groups.昨晚 : null;
        if (!group) continue;
        group.seconds += row.listenedSec;
        if (shown < 8 && !group.songs.has(row.id)) {
          group.songs.set(row.id, `《${row.name}》${row.artist}`);
          shown++;
        }
      }
      return Object.entries(groups).map(([when, { songs, seconds }]) =>
        `${when}：共听 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒${songs.size ? "，" + [...songs.values()].join("、") : ""}`).join("；");
    },
  };
}
