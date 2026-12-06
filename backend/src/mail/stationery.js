// 信纸、信封、邮票的编号：App 里的样子在前端（纯 CSS / SVG），邮件里的样子见 email-html.js
export const stationerySets = {
  wenyi: { papers: ["wenyi-ivory", "wenyi-petal"], envelope: "wenyi", stamps: ["wenyi-daisy", "wenyi-moon"] },
  kraft: { papers: ["kraft-lined", "kraft-twine"], envelope: "kraft", stamps: ["kraft-horn", "kraft-lighthouse"] },
  cool: { papers: ["cool-airmail", "cool-mint"], envelope: "cool", stamps: ["cool-plane", "cool-whale"] },
  lace: { papers: ["lace-cream", "lace-pearl"], envelope: "lace", stamps: ["lace-bow", "lace-rose"] },
};
const sets = Object.keys(stationerySets);
const all = key => new Set(Object.values(stationerySets).flatMap(set => [set[key]].flat()));
const papers = all("papers"), envelopes = all("envelope"), stamps = all("stamps");
const pick = (list, random) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

/** 周屿的信：随机一套，套里随机一种信纸和邮票；存进信里，之后每次打开都一样 */
export function randomStationery(random = Math.random) {
  const set = pick(sets, random);
  const kit = stationerySets[set];
  return { set, paper: pick(kit.papers, random), envelope: kit.envelope, stamp: pick(kit.stamps, random) };
}

/** 她选的：先选一套，信纸 / 信封 / 邮票可以混搭；认不出的编号回落到这一套的默认 */
export function cleanStationery(input) {
  const value = input && typeof input === "object" ? input : {};
  const set = sets.includes(value.set) ? value.set : "wenyi";
  const kit = stationerySets[set];
  return {
    set,
    paper: papers.has(value.paper) ? value.paper : kit.papers[0],
    envelope: envelopes.has(value.envelope) ? value.envelope : kit.envelope,
    stamp: stamps.has(value.stamp) ? value.stamp : kit.stamps[0],
  };
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
const setOf = id => (sets.includes(String(id).split("-")[0]) ? String(id).split("-")[0] : "wenyi");

/** 和前端 lib/stationery.ts 的 stationeryOf 一致：存了就用存的，老信按 id 稳定哈希 */
export function stationeryOf(letter) {
  const saved = letter?.stationery;
  if (saved?.paper && papers.has(saved.paper)) {
    const set = sets.includes(saved.set) ? saved.set : setOf(saved.paper);
    return {
      set, paper: saved.paper,
      envelope: envelopes.has(saved.envelope) ? saved.envelope : stationerySets[set].envelope,
      stamp: stamps.has(saved.stamp) ? saved.stamp : stationerySets[set].stamps[0],
    };
  }
  const h = hash(String(letter?.id ?? ""));
  const set = sets[h % sets.length];
  const kit = stationerySets[set];
  return { set, paper: kit.papers[(h >>> 3) % kit.papers.length], envelope: kit.envelope, stamp: kit.stamps[(h >>> 5) % kit.stamps.length] };
}
