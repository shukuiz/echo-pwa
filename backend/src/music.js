import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

export class MusicError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

const text = (value, max = 240) => typeof value === "string" ? value.trim().slice(0, max) : "";
const number = (value) => Math.max(0, Number.isFinite(Number(value)) ? Math.floor(Number(value)) : 0);
export function musicId(value) {
  const id = typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value)) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) throw new MusicError(400, "歌曲或歌单编号无效");
  return id;
}
function https(value) {
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol)) { url.protocol = "https:"; return url.href; }
  } catch {}
  return "";
}
function songs(rows = []) {
  return rows.filter(row => row?.id && row.name).map(row => ({
    id: musicId(row.id), name: text(row.name), artists: text((row.ar || row.artists || []).map(a => a.name).join(" / ")),
    album: text((row.al || row.album)?.name), cover: https((row.al || row.album)?.picUrl), durationMs: number(row.dt || row.duration),
  }));
}
function playlists(rows = []) {
  return rows.map(row => ({ id: musicId(row.id), name: text(row.name), cover: https(row.coverImgUrl), count: number(row.trackCount), favorite: row.specialType === 5 }));
}
const musicLevels = ["standard", "higher", "exhigher", "lossless"];
const clock = (ms) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");

export function createMusic({ dir = DATA_DIR, request = fetch, base = process.env.ECHO_MUSIC_API || "http://127.0.0.1:3010" } = {}) {
  const file = path.join(dir, "music.json"), nowFile = path.join(dir, "music-now.json");
  const account = () => readJSON(file, {});
  let pending = Promise.resolve(), current, loginEpoch = 0, lastRequest = 0;
  function serialize(fn) {
    const task = pending.then(fn);
    pending = task.catch(() => {});
    return task;
  }
  const update = (patch) => serialize(async () => writeJSONAtomic(file, { ...await account(), ...patch }, { mode: 0o600 }));
  async function upstream(route, params = {}, guest = false) {
    const { cookie } = guest ? {} : await account();
    if (!guest && !cookie) throw new MusicError(409, "请先连接网易云");
    try {
      // The upstream response cache keys on the URL. Keep cookies in the body
      // and give concurrent QR polls, track lookups and URL renewals distinct keys.
      const endpoint = new URL(route.slice(1), base.replace(/\/+$/, "") + "/");
      lastRequest = Math.max(Date.now(), lastRequest + 1);
      endpoint.searchParams.set("timestamp", String(lastRequest));
      const response = await request(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...params, ...(cookie ? { cookie } : {}) }),
      });
      const result = await response.json();
      if (!response.ok || (result.code && result.code !== 200 && !(route === "/login/qr/check" && [800, 801, 802, 803].includes(result.code)))) {
        if ([301, 401].includes(result.code) || response.status === 401) throw new MusicError(409, "网易云登录已过期，请重新扫码");
        throw new Error();
      }
      return result;
    } catch (e) {
      if (e instanceof MusicError) throw e;
      throw new MusicError(502, "网易云服务暂时无法连接，请稍后重试");
    }
  }
  async function status() {
    const { cookie, aware = true, allowPlaylists = false } = await account();
    let profile;
    if (cookie) {
      try { profile = (await upstream("/login/status")).data?.profile; }
      catch (e) { if (e.statusCode !== 409) throw e; }
    }
    return { loggedIn: !!profile, nickname: text(profile?.nickname), avatar: https(profile?.avatarUrl), vip: number(profile?.vipType) > 0, aware, allowPlaylists };
  }
  async function userId() {
    const profile = (await upstream("/login/status")).data?.profile;
    if (!profile?.userId) throw new MusicError(409, "网易云登录已过期，请重新扫码");
    return musicId(profile.userId);
  }
  return {
    status,
    qrKey: async () => ({ key: (await upstream("/login/qr/key", {}, true)).data.unikey }),
    qrCreate: async key => ({ image: (await upstream("/login/qr/create", { key, qrimg: true }, true)).data.qrimg }),
    async qrCheck(key) {
      const epoch = loginEpoch;
      const result = await upstream("/login/qr/check", { key }, true);
      if (![800, 801, 802, 803].includes(result.code)) throw new MusicError(502, "扫码状态未知，请刷新二维码");
      if (epoch !== loginEpoch) return { code: 800 };
      if (result.code === 803) {
        if (!result.cookie) throw new MusicError(502, "未收到登录凭据，请重新扫码");
        await update({ cookie: result.cookie });
      }
      return { code: result.code };
    },
    async logout() {
      ++loginEpoch;
      await upstream("/logout").catch(() => {});
      await update({ cookie: "" });
      await this.clearNow();
    },
    settings: patch => update(Object.fromEntries(["aware", "allowPlaylists"].filter(k => typeof patch?.[k] === "boolean").map(k => [k, patch[k]]))),
    async playlists() {
      const uid = await userId(), rows = [];
      for (;;) {
        const page = await upstream("/user/playlist", { uid, offset: rows.length, limit: 100 });
        rows.push(...page.playlist);
        if (!page.more || !page.playlist.length) return playlists(rows);
      }
    },
    charts: async () => playlists((await upstream("/toplist")).list),
    async tracks(value) {
      const id = musicId(value), result = [];
      const limit = 1000;
      for (let offset = 0; ; offset += limit) {
        const page = await upstream("/playlist/track/all", { id, offset, limit });
        result.push(...songs(page.songs));
        if (page.songs.length < limit) return result;
      }
    },
    daily: async () => songs((await upstream("/recommend/songs")).data.dailySongs),
    fm: async () => songs((await upstream("/personal_fm")).data),
    async search(query) {
      const keywords = text(query, 140);
      if (!keywords) throw new MusicError(400, "请输入歌名或歌手");
      return songs((await upstream("/cloudsearch", { keywords, type: 1, limit: 50 })).result?.songs);
    },
    async detail(id) {
      const song = songs((await upstream("/song/detail", { ids: String(musicId(id)) })).songs)[0];
      if (!song) throw new MusicError(404, "没有找到这首歌");
      return song;
    },
    async url(id, level = "exhigher") {
      if (!musicLevels.includes(level)) throw new MusicError(400, "音质无效");
      const url = https((await upstream("/song/url/v1", { id: musicId(id), level })).data?.[0]?.url);
      if (!url) throw new MusicError(404, "这首歌暂时无法播放");
      return { url };
    },
    async lyric(id) {
      const data = await upstream("/lyric", { id: musicId(id) });
      return { original: text(data.lrc?.lyric, 120000), translation: text(data.tlyric?.lyric, 120000) };
    },
    like: (id, like) => upstream("/like", { id: musicId(id), like: String(like) }),
    likes: async () => (await upstream("/likelist", { uid: await userId() })).ids || [],
    async clearNow() { await serialize(async () => { await writeJSONAtomic(nowFile, null, { mode: 0o600 }); current = null; }); },
    async now(body) {
      const songId = musicId(body?.songId);
      const next = { songId, name: text(body.name), artists: text(body.artists), album: text(body.album), cover: https(body.cover),
        positionMs: number(body.positionMs), durationMs: number(body.durationMs), playing: body.playing === true,
        currentLyric: text(body.currentLyric), nextLyric: text(body.nextLyric), updatedAt: Math.min(Date.now(), number(body.updatedAt)) };
      await serialize(async () => {
        if (!(await account()).cookie) throw new MusicError(409, "请先连接网易云");
        const old = current ?? await readJSON(nowFile, null);
        if (old && old.updatedAt > next.updatedAt) return;
        await writeJSONAtomic(nowFile, next, { mode: 0o600 });
        current = next;
      });
    },
    async context() {
      const { cookie, aware } = await account();
      if (!cookie) return "";
      const now = current === undefined ? await readJSON(nowFile, null) : current;
      const hint = "她想听歌、换歌或气氛合适时才点歌，不要每轮都点。要搜索时整条回复只写 [[echo:music_search:歌名或歌手]] 搜索，得到结果后用 [[echo:music_send:歌曲ID|给她的话]] 发歌卡。只用已知的歌曲编号。";
      if (aware === false || !now?.playing || Date.now() - now.updatedAt >= 600000 || now.updatedAt > Date.now()) return hint;
      return hint + "\n【播放资料】她正在听《" + now.name + "》- " + now.artists + "，进度 " + clock(now.positionMs) + "/" + clock(now.durationMs) + (now.currentLyric ? "，正唱到：" + now.currentLyric : "");
    },
  };
}
export const music = createMusic();
