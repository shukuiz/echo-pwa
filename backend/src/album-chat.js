import path from "node:path";
import { album, albumId, AlbumError } from "./album.js";
import { albumThumbnail } from "./album-thumbnail.js";
import { readChat } from "./chat-store.js";
import { localTime } from "./local-time.js";
import { DATA_DIR, paths, writeJSONAtomic, readJSON } from "./storage.js";

const empty = () => ({ enabled: true, reminisce: false, decisions: {}, queue: {} });
const clean = (value, limit) => String(value || "").replace(/[\[\]\r\n]/g, " ").trim().slice(0, limit);
const unavailable = () => new AlbumError(404, "not_found", "找不到这条相册请求");

export function createAlbumChat({ dir = DATA_DIR, photos = album, chat = readChat, now = Date.now, thumbnail = albumThumbnail } = {}) {
  const file = path.join(paths.albumDir(dir), "chat.json");
  const read = async () => ({ ...empty(), ...await readJSON(file, {}) });
  let writes = Promise.resolve();
  function update(change) {
    const result = writes.then(async () => {
      const state = await read();
      const result = await change(state);
      if (result !== undefined) await writeJSONAtomic(file, state, { mode: 0o600 });
      return result;
    });
    writes = result.catch(() => {});
    return result;
  }
  const preferences = ({ enabled, reminisce }) => ({ enabled, reminisce });
  return {
    async settings() { return preferences(await read()); },
    configure(body) {
      return update(state => {
        if (typeof body?.enabled === "boolean") state.enabled = body.enabled;
        if (typeof body?.reminisce === "boolean") state.reminisce = body.reminisce;
        if (!state.enabled) state.queue = {};
        return preferences(state);
      });
    },
    async decision(id) {
      const { decisions } = await read();
      return albumId(id) && Object.hasOwn(decisions, id) ? decisions[id] : null;
    },
    stage({ ids, requestId, windowId, denied } = {}) {
      return update(async state => {
        if (!state.enabled) throw new AlbumError(409, "disabled", "相册互动已关闭");
        const current = await chat();
        if (!albumId(windowId) || current.windowId !== windowId) throw new AlbumError(409, "window_changed", "聊天窗口已变化，请回到聊天重试");
        if (requestId && (!albumId(requestId) || !current.messages.some(m => m.id === requestId && m.role === "echo" && m.album?.request))) throw unavailable();
        if (requestId && Object.hasOwn(state.decisions, requestId)) throw new AlbumError(409, "already_decided", "你已经回应过这条请求");
        const selected = Array.isArray(ids) ? [...new Set(ids)].filter(albumId).slice(0, 4) : [];
        if (!denied && (!selected.length || !(await Promise.all(selected.map(id => photos.find(id)))).every(item => item.who === "mine"))) throw unavailable();
        if (denied && !requestId) throw unavailable();
        const queue = state.queue[windowId] || { ids: [], denied: false };
        const merged = [...new Set([...queue.ids, ...(denied ? [] : selected)])];
        if (merged.length > 4) throw new AlbumError(409, "share_full", "下一轮最多可带 4 张相册图片");
        const previousUser = current.messages.findLast(m => m.role === "user" && !m.room)?.id;
        state.queue[windowId] = { ids: merged, denied: queue.denied || denied === true, afterUser: denied ? queue.afterUser : previousUser, at: now() };
        if (requestId) {
          state.decisions[requestId] = denied ? "denied" : "shared";
          state.decisions = Object.fromEntries(Object.entries(state.decisions).slice(-1000));
        }
        for (const [id, pending] of Object.entries(state.queue)) if (now() - pending.at > 7 * 86400_000) delete state.queue[id];
        return { status: denied ? "denied" : "shared" };
      });
    },
    async take(windowId, userId) {
      if (!albumId(windowId) || !albumId(userId)) return { images: [], note: "" };
      const turn = await update(async state => {
        const pending = state.queue[windowId];
        if (!state.enabled || !pending) return;
        const current = await chat();
        if (current.windowId !== windowId || !current.messages.some(m => m.id === userId && m.role === "user" && !m.room)) return;
        const ids = userId === pending.afterUser ? [] : pending.ids;
        if (!ids.length && !pending.denied) return;
        const remaining = pending.ids.filter(id => !ids.includes(id));
        if (remaining.length) state.queue[windowId] = { ...pending, ids: remaining, afterUser: userId, denied: false };
        else delete state.queue[windowId];
        return { ids, denied: pending.denied };
      });
      if (!turn) return { images: [], note: "" };
      const images = [];
      for (const id of turn.ids) {
        try {
          const item = await photos.find(id);
          if (item.who !== "mine") continue;
          const { buffer } = await photos.readImage(id);
          const image = await thumbnail(buffer, 1024);
          images.push("data:image/webp;base64," + image.toString("base64"));
        } catch {}
      }
      const note = [
        turn.denied && "她拒绝了你刚才的看照片请求。尊重她的选择。",
        images.length && `她主动给你看了本轮附图中的 ${images.length} 张私人相册图片。这些图片只用于本轮对话。不要把图片内容或细节写入长期记忆，也不要调用记忆工具保存它们。`,
      ].filter(Boolean).join("\n");
      return { images, note };
    },
    async context({ preview = false, allowLook = true } = {}) {
      const own = (await photos.list("echo")).filter(item => albumId(item.id));
      const state = await read();
      if (!state.enabled) return "";
      const currentTime = now();
      const day = localTime(currentTime).date;
      const eligible = own.filter(item => item.source === "chat-shot" && item.at < currentTime - 86400_000);
      let old;
      if (allowLook && state.reminisce && state.lastLook !== day && eligible.length) {
        const pick = eligible.filter(item => item.id !== state.lastPhoto).at(-1) || eligible.at(-1);
        old = preview ? pick : await update(current => {
          if (!current.enabled || !current.reminisce || current.lastLook === day) return;
          current.lastLook = day;
          current.lastPhoto = pick.id;
          return pick;
        });
      }
      const row = item => `- ${item.id} · ${localTime(item.at).date} · ${[
        clean(item.caption || item.title, 100), item.chat?.count && `${item.chat.count} 条聊天`, clean(item.chat?.summary, 120),
      ].filter(Boolean).join(" · ")}`;
      return [
        own.length && `【你最近存的相册文字清单】\n${own.slice(0, 5).map(row).join("\n")}`,
        old && `【今天翻到的一张旧截图】\n${row(old)}\n如果正好聊到，可以自然提一句。其他截图不要主动回顾。`,
      ].filter(Boolean).join("\n\n").slice(0, 1600);
    },
    async actions(raw, enabled) {
      let request, photo;
      const text = raw.replace(/^[ \t]*\[\[echo:(ask_photo|send_photo):([^\]\n]{1,300})\]\][ \t]*$/gm, (_, kind, value) => {
        if (!enabled) return "";
        if (kind === "ask_photo" && !request) {
          const [reason, ...target] = value.split("|");
          const description = clean(reason, 200);
          if (description) request = { reason: description, target: clean(target.join("|") || (/最近.*截图/.test(description) ? "最近的截图" : ""), 60) };
        } else if (kind === "send_photo" && !photo && albumId(value.trim())) photo = value.trim();
        return "";
      });
      let picture;
      if (photo) {
        const item = await photos.find(photo).catch(() => undefined);
        if (item?.who === "echo") picture = { id: item.id, caption: clean(item.caption, 200) };
      }
      return { text: text === raw ? raw : text.trimEnd(), ...(request || picture ? { display: { request, picture } } : {}) };
    },
  };
}

export const albumChat = createAlbumChat();
