import { music, MusicError } from "../music.js";
import { playbackSnapshot } from "../music-data.js";
import { mutateChat } from "../chat-store.js";
import { randomUUID } from "node:crypto";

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
