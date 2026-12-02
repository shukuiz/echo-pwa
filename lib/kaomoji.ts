import { isKaomoji } from "./sticker-contract";

// Common kaomoji conventions and category vocabulary listed by EmojiCombos:
// https://emojicombos.com/happy-kaomoji, /love-kaomoji, /shy-kaomoji, /sad-kaomoji, /angry-kaomoji, /hug-kaomoji, /goodnight-kaomoji.
// Curated common forms supplemented with variants of the same face patterns.
const groups = [
  ["开心", "happy smile joy laugh 笑 高兴 快乐 喜欢", "(*^▽^*)|(＾▽＾)|(￣▽￣)|(≧▽≦)|(⌒▽⌒)|(๑˃▽˂๑)|( ´ ▽ ` )|ヽ(・∀・)ﾉ|(˶ᵔ ᵕ ᵔ˶)|(◕▽◕)|(=´∀｀)人(´∀｀=)|ヽ(＾▽＾)ﾉ|(^o^)/", ["^", "＾", "⌒", "≧", "´", "・", "•"], ["▽", "∀", "ᴗ", "ω"]],
  ["爱心", "love heart affection kiss 爱 亲亲 喜欢", "(´♡‿♡`)|(♡ω♡)|(♡˙︶˙♡)|(づ￣ ³￣)づ|(*＾3＾)|(♡∀♡)|-`♡´-|♡( •ᴗ• )♡|(つ♡⊂)|♡(˘⌣˘)♡|♡~(＾3＾)/", ["^", "⌒", "´", "・", "•", "＾"], ["♡", "ω", "ᴗ", "‿"]],
  ["害羞", "shy blush embarrassed 尴尬 脸红 不好意思", "(⁄ ⁄•⁄ω⁄•⁄ ⁄)|(o-_-o)|(*/ω＼*)|(〃▽〃)|(⁄ ⁄>⁄ω⁄<⁄ ⁄)|（/｡＼)|(=uωu=)♡|(｡^ᵔㅅᵔ^｡)|( >//< )|(//▽//)|(〃ω〃)", ["•", "・", "^", "´", "⌒", "＾"], ["ω", "▽", "_", "ᴗ"]],
  ["撒娇", "pleading cute pout beg 拜托 可怜 求求 哼", "(｡•́︿•̀｡)|(｡•︿•｡)|(＞﹏＜)|(๑•́ ₃ •̀๑)|(｡•́ω•̀｡)|(｡･ω･｡)|(つ︿⊂)|(˘•︿•˘)|(｡•̀︿•́｡)|(/ω＼*)", ["•", "・", "´", "·", "｀", "｡"], ["ω", "﹏", "︿", "_"]],
  ["哭哭", "sad cry crying tears upset 难过 伤心 泪 委屈", "(╥﹏╥)|(T_T)|(；ω；)|(つ﹏⊂)|(ToT)|(╥_╥)|o(╥﹏╥)o|(◞‸◟；)|( • ᴖ • ｡)|( ;´ - `;)|（＞︿＜）|｡･ﾟﾟ･(>_<)･ﾟﾟ･｡", ["T", "〒", "；", "╥", "´", "இ"], ["_", "o", "︿", "﹏"]],
  ["生气", "angry mad annoyed rage 怒 不爽 抓狂 气", "(｀Д´)|(＃｀皿´)|(╬ Ò﹏Ó)|(｀へ´)|(눈_눈)|(＃＞＜)|ヽ(#`Д´)ﾉ|•`_´•|(¬､¬)|( ｡ •`ᴖ´• ｡)|(｀△´＃)|（＃￣～￣＃）", ["｀", "＞", "Ò", "ò", "•", "눈"], ["へ", "Д", "皿", "_"]],
  ["无语", "speechless blank confused awkward shrug bored 困惑 汗 呆 沉默", "(￣_￣)|(・_・)|(－_－)|(・・;)|(¬_¬)|(。_。)|(・_・ヾ)|(゜-゜)|(・・？)|(￣ー￣)|(。。;)|¯\\_(ツ)_/¯", ["￣", "・", "－", "¬", "。", "•"], ["_", ".", "－", "…"]],
  ["猫猫", "cat kitty meow kitten 猫 喵 小猫", "(=^･ω･^=)|(=^･ｪ･^=)|(=^._.^=)|(=｀ω´=)|(^・ω・^)|(^._.^)ﾉ|(=•ㅅ•=)|(=^ω^=)ﾉ|(^-ω-^)|(=^･ｪ･^=)ﾉ", ["^", "＾", "•", "・", "⌒", "￣"], ["ω", "ｪ", ".", "ᴗ"]],
  ["抱抱", "hug comfort cuddle embrace 抱 安慰 贴贴", "(つ≧▽≦)つ|(づ｡◕‿‿◕｡)づ|(っ´ω`)ﾉ|(つ・ω・)つ|(.づ◡﹏◡)づ.|(つ≧▽≦)つ⊂(・ヮ・⊂)|(つ•́ᴗ･)つ|⊂(・▽・⊂)|ヽ(・∀・)人(・∀・)ﾉ", ["^", "⌒", "・", "•", "＾", "￣"], ["ω", "▽", "ᴗ", "‿"]],
  ["晚安", "sleep sleepy night goodnight tired 晚安 睡 困 梦", "(-_-) zzz|(￣o￣) zzZZzz|(－ω－) zzZ|(_ _).｡o○|(˘ω˘)|(∪｡∪)｡｡｡|(-, – )｡｡zZ|(︶｡︶)|(- o – ) zZ|(˘︶˘).｡o○|(˘-˘ ) zzz", ["-", "－", "￣", "^", "⌒", "˘"], ["_", "o", "ω", "ᴗ"]],
] as const;

export const KAOMOJI_GROUPS = groups.map(([name]) => name);
export const KAOMOJI = groups.map(([name, keywords, examples, eyes, mouths]) => {
  const variants = eyes.flatMap((eye) => mouths.map((mouth) => {
    const face = `${eye}${mouth}${eye}`;
    switch (name) {
      case "爱心": return `♡(${face})♡`;
      case "害羞": return `(〃${face}〃)`;
      case "撒娇": return `(｡${face}｡)`;
      case "猫猫": return `(=${face}=)`;
      case "抱抱": return `(づ${face})づ`;
      case "晚安": return `(${face}) zZ`;
      default: return `(${face})`;
    }
  }));
  return { name, keywords, faces: [...new Set([...examples.split("|"), ...variants])].filter(isKaomoji) };
});
export function searchKaomoji(query: string, group: string, favorites: string[], custom: string[]) {
  const q = query.trim().toLowerCase();
  if (!q) {
    if (group === "收藏") return favorites;
    if (group === "自定义") return custom;
    return KAOMOJI.find((item) => item.name === group)?.faces || KAOMOJI[0].faces;
  }
  return [...new Set([
    ...[...favorites, ...custom].filter((face) => face.toLowerCase().includes(q)),
    ...KAOMOJI.flatMap(({ name, keywords, faces }) => (name + " " + keywords).includes(q) ? faces : faces.filter((face) => face.toLowerCase().includes(q))),
  ])];
}

const onlineAliases: Record<string, string> = {
  震惊: "surprised", 鼓掌: "clapping", 害怕: "scared", 恭喜: "congratulations", 吃饭: "eating",
  鞠躬: "bowing", 跳舞: "dancing", 打招呼: "greeting", 问号: "confused",
};
export function onlineKaomojiQuery(query: string) {
  return Object.hasOwn(onlineAliases, query) ? onlineAliases[query] : query;
}
