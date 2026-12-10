import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCowatchMemory } from "../src/cowatch-memory.js";
import { identifyVideo, recentCowatchLine, saveRecentCowatch } from "../src/cowatch-sessions.js";
import { readJSON } from "../src/storage.js";
import { editCowatchScene, writeCowatchScene } from "../src/serein-client.js";

function session(i, episodes = [i]) {
  const startedAt = Date.UTC(2026, 11, 10, 4) + i * 60_000;
  const videos = episodes.map((episode, index) => ({
    ...identifyVideo({ 标题: `《山海》第二部 第${episode}集`, 博主: "晚间剧场" }),
    id: randomUUID(), startedAt: startedAt + index * 10_000, endedAt: startedAt + (index + 1) * 10_000,
  }));
  return { id: randomUUID(), startedAt, videos, observations: videos.map(video => ({
    kind: "audio", text: "剧中听写" + video.episode, ts: video.startedAt, videoId: video.id,
  })).concat({ kind: "vision", text: "画面描述", ts: startedAt, videoId: videos[0].id }),
  messages: [{ role: "user", zh: "秦河应该没骗段云", videoId: videos[0].id }] };
}

test("每场同一部剧只写一张剧情卡，更新原看法并在五张后压缩，同名异人物另开剧集本", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-plot-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const model = [], writes = [], edits = [], recorded = [];
  let cast = ["秦河", "段云"], enabled = true;
  const memory = createCowatchMemory({ dir, env: {}, enabled: () => enabled,
    complete: async prompt => {
      model.push(prompt);
      if (prompt.startsWith("把以下")) return "旧剧情压缩".repeat(90);
      return JSON.stringify({ plot: cast[0] + "找到了信。", characters: cast.map(name => ({ name, relation: "线索相关人物" })),
        her_guess: "秦河没有撒谎", ai_take: "也信秦河，线索对得上。" });
    },
    writeScene: async scene => { writes.push(scene); return "scene_" + writes.length; },
    editScene: async (id, scene) => { edits.push({ id, scene }); return id; },
  });
  const record = async (id, key, row) => { recorded.push({ id, key, ...row }); };
  const first = session(1, [40, 58]);
  await memory.finish(first, record);
  assert.equal(writes.length, 2);
  assert.equal(model.length, 1);
  assert.equal(writes[0].title, "剧情·《山海》第二部 第40–58集");
  assert.equal(writes[0].content.split("\n")[0], "【一起看的剧，不是真实发生的事】");
  assert.deepEqual(writes[0].cues, ["山海", "秦河", "段云"]);
  assert.match(writes[1].content, /^（一起看《山海》时我的看法）/);
  for (const fragment of ["剧中听写40", "剧中听写58", "画面描述", "秦河应该没骗段云"]) assert.ok(model[0].includes(fragment));
  assert.equal(recorded.length, 2);
  for (let i = 2; i <= 5; i++) await memory.finish(session(i, [i + 57]), record);
  assert.equal(edits.length, 4);
  assert.ok(edits.every(edit => edit.id === "scene_2"));
  const root = join(dir, "cowatch", "shows");
  const [filename] = await readdir(root);
  const book = await readJSON(join(root, filename), null);
  assert.equal(book.recent.length, 3);
  assert.equal(book.older.length, 0);
  assert.equal(Array.from(book.recap).length, 400);
  assert.equal(book.lastEpisode, 62);
  assert.equal(book.plotSceneIds.length, 5);
  assert.equal(book.takeSceneId, "scene_2");
  assert.equal(model.filter(prompt => prompt.startsWith("把以下")).length, 1);
  assert.ok(model[1].includes("秦河找到了信"));
  const context = await memory.context(first.videos[0]);
  for (const fragment of ["不是真实发生的事", "秦河", "旧剧情压缩", "62", "线索对得上", "没有撒谎"]) assert.ok(context.includes(fragment));
  cast = ["阿微", "梁星"];
  await memory.finish(session(6), record);
  assert.equal((await readdir(root)).length, 2);
  assert.match(await memory.context(first.videos[0], "阿微看见梁星"), /阿微/);
  enabled = false;
  const counts = [model.length, writes.length, edits.length];
  await memory.finish(session(7), record);
  assert.match(await memory.context(first.videos[0], "阿微看见梁星"), /阿微/);
  assert.deepEqual([model.length, writes.length, edits.length], counts);
});

