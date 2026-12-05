import { stripThink } from "./thinking.js";

const positions = {
  左上: [22, 34], 上中: [50, 34], 右上: [78, 34],
  左中: [22, 56], 中: [50, 56], 右中: [78, 56],
  左下: [22, 79], 下中: [50, 79], 右下: [78, 79],
};
const clean = value => typeof value === "string" ? value.trim() : "";
const clamp = value => Math.max(8, Math.min(92, value));

function threeSpots(value, detail) {
  if (!Array.isArray(value) || value.length !== 3) return;
  const spots = value.map(item => {
    const name = clean(item?.name), beat = clean(item?.beat);
    const fields = detail(item);
    if (!/^\p{Script=Han}{2,6}$/u.test(name) || !beat || beat.length > 120 || !fields) return;
    return { name, beat, ...fields };
  });
  if (spots.every(Boolean) && new Set(spots.map(spot => spot.name)).size === 3) return spots;
}

export function spotPlan(value) {
  return threeSpots(value, item => Object.hasOwn(positions, item?.position) ? { position: item.position } : undefined);
}

function coordinates(item) {
  if (Number.isFinite(item?.x) && Number.isFinite(item?.y)) return { x: clamp(item.x), y: clamp(item.y) };
}

export const normalizeSpots = value => threeSpots(value, coordinates);

export function readModelJSON(answer) {
  try { return JSON.parse(stripThink(answer).trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")); }
  catch { return undefined; }
}

export function spotCoordinates(answer, plan) {
  const result = readModelJSON(answer);
  if (!plan) return normalizeSpots(result);
  return plan.map(({ name, beat, position }) => {
    const matches = Array.isArray(result) ? result.filter(item => item?.name === name) : [];
    const found = matches.length === 1 && coordinates(matches[0]);
    const [x, y] = positions[position];
    return { name, beat, ...(found || { x, y }) };
  });
}

export function sightPrompt(plan) {
  const task = plan
    ? `定位这三个物体：${JSON.stringify(plan.map(spot => spot.name))}。每项含 name、x、y，name 必须原样返回。找不到的物体省略。`
    : '从这张旧唱片的画面中挑三个分散、实际可互动的物体。避开顶部四分之一的天空和留白。每项含 name（2～6 个汉字）、beat（一句这里可以发生的事）、x、y。';
  return `${task} x 和 y 是物体中心相对于完整原图的百分比数字（左上为 0,0，右下为 100,100）。只输出 JSON 数组。`;
}
