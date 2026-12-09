export class MusicError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

export const text = (value, max = 240) => typeof value === "string" ? value.trim().slice(0, max) : "";
export const number = (value) => Math.max(0, Number.isFinite(Number(value)) ? Math.floor(Number(value)) : 0);

export function musicId(value) {
  const id = typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value)) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) throw new MusicError(400, "歌曲或歌单编号无效");
  return id;
}

export function https(value) {
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol)) { url.protocol = "https:"; return url.href; }
  } catch {}
  return "";
}

export function plainLyrics(value) {
  return (typeof value === "string" ? value.slice(0, 200000) : "")
    .split(/\r?\n/)
    .map(line => line.replace(/^(?:\[(?:\d+:\d+(?:[.:]\d+)?|\d+,\d+)\])+/, "")
      .replace(/\(\d+,\d+,\d+\)/g, "").replace(/<\d+:\d+(?:[.:]\d+)?>/g, "").trim())
    .filter(line => line && !/^\[[a-z]+:.*\]$/i.test(line) && !/^\{"t":/.test(line))
    .join("\n").slice(0, 4000);
}

export function lyricAt(raw, positionMs) {
  const offset = Number(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im.exec(raw)?.[1]) || 0;
  let latest = -Infinity, current = "";
  for (const row of raw.split(/\r?\n/)) {
    const timed = /^\[(\d+),\d+\]/.exec(row);
    const stamps = timed ? [Number(timed[1])] : Array.from(row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g),
      match => Math.round((Number(match[1]) * 60 + Number(match[2])) * 1000) - offset);
    for (const ms of stamps) {
      if (ms <= positionMs && ms >= latest) {
        latest = ms;
        current = plainLyrics(row);
      }
    }
  }
  return text(current);
}

export function playbackSnapshot(body) {
  const queue = (Array.isArray(body?.queue) ? body.queue : []).slice(0, 5)
    .filter(song => Number.isSafeInteger(song?.id) && song.id > 0 && text(song.name))
    .map(song => ({ id: song.id, name: text(song.name), artists: text(song.artists) }));
  return {
    songId: musicId(body?.songId), name: text(body.name), artists: text(body.artists), album: text(body.album), cover: https(body.cover),
    positionMs: number(body.positionMs), durationMs: number(body.durationMs), playing: body.playing === true,
    lyricPositionMs: number(body.lyricPositionMs ?? body.positionMs),
    currentLyric: text(body.currentLyric), nextLyric: text(body.nextLyric), updatedAt: Math.min(Date.now(), number(body.updatedAt)), queue,
    lyrics: plainLyrics(body.lyrics), instrumental: body.instrumental === true,
  };
}
