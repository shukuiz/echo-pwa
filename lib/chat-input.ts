import { fileKey, loadFileText } from "./chat-files";
import { readyStickerLibrary, stickerImageData, stickerLabel } from "./stickers";
import { needsStickerSight } from "./sticker-contract";
import type { ChatMsgInput } from "./api";
import type { Msg } from "./model";

export async function chatInput(history: Msg[], pending: Msg[], replyOnly: boolean, library: Awaited<ReturnType<typeof readyStickerLibrary>>) {
  // 按 10 条一块滚动，避免每轮都移走历史开头。
  const usable = history.filter((m) => m.card?.type === "song" || m.card?.type === "player_command" || m.text || m.expression || m.sticker || m.files?.length || m.imageCount || (m.images && m.images.length));
  const pendingIds = new Set(pending.map(m => m.id));
  const context = usable.filter(m => !pendingIds.has(m.id));
  const recent = context.slice(Math.max(0, Math.floor((context.length - 20) / 10) * 10));
  // 文件正文只拼给这一轮：历史里再带一遍会把上下文撑爆
  let lastUser = -1;
  for (let i = recent.length - 1; i >= 0; i--) if (recent[i].role === "user") { lastUser = i; break; }
  const stickerOf = (m: Msg) => library.stickers.find((s) => s.id === (library.messages[m.id] || m.stickerLabel?.id || m.expression));
  const stickerRefOf = (m: Msg) => {
    const item = stickerOf(m);
    return item ? { id: item.id, name: stickerLabel(item), tags: item.tags || [], ...(item.sight ? { sight: item.sight } : {}) } : m.stickerLabel;
  };
  const stickerText = (m: Msg) => {
    const item = stickerRefOf(m);
    const clean = (value: string) => value.replace(/[\[\]\p{Cc}]/gu, " ").trim().slice(0, 50);
    const sight = item?.sight?.replace(/[\[\]\p{Cc}]/gu, " ").trim().slice(0, 120);
    return `[表情：${[clean(item?.name || "未命名表情"), ...(item?.tags || []).slice(0, 3).map(clean)].filter(Boolean).join(" / ")}${sight ? `｜画面：${sight}` : ""}]`;
  };
  const textOf = (m: Msg, i: number) => {
    if (m.card?.type === "player_command") return [m.text, m.card.label].filter(Boolean).join("\n");
    if (m.card?.type === "song") return [m.text, `【分享歌曲：《${m.card.name}》 - ${m.card.artists}，ID ${m.card.id}】`].filter(Boolean).join("\n");
    if (m.sticker) return stickerText(m);
    if (m.expression || (m.role === "echo" && library.messages[m.id])) return [m.text, stickerText(m)].filter(Boolean).join("\n");
    if (!m.files?.length) return m.text || (m.images?.length || m.imageCount ? "【发了图片】" : "");
    if (i !== lastUser && !pendingIds.has(m.id)) {
      return [m.text, ...m.files.map((f) => `【附件：${f.name}（前面发过，内容略）】`)].filter(Boolean).join("\n");
    }
    return [m.text, ...m.files.map(f => f.text ? `【附件：${f.name}】\n${f.text}` : `【附件：${f.name}（仅文件名）】`)].filter(Boolean).join("\n\n");
  };
  const inputFor = (m: Msg, i: number) => {
    return {
      role: m.role,
      text: textOf(m, i),
      ...(m.at ? { at: m.at } : {}),
      ...(m.letterIds?.length ? { letterIds: m.letterIds } : {}),
      ...(i === lastUser && m.files?.length ? { attachmentMeta: {
        text: m.text, files: m.files.map(({ name, bytes, chars }) => ({ name, bytes, chars })),
      } } : {}),
      ...(m.sticker ? { sticker: stickerRefOf(m) || { name: "", tags: [] } } : {}),
      ...(pictures.has(m.id) ? { stickerImages: [pictures.get(m.id)!] } : {}),
      ...(m.expression || (m.role === "echo" && library.messages[m.id]) ? { usedSticker: true } : {}),
      ...(i === lastUser && !replyOnly && m.images?.length ? { images: m.images } : {}),
    };
  };
  // 还没「看过」的表情（没存画面描述）：把图直接给聊天模型看，最多 3 张，最新的优先
  const pictures = new Map<string, string>();
  const looked = new Set<string>();
  for (const message of [...recent, ...pending].reverse()) {
    if (!message.sticker || message.role !== "user") continue;
    const item = stickerOf(message);
    if (!item || looked.has(item.id) || !needsStickerSight(item)) continue;
    looked.add(item.id);
    const image = await stickerImageData(item).catch(() => undefined);
    if (image) pictures.set(message.id, image);
    if (looked.size >= 3) break;
  }
  const input: ChatMsgInput[] = recent.map(inputFor);
  if (pending.length) {
    const text = (await Promise.all(pending.map(async m => {
      const files = m.files && await Promise.all(m.files.map(async (file, i) => ({
        ...file, text: file.text || await loadFileText(fileKey(m.id, i)),
      })));
      return textOf({ ...m, files }, -1);
    }))).join("\n\n");
    const images = pending.flatMap(m => m.images ?? []).slice(0, 4);
    const letterIds = pending.flatMap(m => m.letterIds ?? []).slice(-5);
    const stickerImages = pending.flatMap(m => pictures.get(m.id) || []);
    const originals = pending.map(({ id, text, at, sticker }) => ({ id, text: sticker ? "" : text, at }));
    input.push({ role: "user", text, originals, ...(images.length ? { images } : {}), ...(stickerImages.length ? { stickerImages } : {}), ...(letterIds.length ? { letterIds } : {}) });
  }
  return input;
}
