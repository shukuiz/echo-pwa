// 信纸、信封、邮票的编号：样子全在前端（纯 CSS / SVG），后端只认编号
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
