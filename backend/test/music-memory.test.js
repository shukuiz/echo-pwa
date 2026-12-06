import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createAnomalyMemory, detectListeningAnomalies, listeningClock } from "../src/music-anomalies.js";
import { createMusicRoom } from "../src/music-room.js";
import { describeProactiveTrigger } from "../src/proactive.js";
import { ensureDataTree, paths, writeJSONAtomic } from "../src/storage.js";
import { MUSIC_MEMORY_CATEGORY, packWorldbooks, parseBook } from "../src/worldbooks.js";
import { indexFile, windowFile } from "../src/windows-store.js";

const hour = 3600000, day = 24 * hour;
const timeZone = "Asia/Shanghai";
const { local, boundary } = listeningClock(timeZone);
const from = boundary("2026-12-02"), to = boundary("2026-12-03");
const row = (id, at, sec, extra = {}) => ({ id, name: "歌曲" + id, artist: "乐队", startedAt: at, listenedSec: sec, ...extra });
const detect = input => detectListeningAnomalies(input, { from, to, local });

test("反常规则按 ECHO_TZ 判断午夜边界，忽略暂停和一起听", () => {
  assert.equal(boundary("2026-12-03"), Date.parse("2026-12-02T21:00:00Z"));
  assert.equal(listeningClock("America/New_York").boundary("2026-03-08"), Date.parse("2026-03-08T09:00:00Z"));
  assert.match(detect([row(1, to - 6 * hour, 7200)]), /凌晨 0 点还在听《歌曲1》/);
  assert.equal(detect([row(1, to - 2 * hour, 180)]), "", "睡前听一首不算熬夜");
  assert.match(detect([row(1, to - 50 * 60000, 2400)]), /凌晨 4 点.*一共听了 40 分钟/);
  assert.equal(detect([row(1, to, 60)]), "");
  assert.equal(detect([row(1, to - 60000, 99, { roomId: "room" })]), "");
  assert.equal(detect([row(1, to - 6 * hour, 90, { segments: [{ at: to - 6 * hour, seconds: 60 }, { at: to + hour, seconds: 30 }] })]), "");
});

test("单曲循环至少五遍，新记录根据循环标记，旧记录根据连续同歌推断", () => {
  const at = from + hour;
  const tracks = Array.from({ length: 5 }, (_, i) => row(5, at + i * 200000, 200, { repeated: true }));
  assert.match(detect(tracks), /单曲循环《歌曲5》 5 遍/);
  assert.equal(detect(tracks.slice(0, 4)), "");
  assert.equal(detect(tracks.map(item => ({ ...item, repeated: false }))), "");
  assert.match(detect(tracks.map(({ repeated, ...item }) => item)), /5 遍/);
  assert.equal(detect([tracks[0], tracks[1], row(2, at + 399999, 30), ...tracks.slice(2)]), "");
});

test("大量收听低频歌手需要基线、五次播放和至少三首不同歌曲", () => {
  const baseline = Array.from({ length: 7 }, (_, i) => row(i + 1, from - (i + 1) * day, 180));
  const fresh = Array.from({ length: 5 }, (_, i) => row(i % 3 + 10, from + hour + i * 200000, 180, { artist: "新歌手", repeated: false }));
  assert.match(detect([...baseline, ...fresh]), /新歌手.*5 次/);
  assert.equal(detect([...baseline.slice(0, 6), ...fresh]), "");
  assert.equal(detect([...baseline, ...fresh.slice(0, 4)]), "");
  assert.equal(detect([...baseline, ...fresh.map(item => ({ ...item, id: 9 }))]), "");
  assert.equal(detect([...baseline, ...fresh.map(item => ({ ...item, artist: "乐队" }))]), "");
});

test("连续收听只累计实际播放，超过三小时才命中，跨日仍可识别", () => {
  const at = from + hour;
  assert.equal(detect([row(1, at, 10800)]), "");
  assert.match(detect([row(1, at, 10860)]), /一口气听了 3 小时 1 分钟/);
  assert.match(detect([row(1, at, 5400), row(2, at + 5400000 + 300000, 5460)]), /一口气/);
  assert.equal(detect([row(1, at, 5400), row(2, at + 5400000 + 300001, 5460)]), "");
  assert.match(detect([row(1, from - 2 * hour, 14400)]), /一口气/);
  assert.doesNotMatch(detect([row(1, from - 4 * hour, 18000)]), /一口气/);
});

