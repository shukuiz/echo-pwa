import { music, MusicError } from "../music.js";
import { playbackSnapshot } from "../music-data.js";
import { mutateChat } from "../chat-store.js";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";

export default async function musicRoute(app, { secured, service = music }) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
  });
  app.setErrorHandler((e, _req, reply) => reply.code(e.statusCode || 500).send({ message: e instanceof MusicError ? e.message : "音乐请求失败" }));
  const root = "/api/music/";
  const get = (route, handler) => app.get(root + route, req => handler(req.query));
  const post = (route, handler) => app.post(root + route, async req => (await handler(req.body || {})) ?? { ok: true });
  const key = q => {
    if (typeof q.key !== "string" || !/^[\w-]{1,256}$/.test(q.key)) throw new MusicError(400, "二维码无效");
    return q.key;
  };
  get("login/status", () => service.status());
  post("login/qr/key", () => service.qrKey());
  post("login/qr/create", q => service.qrCreate(key(q)));
  post("login/qr/check", q => service.qrCheck(key(q)));
  post("logout", () => service.logout());
  post("settings", q => service.settings(q));
  post("history", q => service.history.record(q));
  get("history", q => service.history.list(q));
  get("room", () => service.room.status());
  post("room/join", q => service.joinRoom(q.now));
  post("room/end", q => {
    if (typeof q.id !== "string" || !/^[a-f\d-]{36}$/i.test(q.id)) throw new MusicError(400, "一起听房间编号无效");
    return service.room.end(q.id, q.now?.songId ? playbackSnapshot(q.now) : undefined);
  });
  get("room/playlists", () => service.roomPlaylists());
  get("user/playlist", () => service.playlists());
  get("playlist/track/all", q => service.tracks(q.id));
  get("recommend/songs", () => service.daily());
  get("personal_fm", () => service.fm());
  get("toplist", () => service.charts());
  get("cloudsearch", q => service.search(q.keywords));
  get("song/detail", q => service.detail(q.id));
  get("song/url/v1", q => service.url(q.id, q.level));
  // 部分网易云 CDN 不开放跨域。按歌曲编号取受控音源，仅给语音混音副本使用。
  app.get(root + "voice-mix-stream", async (req, reply) => {
    const { url } = await service.url(req.query.id, req.query.level);
    const source = new URL(url);
    if (source.protocol !== "https:" || source.port || source.username || source.password ||
        !/^m\w*\.music\.126\.net$/.test(source.hostname)) throw new MusicError(502, "音乐音源暂不可用");
    const range = req.headers.range;
    if (range && !/^bytes=\d*-\d*$/.test(range)) throw new MusicError(416, "播放范围无效");
    const response = await fetch(source, { headers: { "Accept-Encoding": "identity", ...(range ? { Range: range } : {}) }, redirect: "error",
      signal: AbortSignal.timeout(60000) });
    const type = response.headers.get("content-type")?.split(";")[0];
    if (!response.ok || !response.body || (type && !/^(audio\/[\w.+-]+|application\/octet-stream)$/i.test(type))) {
      await response.body?.cancel();
      throw new MusicError(response.status === 416 ? 416 : 502, "音乐音源暂不可用");
    }
    reply.code(response.status);
    reply.header("content-type", type || "application/octet-stream");
    reply.header("x-content-type-options", "nosniff");
    for (const header of ["content-range", "accept-ranges"]) {
      const value = response.headers.get(header);
      if (value) reply.header(header, value);
    }
    const length = response.headers.get("content-length");
    if (length && !response.headers.has("content-encoding")) reply.header("content-length", length);
    return reply.send(Readable.fromWeb(response.body));
  });
  get("lyric", q => service.lyric(q.id, q.timeline === "1"));
  post("like", async q => {
    if (typeof q.like !== "boolean") throw new MusicError(400, "喜欢状态无效");
    await service.like(q.id, q.like);
  });
  get("likelist", () => service.likes());
  post("now", q => service.now(q));
  post("share", async q => {
    const card = { type: "song", ...await service.detail(q.id) };
    const msg = { id: randomUUID(), role: "user", text: "", card, at: Date.now(), status: "done" };
    await mutateChat(chat => { chat.messages.push(msg); });
    return msg;
  });
}
