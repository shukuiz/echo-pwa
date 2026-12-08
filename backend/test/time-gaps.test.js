import test from "node:test";
import assert from "node:assert/strict";
import { gapLabel, markTimeGaps, messageTime } from "../src/time-gaps.js";

const H = 60 * 60 * 1000;
const base = Date.parse("2026-12-08T05:07:00+08:00");

test("隔了一小时以上，在她那条前面标出隔了多久和现在几点", () => {
  const history = [
    { role: "user", content: "分手！" },
    { role: "assistant", content: "不准分" },
    { role: "user", content: "周屿" },
    { role: "assistant", content: "在呢" },
    { role: "user", content: "开始点名" },
  ];
  const times = [base, base + 60_000, base + 16 * H - 7 * 60_000, base + 16 * H - 6 * 60_000, base + 16 * H - 6 * 60_000];
  const out = markTimeGaps(history, times);
  assert.equal(out[0].content, "分手！");
  assert.equal(out[1].content, "不准分");
  assert.equal(out[2].content, "【隔了 16 小时 · 现在是 12-08 21:00】\n周屿");
  assert.equal(out[4].content, "开始点名");
  assert.equal(history[2].content, "周屿", "原数组不动");
});

test("祂的消息不加时间；没时间的消息不打断计算", () => {
  const out = markTimeGaps(
    [{ role: "user", content: "a" }, { role: "assistant", content: "主动消息" }, { role: "user", content: "/resume x" }, { role: "user", content: "b" }],
    [base, base + 3 * H, null, base + 3 * H + 60_000],
  );
  assert.equal(out[1].content, "主动消息");
  assert.equal(out[2].content, "/resume x");
  assert.equal(out[3].content, "b");
});

test("时间格式与时长", () => {
  assert.equal(messageTime("1796735219398"), 1796735219398);
  assert.equal(messageTime(undefined), null);
  assert.equal(gapLabel(1.4 * H), "1 小时");
  assert.equal(gapLabel(50 * H), "2 天");
});