test("Serein 失败在下一场只重试一次，已写的剧情卡保留", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-plot-retry-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const attempts = [];
  const memory = createCowatchMemory({ dir, env: {}, enabled: () => true,
    complete: async () => '{"plot":"秦河找到了信。","characters":[],"ai_take":"信是真的。"}',
    writeScene: async scene => {
      attempts.push(scene.title);
      if (scene.title.startsWith("我对")) throw new Error("暂时断线");
      return "scene_" + attempts.length;
    },
  });
  const recorded = [];
  const record = async (id, _key, card) => recorded.push({ id, card });
  const first = session(1);
  await memory.finish(first, record);
  await memory.finish({ ...session(2), videos: [] }, record);
  await memory.finish({ ...session(3), videos: [] }, record);
  assert.deepEqual(attempts, ["剧情·《山海》第二部 第1集", "我对《山海》的看法", "我对《山海》的看法"]);
  assert.ok(recorded.every(row => row.id === first.id && row.card.plotId === "scene_1"));
  const root = join(dir, "cowatch", "shows");
  const [filename] = await readdir(root);
  const book = await readJSON(join(root, filename), null);
  assert.deepEqual(book.pending, []);
});

test("Serein 上看法被删除后清空旧编号并重建，长场次素材截断且 cues 兜底", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-rebuild-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const prompts = [], writes = [], edits = [];
  const memory = createCowatchMemory({
    dir, env: {}, enabled: () => true,
    complete: async prompt => {
      prompts.push(prompt);
      return JSON.stringify({ plot: "主角找到了真相。", characters: [], her_guess: "早就怀疑他", ai_take: "这回看明白了。" });
    },
    writeScene: async scene => { writes.push(scene); return "scene_" + writes.length; },
    editScene: async (id, scene) => {
      edits.push({ id, scene });
      throw Object.assign(new Error("Serein 里已删除这条看法"), { code: "not_found", status: 404 });
    },
  });
  const record = async () => {};
  const first = session(1, [12, 8]);
  await memory.finish(first, record);
  assert.equal(writes.length, 2);
  assert.match(prompts[0], /不为了唱反调而反对/);
  assert.match(prompts[0], /剧名：山海 第8–12集/);

  // 第二场模拟旧看法在 Serein 被删：editScene 报 not_found 后改走 writeScene 重建并更新 takeSceneId。
  const longSession = session(2, [13]);
  const videoId = longSession.videos[0].id;
  longSession.observations = Array.from({ length: 800 }, (_, i) => ({
    kind: i % 2 ? "audio" : "vision",
    text: `第${i}段很长的剧情画面与台词描述`.repeat(4),
    ts: longSession.startedAt + i * 1000,
    videoId,
  }));
  longSession.messages = [{ role: "user", zh: "她记住的关键一句", videoId }];
  await memory.finish(longSession, record);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].id, "scene_2");
  assert.equal(writes.length, 4);
  assert.equal(writes[3].title, "我对《山海》的看法");
  assert.ok(prompts[1].length <= 32_000);
  assert.ok(prompts[1].includes("第0段"));
  assert.ok(prompts[1].includes("第799段"));
  assert.ok(prompts[1].includes("她记住的关键一句"));
  const root = join(dir, "cowatch", "shows");
  const [filename] = await readdir(root);
  const book = await readJSON(join(root, filename), null);
  assert.equal(book.takeSceneId, "scene_4");

  // 剧名清洗后为空且无人物时，cues 走兜底避免空数组。
  const weird = {
    id: randomUUID(), startedAt: Date.UTC(2026, 11, 10, 6),
    videos: [{ id: randomUUID(), show: ";;；；", author: "", title: "", part: null, episode: 1, episodeEnd: 1, startedAt: 1, endedAt: 2 }],
    observations: [], messages: [],
  };
  weird.observations = [{ kind: "vision", text: "画面内容", ts: 1, videoId: weird.videos[0].id }];
  await memory.finish(weird, record);
  assert.deepEqual(writes.at(-2).cues, ["共看剧集"]);
});

