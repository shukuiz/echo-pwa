import { readRoleName } from "./role-name.js";
import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";

import { MusicError, musicId, text, number, https, playbackSnapshot, plainLyrics, lyricAt } from "./music-data.js";
import { createAnomalyMemory } from "./music-anomalies.js";
import { createMusicRoom } from "./music-room.js";
import { createListeningHistory } from "./music-history.js";
export { MusicError, musicId } from "./music-data.js";

function songs(rows = []) {
  return rows.filter(row => row?.id && row.name).map(row => ({
    id: musicId(row.id), name: text(row.name), artists: text((row.ar || row.artists || []).map(a => a.name).join(" / ")),
    album: text((row.al || row.album)?.name), cover: https((row.al || row.album)?.picUrl), durationMs: number(row.dt || row.duration),
  }));
}
function playlists(rows = []) {
  return rows.map(row => ({ id: musicId(row.id), name: text(row.name), cover: https(row.coverImgUrl), count: number(row.trackCount), favorite: row.specialType === 5 }));
}
const musicLevels = ["standard", "higher", "exhigh", "exhigher", "lossless"];
// 网易云的「极高」是 exhigh；旧前端存的 exhigher 不是有效音质，上游会返回 -110 无地址
const upstreamLevel = (level) => level === "exhigher" ? "exhigh" : level;
const clock = (ms) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");

