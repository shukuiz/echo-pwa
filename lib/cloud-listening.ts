import type { ListenRecord, Song } from "./cloud-music";
import { musicPost } from "./music-api";

type Report = Omit<ListenRecord, "day">;
const pendingKey = "echo-cloud-history-pending-v1";
const retention = 60 * 86400000;
let session: { song: Song; startedAt: number; elapsedMs: number; reported: number; since?: number; roomId: string; segments: { at: number; seconds: number }[]; segmentAt?: number } | undefined;
let pending: Report[] = [];
let sending = false;

export function listeningStarted(song: Song, roomId = "") {
  if (!session) session = { song, startedAt: Date.now(), elapsedMs: 0, reported: 0, roomId, segments: [] };
  session.since ??= performance.now();
  session.segmentAt ??= Date.now();
}

export function listeningPaused() {
  if (!session || session.since === undefined) return;
  const elapsed = Math.max(0, performance.now() - session.since);
  session.elapsedMs += elapsed;
  if (session.segmentAt !== undefined && elapsed > 0) session.segments.push({ at: session.segmentAt, seconds: elapsed / 1000 });
  session.segmentAt = undefined;
  session.since = undefined;
}

function savePending() {
  try {
    if (pending.length) localStorage.setItem(pendingKey, JSON.stringify(pending));
    else localStorage.removeItem(pendingKey);
  } catch {}
}

// A lost response is safe to retry. The backend de-duplicates (song id, startedAt).
export async function flushListening() {
  if (sending || !pending.length) return;
  sending = true;
  try {
    while (pending.length) {
      const row = pending[0];
      if (row.startedAt >= Date.now() - retention) await musicPost("history", row, true);
      pending.shift();
      savePending();
    }
  } catch { /* Retry the next time the phone comes online or a track ends. */ }
  finally { sending = false; }
}

export function restoreListening() {
  if (!pending.length) {
    try {
      const rows = JSON.parse(localStorage.getItem(pendingKey) || "[]");
      if (Array.isArray(rows)) pending = rows.filter(row => row && Number.isSafeInteger(row.id)
        && typeof row.name === "string" && Number.isFinite(row.listenedSec) && row.listenedSec >= 15
        && Number.isFinite(row.startedAt) && row.startedAt >= Date.now() - retention);
      savePending();
    } catch {}
  }
  void flushListening();
}

function queueReport(repeated: boolean, checkpoint = false) {
  if (!session) return;
  const { song, startedAt, elapsedMs, roomId, segments, since, segmentAt, reported } = session;
  const openSeconds = since === undefined ? 0 : Math.max(0, performance.now() - since) / 1000;
  const listenedSec = Math.floor(elapsedMs / 1000 + openSeconds);
  if (listenedSec < 15 || (checkpoint ? listenedSec - reported < 60 : listenedSec === reported && !repeated)) return;
  session.reported = listenedSec;
  const periods = [...segments, ...(openSeconds > 0 && segmentAt !== undefined ? [{ at: segmentAt, seconds: openSeconds }] : [])].slice(-512);
  const row: Report = { id: song.id, name: song.name, artist: song.artists, cover: song.cover, startedAt, listenedSec,
    ...(roomId ? { roomId } : {}), repeated, segments: periods };
  const existing = pending.findIndex((item, index) => (!sending || index > 0) && item.id === row.id && item.startedAt === row.startedAt);
  if (existing < 0) pending.push(row);
  else pending[existing] = row;
  savePending();
  void flushListening();
}

export function listeningCheckpoint() { queueReport(false, true); }

export function finishListening(repeated = false) {
  listeningPaused();
  queueReport(repeated);
  session = undefined;
}
