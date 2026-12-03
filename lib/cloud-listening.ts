import type { ListenRecord, Song } from "./cloud-music";
import { musicPost } from "./music-api";

type Report = Omit<ListenRecord, "day">;
const pendingKey = "echo-cloud-history-pending-v1";
const retention = 60 * 86400000;
let session: { song: Song; startedAt: number; elapsedMs: number; since?: number } | undefined;
let pending: Report[] = [];
let sending = false;

export function listeningStarted(song: Song) {
  if (!session) session = { song, startedAt: Date.now(), elapsedMs: 0 };
  session.since ??= performance.now();
}

export function listeningPaused() {
  if (!session || session.since === undefined) return;
  session.elapsedMs += Math.max(0, performance.now() - session.since);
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

export function finishListening() {
  if (!session) return;
  listeningPaused();
  const { song, startedAt, elapsedMs } = session;
  session = undefined;
  const listenedSec = Math.floor(elapsedMs / 1000);
  if (listenedSec >= 15) {
    pending.push({ id: song.id, name: song.name, artist: song.artists, cover: song.cover, startedAt, listenedSec });
    savePending();
    void flushListening();
  }
}
