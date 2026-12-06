// 信纸 / 信封 / 邮票：四套风格，编号与后端 backend/src/mail/stationery.js 一致
export type StationerySet = "wenyi" | "kraft" | "cool" | "lace";
export type Stationery = { set: StationerySet; paper: string; envelope: string; stamp: string };

export const stationerySets: Record<StationerySet, {
  name: string; hint: string; papers: string[]; envelope: string; stamps: string[];
}> = {
  wenyi: { name: "文艺", hint: "象牙纸 · 干花 · 火漆", papers: ["wenyi-ivory", "wenyi-petal"], envelope: "wenyi", stamps: ["wenyi-daisy", "wenyi-moon"] },
  kraft: { name: "牛皮纸", hint: "纤维 · 麻绳 · 邮戳", papers: ["kraft-lined", "kraft-twine"], envelope: "kraft", stamps: ["kraft-horn", "kraft-lighthouse"] },
  cool: { name: "冷色", hint: "雾蓝 · 航空斜纹 · 薄荷", papers: ["cool-airmail", "cool-mint"], envelope: "cool", stamps: ["cool-plane", "cool-whale"] },
  lace: { name: "蕾丝", hint: "奶油粉 · 蕾丝 · 珍珠", papers: ["lace-cream", "lace-pearl"], envelope: "lace", stamps: ["lace-bow", "lace-rose"] },
};
export const setIds = Object.keys(stationerySets) as StationerySet[];

export const paperNames: Record<string, string> = {
  "wenyi-ivory": "象牙横线", "wenyi-petal": "干花素笺",
  "kraft-lined": "牛皮横格", "kraft-twine": "麻绳便笺",
  "cool-airmail": "航空信笺", "cool-mint": "薄荷冷笺",
  "lace-cream": "奶油蕾丝", "lace-pearl": "珍珠花边",
};
export const envelopeNames: Record<string, string> = { wenyi: "火漆素封", kraft: "麻绳牛皮封", cool: "航空信封", lace: "蕾丝粉封" };
export const stampNames: Record<string, string> = {
  "wenyi-daisy": "小雏菊", "wenyi-moon": "山间月", "kraft-horn": "邮号", "kraft-lighthouse": "灯塔",
  "cool-plane": "纸飞机", "cool-whale": "蓝鲸", "lace-bow": "蝴蝶结", "lace-rose": "玫瑰",
};
export const allPapers = setIds.flatMap(id => stationerySets[id].papers);
export const allEnvelopes = setIds.map(id => stationerySets[id].envelope);
export const allStamps = setIds.flatMap(id => stationerySets[id].stamps);
export const setOf = (id: string) => (id.split("-")[0] in stationerySets ? id.split("-")[0] : "wenyi") as StationerySet;

export function kitOf(set: StationerySet): Stationery {
  const kit = stationerySets[set];
  return { set, paper: kit.papers[0], envelope: kit.envelope, stamp: kit.stamps[0] };
}

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 老信没存信纸：按信件 id 稳定哈希，同一封信每次打开都是同一种 */
export function stationeryOf(letter: { id: string; stationery?: Partial<Stationery> | null }): Stationery {
  const saved = letter.stationery;
  if (saved?.paper && allPapers.includes(saved.paper)) {
    const set = (saved.set && saved.set in stationerySets ? saved.set : setOf(saved.paper)) as StationerySet;
    return {
      set, paper: saved.paper,
      envelope: saved.envelope && allEnvelopes.includes(saved.envelope) ? saved.envelope : stationerySets[set].envelope,
      stamp: saved.stamp && allStamps.includes(saved.stamp) ? saved.stamp : stationerySets[set].stamps[0],
    };
  }
  const h = hash(letter.id);
  const set = setIds[h % setIds.length];
  const kit = stationerySets[set];
  return { set, paper: kit.papers[(h >>> 3) % kit.papers.length], envelope: kit.envelope, stamp: kit.stamps[(h >>> 5) % kit.stamps.length] };
}
