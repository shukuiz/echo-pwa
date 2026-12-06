import { readModelJSON } from "./lehui-spots.js";

const marker = "<spot-options>";
const endMarker = "</spot-options>";
const control = /<spot-options\b|(?:^|\n)[\t ]*(?:```|\{)/i;

const trainSpots = [
  { name: "车窗", beat: "雨水顺着玻璃往下淌。", options: ["拉他来画同一个圈", "在玻璃上画出下一站", "用水气给他画个胡子"] },
  { name: "窗外灯光", beat: "车外灯火一盏盏往后退。", options: ["靠着他找最亮的窗", "挑一盏灯当下次见面的记号", "给闪过的灯起个怪名字"] },
  { name: "座位", beat: "他在靠窗座位旁给她留了位置。", options: ["挨着他坐下并肩取暖", "把外套叠好给他当靠垫", "把隔壁座位封作检票口"] },
  { name: "耳机", beat: "一副有线耳机放在窗边。", options: ["把左耳耳机轻轻塞给他", "把副歌倒回开头重听", "趁间奏给他打一个怪拍子"] },
];

export const sceneSpots = world => world.id === "last-train" && !world.imageId ? trainSpots : world.spots || [];

export function validSpotOptions(value, spots) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== spots.length) return;
  const entries = [];
  for (const { name } of spots) {
    if (!Object.hasOwn(value, name)) return;
    const items = value[name];
    if (!Array.isArray(items) || items.length !== 3 || !items.every(item => typeof item === "string")) return;
    const options = items.map(item => item.trim().replace(/[。！!？?]+$/, ""));
    if (new Set(options).size !== 3 || options.some(item =>
      item.length < 6 || item.length > 18 || /[\r\n「」“”\p{Extended_Pictographic}]/u.test(item) ||
      /一起看一会[儿兒]?|安静听一会[儿兒]?|一起听一会[儿兒]?/.test(item))) return;
    entries.push([name, options]);
  }
  return Object.fromEntries(entries);
}

export function optionState(world) {
  const { spots, spotOptionsStoryCount } = world;
  const spotOptions = validSpotOptions(world.spotOptions, sceneSpots(world));
  return {
    ...(spots ? { spots } : {}),
    ...(spotOptions && Number.isSafeInteger(spotOptionsStoryCount) && spotOptionsStoryCount >= 0
      ? { spotOptions, spotOptionsStoryCount } : {}),
  };
}

export function optionInstruction(spots, initial) {
  const keys = JSON.stringify(Object.fromEntries(spots.map(({ name }) => [name, ["靠近他的动作", "推进剧情的动作", "带来意外的动作"]])));
  return `为当前剧情的所有剧情点各给恰好三个行动选项，顺序固定：先靠近他（亲密或关心），再推进一件具体的事，最后制造一点意外或开个小玩笑。
结合歌曲、引言、场景、这个点和最近几轮发生的事；每项 6～18 字，是她能立刻做的具体动作。三个动作不重复，不替她说长台词，不用 emoji，禁止「一起看一会儿」「安静听一会儿」等空话。
剧情点及各自能发生的事：${JSON.stringify(spots.map(({ name, beat }) => ({ name, beat })))}
JSON 使用这些键和数组结构：${keys}。
${initial ? "只输出 JSON 对象，不加说明或 Markdown。" :
    `根据你这一轮刚写完的剧情更新选项。写完旁白和「」台词后另起一行，用 ${marker} 和 ${endMarker} 包住 JSON 对象，控制块之后不再输出正文。`}`;
}

export function fallbackOptions(spots) {
  return Object.fromEntries(spots.map(({ name, options }) => [name, options || [
    `贴着他指给他看${name}`, `请他一起去${name}旁查看`, `给${name}起个怪名字`,
  ]]));
}

export function visibleDateReply(text) {
  const start = text.search(control);
  if (start >= 0) return text.slice(0, start);
  const lastTag = text.lastIndexOf("<");
  if (lastTag >= 0 && marker.startsWith(text.slice(lastTag).toLowerCase())) return text.slice(0, lastTag);
  return text.replace(/(?:^|\n)[\t ]*`{1,2}$/, "");
}

export function dateReplyOptions(text, spots) {
  const match = text.match(/<spot-options>([\s\S]*?)<\/spot-options>/i);
  return match && validSpotOptions(readModelJSON(match[1]), spots);
}
