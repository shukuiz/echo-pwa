import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { generations } from "../src/generations.js";
import { createChatReply } from "../src/chat-reply.js";

let sequence = 0;
function harness(options = {}) {
  const raw = new EventEmitter();
  const headers = { "access-control-allow-origin": "https://echo.example" };
  const frames = [];
  const deltas = [];
  let hijacks = 0;
  let stopCalls = 0;
  let now = 10_000;
  const gen = generations().start({ genId: `gen_test_${++sequence}`, now: () => now });
  // The harness advances time directly, so no watchdog is needed.
  clearInterval(gen.timer);
  gen.listeners.add((type, payload) => { if (type !== "step") deltas.push([type, payload]); });
  const tick = ms => { now += ms; };
  const reply = {
    raw,
    header(key, value) { headers[key] = value; },
    getHeaders() { return headers; },
    hijack() { hijacks++; },
  };
  raw.writeHead = (status, headers) => frames.push({ status, headers });
  let flushes = 0;
  raw.flushHeaders = () => flushes++;
  raw.write = (chunk) => frames.push(chunk);
  raw.end = () => frames.push("end");
  raw.destroy = (error) => frames.push(error.message);
  const writer = createChatReply(reply, gen, { onLegacyClose: () => stopCalls++, ...options });
  return { writer, raw, frames, deltas, gen, tick, hijacks: () => hijacks, flushes: () => flushes, stopCalls: () => stopCalls };
}

test("NDJSON writes headers once and keeps event payloads and order", () => {
  const { writer, frames, deltas, hijacks, flushes, gen, tick } = harness({ structured: true });
  assert.equal(frames[0].status, 200);
  assert.equal(flushes(), 1);
  writer.delta("reasoning", "想");
  tick(1490);
  writer.delta("content", "说");
  writer.usage({ in: 24 });
  writer.finish({ message: "断了", kind: "network", actions: ["retry"] });
  assert.equal(hijacks(), 1);
  const steps = frames.filter(frame => typeof frame === "string" && frame.includes('"type":"step"')).map(frame => JSON.parse(frame));
  assert.deepEqual(steps.map(step => [step.kind, step.status, step.durationMs]), [
    ["thinking", "running", undefined], ["thinking", "done", 1490],
  ]);
  assert.equal(steps[0].id, steps[1].id);
  assert.equal(gen.snapshot().steps[0].detail.text, "想");
  assert.equal(JSON.parse(frames[1]).type, "step");
  assert.equal(JSON.parse(frames[3]).status, "done");
  assert.deepEqual(frames.filter(frame => typeof frame !== "string" || !frame.includes('"type":"step"')), [
    { status: 200, headers: {
      "access-control-allow-origin": "https://echo.example", "X-Echo-Gen-Id": gen.genId, "X-Echo-Chat-Steps": "1",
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

test("legacy streams flush headers first and only write plain content", () => {
  const { writer, frames, flushes } = harness();
  assert.equal(flushes(), 1);
  writer.delta("reasoning", "private thought");
  writer.delta("content", "hello");
  writer.usage({ in: 24 });
  writer.finish({ message: "disconnect" });
  assert.equal(frames[0].headers["Content-Type"], "text/plain; charset=utf-8");
  assert.deepEqual(frames.slice(1), ["hello", "disconnect"]);
});

test("the 15 second heartbeat does not touch generation state and stops on finish or disconnect", t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const connected = harness({ structured: true });
  const detached = harness({ structured: true, detached: true });
  const legacy = harness();
  t.mock.timers.tick(14_999);
  assert.equal(connected.frames.length, 1);
  t.mock.timers.tick(1);
  assert.equal(connected.frames[1], '{"type":"ping"}\n');
  assert.equal(detached.frames[1], '{"type":"ping"}\n');
  assert.equal(legacy.frames.length, 1);
  assert.equal(connected.gen.firstAt, 0);
  assert.equal(connected.gen.lastAt, connected.gen.startedAt);
  assert.deepEqual(connected.deltas, []);
  connected.writer.finish({ message: "连接断了一下", kind: "network", actions: ["retry"] });
  detached.raw.destroyed = true;
  detached.raw.emit("close");
  t.mock.timers.tick(15_000);
  assert.deepEqual(connected.frames.slice(2), [
    '{"type":"error","text":"连接断了一下","kind":"network","actions":["retry"]}\n', "end",
  ]);
  assert.equal(detached.frames.length, 2);
  assert.equal(legacy.frames.length, 1);
  legacy.writer.finish();
});

test("detached requests keep collecting deltas and legacy closes stop only unfinished replies", () => {
  const detached = harness({ structured: true, detached: true });
  detached.raw.destroyed = true;
  detached.raw.emit("close");
  detached.writer.delta("content", "still running");
  detached.writer.finish();
  assert.equal(detached.frames.length, 1);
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
  legacy.writer.finish();
  assert.equal(legacy.raw.listenerCount("close"), 0);
});