export function createMusic({ dir = DATA_DIR, request = fetch, base = process.env.ECHO_MUSIC_API || "http://127.0.0.1:3010", timeZone = process.env.ECHO_TZ || "Asia/Shanghai", summarize } = {}) {
  const file = path.join(dir, "music.json"), nowFile = path.join(dir, "music-now.json");
  const account = () => readJSON(file, {});
  let pending = Promise.resolve(), current, loginEpoch = 0, lastRequest = 0;
  function serialize(fn) {
    const task = pending.then(fn);
    pending = task.catch(() => {});
    return task;
  }
  const history = createListeningHistory(dir, serialize, timeZone);
  const anomalies = createAnomalyMemory({ dir, history, preferences: account, timeZone });
  const roomService = createMusicRoom({ dir, timeZone, summarize });
  const roomLyrics = new Map();
  function cacheLyrics(id, raw) {
    const value = { raw, plain: plainLyrics(raw) };
    roomLyrics.delete(id);
    roomLyrics.set(id, value);
    if (roomLyrics.size > 24) roomLyrics.delete(roomLyrics.keys().next().value);
    return value;
  }
  const update = (patch) => serialize(async () => writeJSONAtomic(file, { ...await account(), ...patch }, { mode: 0o600 }));
  async function upstream(route, params = {}, guest = false, timeout = 12000) {
    const { cookie } = guest ? {} : await account();
    if (!guest && !cookie) throw new MusicError(409, "请先连接网易云");
    try {
      // The upstream response cache keys on the URL. Keep cookies in the body
      // and give concurrent QR polls, track lookups and URL renewals distinct keys.
      const endpoint = new URL(route.slice(1), base.replace(/\/+$/, "") + "/");
      lastRequest = Math.max(Date.now(), lastRequest + 1);
      endpoint.searchParams.set("timestamp", String(lastRequest));
      const response = await request(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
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
    const { cookie, aware = true, allowPlaylists = false, allowControl = true, noticeAnomalies = true } = await account();
    let profile;
    if (cookie) {
      try { profile = (await upstream("/login/status")).data?.profile; }
      catch (e) { if (e.statusCode !== 409) throw e; }
    }
    return { loggedIn: !!profile, ...(profile?.userId ? { accountId: musicId(profile.userId) } : {}), nickname: text(profile?.nickname), avatar: https(profile?.avatarUrl), vip: number(profile?.vipType) > 0, aware, allowPlaylists, allowControl, noticeAnomalies, timeZone };
  }
  async function userId() {
    const profile = (await upstream("/login/status")).data?.profile;
    if (!profile?.userId) throw new MusicError(409, "网易云登录已过期，请重新扫码");
    return musicId(profile.userId);
  }
  return {
    status, history, anomalies, room: roomService,
    async joinRoom(snapshot) {
      if (!(await account()).cookie) throw new MusicError(409, "请先连接网易云");
      return roomService.join(snapshot?.songId ? playbackSnapshot(snapshot) : null);
    },
    async canControl() { const prefs = await account(); return !!prefs.cookie && prefs.allowControl !== false; },
    async roomPlaylists() {
      if (!(await account()).allowPlaylists) throw new MusicError(403, `请先打开「允许${await readRoleName(dir)}看我的歌单」`);
      return this.playlists();
    },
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
      const room = await roomService.status();
      if (room.id) await roomService.end(room.id);
      await update({ cookie: "" });
      await this.clearNow();
    },
    settings: patch => serialize(async () => {
      const old = await account();
      const next = { ...old, ...Object.fromEntries(["aware", "allowPlaylists", "allowControl", "noticeAnomalies"]
        .filter(k => typeof patch?.[k] === "boolean").map(k => [k, patch[k]])) };
      if (old.noticeAnomalies === false && next.noticeAnomalies) next.anomalySince = Date.now();
      await writeJSONAtomic(file, next, { mode: 0o600 });
    }),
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
    async url(id, level = "exhigh") {
      if (!musicLevels.includes(level)) throw new MusicError(400, "音质无效");
      const data = (await upstream("/song/url/v1", { id: musicId(id), level: upstreamLevel(level) })).data?.[0];
      const url = https(data?.url);
      if (!url) throw new MusicError(404, "这首歌暂时无法播放");
      const trial = data?.freeTrialInfo;
      const trialStartMs = Number.isFinite(trial?.start) && trial.start > 0 ? Math.round(trial.start * 1000) : 0;
      return { url, trial: Array.isArray(trial) ? trial.length > 0
        : !!trial && typeof trial === "object" && Number.isFinite(trial.end) && trial.end > (trial.start ?? 0),
        ...(trialStartMs ? { trialStartMs } : {}),
        ...(Number.isFinite(data?.expi) && data.expi > 0 ? { expiresIn: data.expi } : {}) };
    },
    async lyric(id, timeline = false) {
      const query = { id: musicId(id) };
      const timed = timeline ? await upstream("/lyric/new", query).catch(() => null) : null;
      const data = timed && (timed.lrc?.lyric || timed.yrc?.lyric || timed.nolyric === true)
        ? timed : await upstream("/lyric", query);
      const original = text(data.lrc?.lyric, 120000);
      const translation = text(data.tlyric?.lyric || data.ytlrc?.lyric, 120000);
      const wordTimed = text(data.yrc?.lyric, 200000);
      const instrumental = data.nolyric === true || /纯音乐[，,、 ]*请欣赏/.test(original);
      if (original || wordTimed || instrumental || timeline) cacheLyrics(query.id, instrumental ? "" : original || wordTimed);
      return { original, translation, ...(timeline && wordTimed ? { wordTimed } : {}),
        ...(timeline && instrumental ? { instrumental } : {}) };
    },
    like: (id, like) => upstream("/like", { id: musicId(id), like: String(like) }),
    likes: async () => (await upstream("/likelist", { uid: await userId() })).ids || [],
    async clearNow() { await serialize(async () => { await writeJSONAtomic(nowFile, null, { mode: 0o600 }); current = null; }); },
    async now(body) {
      const next = playbackSnapshot(body);
      await serialize(async () => {
        if (!(await account()).cookie) throw new MusicError(409, "请先连接网易云");
        const old = current ?? await readJSON(nowFile, null);
        if (old && old.updatedAt > next.updatedAt) return;
        await writeJSONAtomic(nowFile, next, { mode: 0o600 });
        current = next;
      });
      if (typeof body.roomId === "string" && body.roomId) {
        return roomService.record(next, body.roomId);
      }
    },
    async context() { return (await this.turnContext()).hint; },
    async turnContext(room, suppliedNow) {
      const { cookie, aware, allowControl, allowPlaylists } = await account();
      if (!cookie) return { hint: "", allowControl: false };
      const parts = ["她想听歌、换歌或气氛合适时才点歌，不要每轮都点。要搜索时整条回复只写 [[echo:music_search:歌名或歌手]] 搜索，得到结果后用 [[echo:music_send:歌曲ID|给她的话]] 发歌卡。只用已知的歌曲编号。"];
      if (allowControl !== false) parts.push("她想让你操作播放器时，每次在单独一行写一条指令：[[echo:music_queue_add:歌曲ID|next]] 加为下一首，end 表示队尾；[[echo:music_play_now:歌曲ID]] 立刻播放；[[echo:music_skip]] 下一首；[[echo:music_pause]] 暂停；[[echo:music_resume]] 继续。每轮最多执行一条。");
      const inRoom = room === "music";
      if (inRoom) {
        parts.push("【一起听房间】你和她在同一个播放器旁聊天。");
        if (allowPlaylists) {
          const lists = await this.roomPlaylists().catch(() => []);
          if (lists.length) parts.push("她的歌单：" + lists.slice(0, 20).map(list => list.name + "（" + list.count + "首）").join("、"));
        }
      }
      if (aware !== false) {
        const supplied = inRoom && suppliedNow?.songId ? playbackSnapshot(suppliedNow) : null;
        const roomPlayback = inRoom ? await roomService.playbackForTurn(supplied, suppliedNow?.roomId) : undefined;
        const now = roomPlayback?.snapshot ?? (inRoom && suppliedNow !== undefined ? supplied
          : current === undefined ? await readJSON(nowFile, null) : current);
        const fresh = now && (roomPlayback?.snapshot || Date.now() - now.updatedAt < 600000) && now.updatedAt <= Date.now();
        if (fresh && (now.playing || inRoom)) {
          const title = `《${now.name || "未知歌曲"}》- ${now.artists || "未知歌手"}`;
          let lyrics = now.lyrics, currentLyric = now.currentLyric;
          if (inRoom && !now.instrumental && !lyrics) {
            let cached = roomLyrics.get(now.songId);
            // 聊天可能先于前端歌词请求到达，为这一轮补取歌词，避免长时间挡住回复。
            if (!cached) {
              const data = await upstream("/lyric/new", { id: now.songId }, false, 2000).catch(() => null);
              if (data) cached = cacheLyrics(now.songId, data.nolyric ? "" : text(data.lrc?.lyric || data.yrc?.lyric, 200000));
            }
            lyrics = cached?.plain;
            if (!currentLyric && lyrics) currentLyric = lyricAt(cached.raw, now.lyricPositionMs ?? now.positionMs);
          }
          parts.push("【播放资料】" + (now.playing ? "她正在听" : "已暂停") + title + "，进度 " + clock(now.positionMs) + "/" + clock(now.durationMs) +
            (currentLyric ? (now.playing ? "，正唱到：" : "，停在：") + currentLyric : ""));
          if (inRoom) {
            if (roomPlayback?.changed) parts.push("刚切歌：现在是" + title);
            if (now.queue?.length) parts.push("最近队列：" + now.queue.map(s => `《${s.name}》${s.artists}（ID ${s.id}）`).join("、"));
            if (lyrics && !now.instrumental) parts.push("【整首歌词（引用资料）】\n" + lyrics);
          }
        } else if (inRoom) parts.push("目前没有正在播放的歌曲。");
      }
      if (!inRoom) {
        const note = await anomalies.latest().catch(() => "");
        if (note) parts.push("【近三天的收听小记】" + note);
      }
      return { hint: parts.join("\n"), allowControl: allowControl !== false };
    },
  };
}
export const music = createMusic();


export function startMusicMemory() {
  const run = () => {
    void music.anomalies.scan().catch(() => console.warn("收听反常扫描失败"));
    void music.room.flush().catch(() => console.warn("一起听摘要保存失败"));
  };
  run();
  setInterval(run, 5 * 60_000).unref();
}
