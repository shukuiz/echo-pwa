import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createChatReply } from "../src/chat-reply.js";

function harness(options = {}) {
  const raw = new EventEmitter();
  const headers = { "access-control-allow-origin": "https://echo.example" };
  const frames = [];
  const deltas = [];
  let hijacks = 0;
  let stopCalls = 0;
  const gen = { genId: "gen_test", push: (type, text) => deltas.push([type, text]) };
  const reply = {
    raw,
    header(key, value) { headers[key] = value; },
    getHeaders() { return headers; },
    hijack() { hijacks++; },
  };
  raw.writeHead = (status, headers) => frames.push({ status, headers });
  raw.write = (chunk) => frames.push(chunk);
  raw.end = () => frames.push("end");
  raw.destroy = (error) => frames.push(error.message);
  const writer = createChatReply(reply, gen, { onLegacyClose: () => stopCalls++, ...options });
  return { writer, raw, frames, deltas, gen, hijacks: () => hijacks, stopCalls: () => stopCalls };
}

test("NDJSON writes headers once and keeps event payloads and order", () => {
  const { writer, frames, deltas, hijacks } = harness({ structured: true });
  assert.equal(writer.canSendJsonError(), true);
  writer.delta("reasoning", "想");
  writer.delta("content", "说");
  writer.usage({ in: 24 });
  writer.finish({ message: "断了", kind: "network", actions: ["retry"] });
  assert.equal(writer.canSendJsonError(), false);
  assert.equal(hijacks(), 1);
  assert.deepEqual(frames, [
    { status: 200, headers: {
      "access-control-allow-origin": "https://echo.example", "X-Echo-Gen-Id": "gen_test",
      "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive", "X-Accel-Buffering": "no",
    } },
    '{"type":"reasoning","text":"想"}\n',
    '{"type":"content","text":"说"}\n',
    '{"type":"usage","text":"","usage":{"in":24}}\n',
    '{"type":"error","text":"断了","kind":"network","actions":["retry"]}\n',
    "end",
  ]);
  assert.deepEqual(deltas, [["reasoning", "想"], ["content", "说"]]);
});

test("legacy API and Codex send the same plain content with their existing flush timing", () => {
  for (const legacyEmptyWrites of [true, false]) {
    const { writer, frames } = harness({ legacyEmptyWrites });
    writer.delta("reasoning", "private thought");
    writer.delta("content", "hello");
    writer.usage({ in: 24 });
    writer.finish({ message: "disconnect" });
    assert.equal(frames[0].headers["Content-Type"], "text/plain; charset=utf-8");
    assert.deepEqual(frames.slice(1), legacyEmptyWrites ? ["", "hello", "disconnect"] : ["hello", "disconnect"]);
  }
});

test("detached requests keep collecting deltas and legacy closes stop only unfinished replies", () => {
  const detached = harness({ structured: true, detached: true });
  detached.raw.destroyed = true;
  detached.raw.emit("close");
  detached.writer.delta("content", "still running");
  detached.writer.finish();
  assert.deepEqual(detached.frames, []);
  assert.equal(detached.hijacks(), 1);
  assert.deepEqual(detached.deltas, [["content", "still running"]]);
  assert.equal(detached.stopCalls(), 0);

  const legacy = harness({});
  legacy.raw.emit("close");
  assert.equal(legacy.gen.stopRequested, true);
  assert.equal(legacy.stopCalls(), 1);
  legacy.raw.writableFinished = true;
  legacy.raw.emit("close");
  assert.equal(legacy.stopCalls(), 1);
  legacy.writer.stopWatchingClose();
  assert.equal(legacy.raw.listenerCount("close"), 0);
});
