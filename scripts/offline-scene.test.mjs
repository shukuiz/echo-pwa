import test from "node:test";
import assert from "node:assert/strict";
import { parseSceneTail } from "../app/offline/scene.ts";
import story from "../app/offline/story.json" with { type: "json" };

test("strip a final scene, including CRLF, quotes and trailing whitespace", () => {
  assert.deepEqual(parseSceneTail("雪。\r\n\r\n  <scene cam='wide' light=day act=\"4\" room=snow /> \n"), {
    text: "雪。", scene: { room: "snow", light: "day", cam: "wide", act: 4 },
  });
});
test("leave prose, inline tags and non-final tags alone", () => {
  for (const text of ["", "保留\n", "他说 <scene room=bed/>", "<scene room=bed/>\n正文"]) {
    assert.deepEqual(parseSceneTail(text), { text, scene: null });
  }
});
test("invalid metadata is hidden without driving the stage", () => {
  for (const fields of ["", "room=bed", "room=bed room=snow light=day cam=a act=1",
    "room=other light=day cam=a act=1", "room=bed light=noon cam=a act=2", "room=bed light=day cam=a act=-1"]) {
    assert.deepEqual(parseSceneTail("正文\n<scene " + fields + "/>"), { text: "正文", scene: null });
  }
});
test("every mock reply and variant carries a valid scene", () => {
  for (const variants of story.replies) for (const raw of variants) {
    const { text, scene } = parseSceneTail(raw);
    assert.ok(scene && text && !text.includes("<scene"));
  }
});
