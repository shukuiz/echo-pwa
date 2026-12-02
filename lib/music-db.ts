import {
  MUSIC_DB, MUSIC_DB_VERSION, MUSIC_STORE, PLAYLIST_KEY, moveMusicTrack, musicPlaylist, readMusicLibrary,
  type MusicLibrary, type MusicTrack, type PlaybackMode,
} from "./music-data";

export type MusicChange =
  | { kind: "import"; tracks: MusicTrack[] }
  | { kind: "edit"; id: string; patch: Partial<Pick<MusicTrack, "title" | "artist" | "cover">> }
  | { kind: "favorite"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "move"; id: string; target: string; after: boolean }
  | { kind: "mode"; mode: PlaybackMode };

let opening: Promise<IDBDatabase> | undefined;
function openMusic() {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(MUSIC_DB, MUSIC_DB_VERSION);
    request.onupgradeneeded = () => { request.result.createObjectStore(MUSIC_STORE); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  });
  opening.catch(() => { opening = undefined; });
  return opening;
}

const trackKey = (id: string) => `track:${id}`;

function changeLibrary(store: IDBObjectStore, library: MusicLibrary, change: MusicChange) {
  if (change.kind === "mode") return { ...library, mode: change.mode };
  if (change.kind === "import") {
    for (const track of change.tracks) store.add(track, trackKey(track.id));
    return { ...library, tracks: [...library.tracks, ...change.tracks] };
  }
  if (change.kind === "move") {
    const tracks = moveMusicTrack(library.tracks, change.id, change.target, change.after);
    return { ...library, tracks };
  }
  const track = library.tracks.find(({ id }) => id === change.id);
  if (!track) return library;
  if (change.kind === "delete") {
    store.delete(trackKey(track.id));
    return { ...library, tracks: library.tracks.filter(({ id }) => id !== track.id) };
  }
  const updated = change.kind === "favorite" ? { ...track, favorite: !track.favorite } : { ...track, ...change.patch };
  store.put(updated, trackKey(track.id));
  return { ...library, tracks: library.tracks.map((item) => item.id === track.id ? updated : item) };
}

/** 在同一个事务里读当前歌单和写变更，跨标签页也不会拿旧队列覆盖新导入。 */
export async function readMusic(change?: MusicChange): Promise<MusicLibrary> {
  const db = await openMusic();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MUSIC_STORE, change ? "readwrite" : "readonly");
    const store = transaction.objectStore(MUSIC_STORE);
    const playlist = store.get(PLAYLIST_KEY);
    const tracks = store.getAll(IDBKeyRange.bound("track:", "track:\uffff"));
    let library: MusicLibrary;
    tracks.onsuccess = () => {
      try {
        library = readMusicLibrary(tracks.result, playlist.result);
        if (change) {
          library = changeLibrary(store, library, change);
          store.put(musicPlaylist(library), PLAYLIST_KEY);
        }
      } catch (error) {
        reject(error);
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(library);
    transaction.onabort = () => reject(transaction.error ?? new Error("歌单写入中断"));
  });
}
