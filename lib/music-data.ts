export const MUSIC_DB = "echo-music";
export const MUSIC_DB_VERSION = 1;
export const MUSIC_STORE = "library";
export const PLAYLIST_KEY = "playlist";

export type PlaybackMode = "sequence" | "repeat" | "shuffle";
export type MusicTrack = {
  id: string;
  title: string;
  artist: string;
  favorite: boolean;
  audio: Blob;
  cover?: Blob;
};
export type MusicPlaylist = { order: string[]; mode: PlaybackMode };
export type MusicLibrary = { tracks: MusicTrack[]; mode: PlaybackMode };

export const EMPTY_MUSIC: MusicLibrary = { tracks: [], mode: "sequence" };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export const musicText = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 180) : "";

export function readMusicTrack(value: unknown): MusicTrack | undefined {
  const r = record(value);
  if (typeof r.id !== "string" || !r.id || r.id.length > 80 || !(r.audio instanceof Blob) || !r.audio.size) return;
  return {
    id: r.id,
    title: musicText(r.title) || "未命名歌曲",
    artist: musicText(r.artist),
    favorite: r.favorite === true,
    audio: r.audio,
    ...(r.cover instanceof Blob && r.cover.size && /^image\/(?:jpeg|png|webp|gif)$/i.test(r.cover.type) ? { cover: r.cover } : {}),
  };
}

export function readMusicLibrary(records: unknown[], playlist: unknown): MusicLibrary {
  const metadata = record(playlist);
  const mode = metadata.mode === "repeat" || metadata.mode === "shuffle" ? metadata.mode : "sequence";
  const tracks = new Map<string, MusicTrack>();
  for (const raw of records) {
    const track = readMusicTrack(raw);
    if (track) tracks.set(track.id, track);
  }
  const ordered: MusicTrack[] = [];
  if (Array.isArray(metadata.order)) for (const id of metadata.order) {
    const track = typeof id === "string" ? tracks.get(id) : undefined;
    if (track) { ordered.push(track); tracks.delete(track.id); }
  }
  return { tracks: [...ordered, ...tracks.values()], mode };
}

export function musicPlaylist({ tracks, mode }: MusicLibrary): MusicPlaylist {
  return { order: tracks.map(({ id }) => id), mode };
}

export function moveMusicTrack(tracks: MusicTrack[], id: string, target: string, after: boolean) {
  const from = tracks.findIndex((track) => track.id === id);
  const to = tracks.findIndex((track) => track.id === target);
  if (from < 0 || to < 0 || from === to) return tracks;
  const moved = tracks.slice();
  moved.splice(from, 1);
  moved.splice(to - Number(from < to) + Number(after), 0, tracks[from]);
  return moved;
}

export function adjacentMusicTrack(tracks: MusicTrack[], id: string | null, mode: PlaybackMode,
  direction: 1 | -1, ended = false, random = Math.random): MusicTrack | undefined {
  const index = tracks.findIndex((track) => track.id === id);
  if (index < 0) return tracks[direction === 1 ? 0 : tracks.length - 1];
  if (ended && mode === "repeat") return tracks[index];
  if (mode === "shuffle" && tracks.length > 1) {
    const next = Math.floor(random() * (tracks.length - 1));
    return tracks[next + Number(next >= index)];
  }
  if (ended && mode === "sequence") return tracks[index + 1];
  return tracks[(index + direction + tracks.length) % tracks.length];
}
