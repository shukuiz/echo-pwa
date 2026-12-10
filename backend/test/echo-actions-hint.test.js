import assert from "node:assert/strict";
import { test } from "node:test";
import { ECHO_ACTIONS_HINT } from "../src/echo-actions-hint.js";

test("外语逐句附上自己的同一行译文", () => {
  assert.match(ECHO_ACTIONS_HINT, /每一句需要翻译的外语后面都紧跟这一句自己的 \[\[tr:中文意思\]\]（同一行），不要几句共用一个译文/);
});