test("每天只扫一次，关闭时不读取历史也不注入，恢复后只看近三天", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-music-anomaly-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let reads = 0, now = to + 1, enabled = true;
  const memory = createAnomalyMemory({ dir, timeZone, now: () => now,
    preferences: async () => ({ cookie: "test", noticeAnomalies: enabled }),
    history: { rows: async () => { reads++; return [row(1, to - 2 * hour, 2400)]; } } });
  await Promise.all([memory.scan(), memory.scan(), memory.scan()]);
  await memory.scan();
  assert.equal(reads, 1);
  assert.match(await memory.latest(), /凌晨 3 点/);
  const saved = JSON.parse(await readFile(path.join(dir, "music-anomalies.json"), "utf8"));
  assert.equal(saved.notes.length, 1);
  enabled = false;
  now += day;
  await memory.scan();
  assert.equal(reads, 1);
  assert.equal(await memory.latest(), "");
  enabled = true;
  now += 2 * day;
  assert.equal(await memory.latest(), "");
  await memory.scan();
  assert.equal(reads, 2);
});

test("房间结束并发请求只摘要一次，跨窗口带齐对话并按歌名歌手注入", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-music-room-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await ensureDataTree(dir);
  let input, calls = 0, at = from;
  const service = createMusicRoom({ dir, timeZone, now: () => at, summarize: async text => {
    calls++; input = text; return "一起听到雨声，约好明天再听。";
  } });
  const song = { songId: 9, name: "沙尘", artists: "浮声 / 海", playing: true };
  const { id } = await service.join(song);
  assert.equal((await service.join(song)).id, id);
  await service.record({ songId: 8, name: "未播", playing: false }, id);
  await service.record({ songId: 10, name: "旧房间", playing: true }, "different");
  at += 100;
  await writeJSONAtomic(indexFile(dir), { windows: [{ id: "wold", createdAt: from - 100, archivedAt: at }] });
  await writeJSONAtomic(windowFile("wold", dir), { messages: [{ id: "a", room: "music", role: "user", text: "前奏像雨声", at }] });
  at += 100;
  await writeJSONAtomic(paths.chat(dir), { messages: [
    { id: "b", room: "music", role: "echo", text: "明天再听", at },
    { id: "c", role: "echo", text: "普通聊天保密", at },
  ] });
  await Promise.all([service.end(id), service.end(id)]);
  await service.flush();
  assert.equal(calls, 1);
  assert.match(input, /沙尘.*浮声/);
  assert.match(input, /前奏像雨声/);
  assert.match(input, /明天再听/);
  assert.doesNotMatch(input, /普通聊天保密|未播|旧房间/);
  assert.equal((await service.status()).id, "");
  const index = JSON.parse(await readFile(paths.filesIndex(dir), "utf8"));
  assert.equal(index.length, 1);
  assert.equal(index[0].category, MUSIC_MEMORY_CATEGORY);
  const [meta] = index;
  const book = { ...meta, ...parseBook(meta, await readFile(path.join(paths.files(dir), meta.stored), "utf8")) };
  assert.deepEqual(book.entries[0].keys, ["那首歌", "沙尘", "浮声", "海"]);
  const pack = options => packWorldbooks([book], [id], "前面提过沙尘", options);
  assert.match(pack({ inMusicRoom: true }).text, /听到雨声/);
  assert.match(pack({ musicQuery: "那首歌好听", split: true }).triggered, /听到雨声/);
  assert.match(pack({ musicQuery: "再听沙尘" }).text, /听到雨声/);
  assert.equal(pack({ musicQuery: "早上好" }).text, "");
});

test("摘要中断后恢复已结束的房间，不重复调用模型", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-music-resume-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await ensureDataTree(dir);
  const file = path.join(dir, "music-room.json");
  const pending = { id: "a46abc59-11ee-4f7c-94a8-46a1cf7773d1", startedAt: from, endedAt: to,
    songs: [], messages: ["用户：晚安"], attempted: true };
  await writeFile(file, JSON.stringify({ active: null, pending: [pending] }));
  const service = createMusicRoom({ dir, timeZone, summarize: async () => assert.fail("重复调用") });
  await service.flush();
  const [meta] = JSON.parse(await readFile(paths.filesIndex(dir), "utf8"));
  assert.match(await readFile(path.join(paths.files(dir), meta.stored), "utf8"), /晚安/);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).pending, []);
});

test("主动消息记录简短缘由，只有模型采用收听小记时才标记收听反常", () => {
  const now = Date.parse("2026-12-02T18:13:00Z");
  const trigger = { summary: "她听歌听到很晚，我想问候一下。", listeningNote: "凌晨 2 点还在听", lastUserAt: now - 9 * hour, now, usedListening: true };
  assert.deepEqual(describeProactiveTrigger(trigger), {
    tags: ["收听反常", "距上次聊天 9 小时", "深夜"], summary: "她听歌听到很晚，我想问候一下。",
  });
  assert.ok(!describeProactiveTrigger({ ...trigger, usedListening: false }).tags.includes("收听反常"));
  assert.ok(!describeProactiveTrigger({ ...trigger, listeningNote: "" }).tags.includes("收听反常"));
});
