import path from "node:path";
import { readFile } from "node:fs/promises";
import { writeJSONAtomic } from "./storage.js";
import { MusicError, musicId, text, https } from "./music-data.js";

const DAY = 86_400_000;

export function createListeningHistory(dir, serialize, timeZone) {
  const file = path.join(dir, "music-history.json");
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  function local(at) {
    const parts = Object.fromEntries(formatter.formatToParts(at).map(p => [p.type, p.value]));
    return { day: [parts.year, parts.month, parts.day].join("-") };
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
        else if (entry.listenedSec > existing.listenedSec || (entry.repeated && !existing.repeated)) {
          if (entry.listenedSec >= existing.listenedSec) Object.assign(existing, entry, { repeated: existing.repeated === true || entry.repeated });
          else if (entry.repeated) existing.repeated = true;
          changed = true;
        }
      }
      if (changed) {
        rows.sort((a, b) => b.startedAt - a.startedAt);
        await writeJSONAtomic(file, rows, { mode: 0o600 });
      }
      return rows;
    });
  }

  return {
    rows: () => update(),
    async record(body) {
      const id = musicId(body?.id), name = text(body.name);
      if (!name || !Number.isSafeInteger(body.startedAt) || body.startedAt <= 0 || body.startedAt > Date.now() + 60000 ||
          !Number.isFinite(body.listenedSec) || body.listenedSec < 0 || !Number.isSafeInteger(Math.floor(body.listenedSec))) {
        throw new MusicError(400, "收听记录的歌名、时间或时长无效");
      }
      const roomId = typeof body.roomId === "string" && /^[a-f\d-]{36}$/i.test(body.roomId) ? body.roomId : "";
      const segments = (Array.isArray(body.segments) ? body.segments : []).slice(-2048)
        .filter(s => Number.isSafeInteger(s?.at) && s.at >= body.startedAt && s.at <= Date.now() + 60000 &&
          Number.isFinite(s.seconds) && s.seconds > 0 && s.seconds <= body.listenedSec + 1)
        .map(s => ({ at: s.at, seconds: s.seconds }));
      await update({ id, name, artist: text(body.artist), cover: https(body.cover), startedAt: body.startedAt, listenedSec: Math.floor(body.listenedSec),
        ...(roomId ? { roomId } : {}), ...(typeof body.repeated === "boolean" ? { repeated: body.repeated } : {}), ...(segments.length ? { segments } : {}) });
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
  };
}