test("最近共看只常驻剧名、集数与本地日期一行", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-line-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(await recentCowatchLine(dir), "");
  const watched = session(1, [40, 58]);
  await saveRecentCowatch(dir, watched);
  assert.equal(await recentCowatchLine(dir), "最近一起看过：《山海》第二部 第58集，12 月 10 日");
  const fallback = { ...watched, videos: [{ author: "小王", title: "夜市\n吃点什么" }] };
  await saveRecentCowatch(dir, fallback);
  assert.equal(await recentCowatchLine(dir), "最近一起看过：小王 · 夜市 吃点什么，12 月 10 日");
  // 空场次结束不覆盖已有最近共看记录。
  await saveRecentCowatch(dir, { ...watched, videos: [] });
  assert.equal(await recentCowatchLine(dir), "最近一起看过：小王 · 夜市 吃点什么，12 月 10 日");
  assert.equal(identifyVideo({ 标题: "《山海》第一百零三集" }).episode, 103);
  assert.equal(identifyVideo({ 标题: "《山海》 第40集–第58集" }).episodeEnd, 58);
});

test("记忆客户端沿用令牌和工具接口，主域被拒时回退，修改先读版本", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, auth: options.headers.Authorization, ...body });
    if (body.arguments.domain) return Response.json({ detail: "invalid domain" }, { status: 422 });
    if (body.name === "read_memory") return Response.json({ result: { metadata: { updated_at: "stamp" } } });
    if (body.name === "edit_scene") return Response.json({ result: { status: "updated" } });
    return Response.json({ result: "已保存。\n[scene_id:scene_123]" });
  });
  const env = { ECHO_SEREIN_CORE_URL: "http://127.0.0.1:18218", ECHO_SEREIN_TOKEN: "test-gateway" };
  const scene = { title: "剧情·《山海》", content: "【一起看的剧，不是真实发生的事】\n秦河找到了信。", cues: ["山海", "秦河"] };
  const id = await writeCowatchScene(scene, env);
  assert.equal(id, "scene_123");
  assert.equal(await editCowatchScene(id, scene, env), id);
  assert.ok(calls.every(call => call.url === "http://127.0.0.1:18218/v1/tools/call" && call.auth === "Bearer test-gateway"));
  assert.deepEqual(calls.map(call => call.name), ["write_scene", "write_scene", "read_memory", "edit_scene"]);
  assert.equal(calls[0].arguments.domain, "cowatch");
  assert.equal(calls[1].arguments.domain, undefined);
  assert.equal(calls[3].arguments.expected_updated_at, "stamp");
});

test("editCowatchScene 遇到 Serein not_found 时抛出带 code=not_found 的 404 错误", async t => {
  let mode = "read";
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.name === "read_memory") {
      return Response.json({ result: mode === "read" ? { status: "not_found" } : { metadata: { updated_at: "u1" } } });
    }
    return Response.json({ result: { status: "not_found" } });
  });
  const env = { ECHO_SEREIN_CORE_URL: "http://127.0.0.1:18218", ECHO_SEREIN_TOKEN: "test-gateway" };
  const scene = { title: "我对《山海》的看法", content: "看法", cues: ["山海"] };
  await assert.rejects(() => editCowatchScene("gone-1", scene, env), err => err.code === "not_found" && err.status === 404);
  mode = "edit";
  await assert.rejects(() => editCowatchScene("gone-2", scene, env), err => err.code === "not_found" && err.status === 404);
});
