// Drive useSound through independent renders, with no browser or network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");

function load(file, dependencies) {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  });
  const result = {};
  new Function("exports", "require", "AudioContext", outputText)(
    result,
    (id) => dependencies[id],
    class {
      resume() {}
      close() {}
    },
  );
  return result;
}

test("剧情与朗读只调音量，曲终再读最新情绪，关闭时才停止", async () => {
  let position = 0,
    end;
  const slots = [],
    effects = [],
    tracks = [],
    volumes = [],
    stops = [];
  const hooks = {
    useRef(value) {
      return (slots[position++] ||= { current: value });
    },
    useState(value) {
      const ref = hooks.useRef(value);
      return [
        ref.current,
        (v) => {
          ref.current = typeof v === "function" ? v(ref.current) : v;
        },
      ];
    },
    useEffect(fn, deps) {
      const ref = hooks.useRef(null);
      if (deps && ref.current && deps.every((d, i) => Object.is(d, ref.current.deps[i]))) return;
      effects.push(() => {
        ref.current?.cleanup?.();
        ref.current = { deps, cleanup: fn() };
      });
    },
  };
  const audio = {
    unlock() {},
    mix(channel, amount, seconds) {
      if (channel === "music") volumes.push([amount, seconds]);
    },
    start(world) {
      tracks.push([world.name, world.song?.id]);
    },
    stopMusic() {
      stops.push(true);
    },
  };
  const { useSound } = load("app/offline/Sound.tsx", {
    react: hooks,
    "../lehui/useDateAudio": {
      useDateAudio: (next) => {
        end = next;
        return { ...audio };
      },
    },
    "@/lib/music-api": { musicGet: async () => [{ id: 1 }, { id: 2 }] },
  });
  async function render(mood, speaking = false, music = true) {
    position = 0;
    audio.speech = speaking ? { playing: true, id: "line" } : undefined;
    useSound(
      { music, master: 80, bgm: 35, voice: 80, lists: { happy: "playlist" } },
      { room: "bed" },
      mood,
      assert.fail,
    );
    effects.splice(0).forEach((run) => run());
    await new Promise((resolve) => setImmediate(resolve));
  }
  await render("neutral");
  await render("neutral");
  for (const mood of ["happy", "sad", "angry", "relaxed", "happy"]) {
    await render(mood);
    await render(mood, true);
    await render(mood);
  }
  assert.deepEqual(tracks, [["静谧", undefined]]);
  assert.deepEqual(stops, []);
  assert.equal(volumes.length, 11);
  volumes.forEach(([amount, duration], i) => {
    assert.equal(duration, 0.4);
    assert.ok(Math.abs(amount - (i % 2 ? 6.44 : 28)) < 0.001);
  });
  end();
  await render("happy");
  end();
  await render("happy");
  assert.deepEqual(tracks.slice(1), [
    ["欢欣", 1],
    ["欢欣", 2],
  ]);
  const count = stops.length;
  await render("sad", false, false);
  assert.equal(stops.length, count + 1);
});
