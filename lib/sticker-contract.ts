import { isUnnamedSticker } from "./sticker-metadata";

export type StickerRef = { id?: string; name: string; tags: string[]; /** 第一次看图时记下的画面描述 */ sight?: string };
export type ExpressionRate = "off" | "sometimes" | "often";
export type ExpressionContext = {
  stickers: StickerRef[];
  stickerRate: ExpressionRate;
  kaomojiRate: ExpressionRate;
  favoriteKaomoji: string[];
};
export type Recognition = StickerRef & { group: string };
export type Recognizable = StickerRef & { manualName?: boolean; manualTags?: boolean; recognized?: boolean; suggestedGroup?: string };

export const needsStickerName = (item: Recognizable) => !item.manualName && isUnnamedSticker(item.name);
/** 还没「亲眼看过」：没存画面描述的表情，下次发出时要把图给模型看，并读一遍存下来 */
export const needsStickerSight = (item: Recognizable) => !item.sight?.trim();
export const needsStickerRecognition = (item: Recognizable) => needsStickerSight(item) ||
  (!item.recognized && (needsStickerName(item) || (!item.manualTags && !item.tags.length)));

export function applyRecognition<T extends Recognizable>(item: T, result: Recognition): T {
  return {
    ...item,
    name: needsStickerName(item) && result.name ? result.name : item.name,
    tags: item.manualTags || item.tags.length ? item.tags : result.tags,
    ...(result.sight?.trim() || item.sight ? { sight: result.sight?.trim() || item.sight } : {}),
    suggestedGroup: result.group || item.suggestedGroup,
    recognized: true,
  };
}

export const stickerKey = (name: string) => name.trim().toLowerCase();
export function parseStickerMarkers(text: string, streaming = false) {
  let name = "";
  let clean = text.replace(/\[表情\s*[:：]\s*([^\]\r\n]*)\]/g, (_, value: string) => {
    if (!name) name = value.trim();
    return "";
  }).replace(/\[表情\s*[:：][^\]\r\n]*$/u, "");
  if (streaming) clean = clean.replace(/\[(?:表(?:情\s*)?)?$/u, "");
  return { text: name || clean !== text ? clean.trim() : clean, name };
}

export function isKaomoji(text: string) {
  return text.trim().length >= 2 && text.length <= 80 &&
    !/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}\u200d\ufe0e\ufe0f\u20e3]/u.test(text) &&
    /^[\x20-\x7e¡-ÿ\u0259\u026a\u0283\u0298\u02c6\u02ca-\u02cb\u02d8-\u02da\u02f6\u0300-\u0304\u0323\u0370-\u03ff\u0400-\u045f\u0e01-\u0e5b\u1d00-\u1d7f\u2010-\u203b\u203f\u2190-\u22ff\u2500-\u25ff\u2661\u3000-\u30ff\u3131-\u318e\u4e00-\u9fa5\ufe30-\ufe4f\uff01-\uff9f]+$/u.test(text) &&
    /[^\p{L}\p{N}\s]/u.test(text);
}

export function matchesSticker(item: StickerRef, input: string) {
  const query = input.trim().toLowerCase();
  return !query || [item.name, ...item.tags].some((word) => word.toLowerCase().includes(query));
}

export function suggestStickers<T extends StickerRef>(items: T[], input: string): T[] {
  const query = input.trim().toLowerCase();
  if (!query) return [];
  return items.filter((item) => [item.name, ...item.tags].some((word) => {
    const key = stickerKey(word);
    return !!key && (query.endsWith(key) || (query.length >= 2 && key.startsWith(query)));
  })).slice(0, 8);
}
