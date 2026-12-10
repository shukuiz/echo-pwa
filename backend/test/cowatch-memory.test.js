import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createCowatchMemory, normalizeCowatchCard } from "../src/cowatch-memory.js";
import { advanceCowatchFrame, identifyVideo, parseCowatchFrame, recentCowatchLine } from "../src/cowatch-sessions.js";
import { createCowatchTalk } from "../src/cowatch-talk.js";
import { deleteCowatchScene, editCowatchScene, findCowatchScene, writeCowatchScene } from "../src/serein-client.js";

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

const drama = (episode, caption) => [
  "页面：视频", "博主：晚间剧场", "剧名：《山海》", "标题：《山海》", "集数：第" + episode + "集", "字幕：" + caption,
].join("\n");

async function eventually(predicate) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(10);
  }
  assert.fail("未在时限内收到共看结果");
}

test("页面先过滤，未知读数不覆盖，连续两次认出同一新博主或标题才换视频", () => {
  let ts = 0;
  let session = { startedAt: 0, endedAt: null, videos: [], observations: [] };
  const see = text => { session = advanceCowatchFrame(session, ts += 10_000, text, true).session; };
  const video = fields => see("页面：视频\n" + fields);
  video("博主：@小王\n标题：夜市！\n字幕：今晚去逛街");
  video("博主：小李");
  video("博主：匿名用户（看不清）\n标题：看不到");
  video("博主：小李");
  video("博主：小王\n标题：夜市\n字幕：猫在水里游泳");
  video("字幕：今天天气不错");
  assert.equal(session.videos.length, 1);
  assert.equal(session.videos[0].author, "@小王");
  assert.equal(session.videos[0].title, "夜市！");
  video("博主：小王\n标题：冰粉");
  see("页面：聊天\n博主：小李\n剧名：《Lilith》\n标题：冰粉");
  see("页面：聊天\n聊天里的用户说《Lilith》第58集");
  assert.equal(session.videos.length, 1);
  // 只是切出去、祂没说话，不记小插曲。
  assert.deepEqual(session.interludes, []);
  assert.ok(session.observations.every(row => !row.text?.includes("Lilith")));
  video("博主：小王\n标题：冰粉");
  assert.equal(session.videos.length, 1);
  video("博主：未知\n标题：冰粉");
  assert.equal(session.videos.length, 2);
  assert.equal(session.videos[1].title, "冰粉");
  video("博主：小李\n标题：冰粉");
  video("博主：小李\n标题：冰粉");
  assert.equal(session.videos.length, 3);
  assert.equal(session.videos[2].author, "小李");
});

test("聊天文字和视频对白里的书名号不能认剧，标题的短剧标记配集数才算证据", () => {
  const detect = text => identifyVideo(parseCowatchFrame(text));
  assert.equal(detect("页面：聊天\n剧名：《Lilith》\n标题：短剧第12集"), null);
  assert.equal(detect("页面：视频\n博主：《Lilith》\n标题：今天第2集\n字幕：我叫《Lilith》"), null);
  assert.equal(detect("页面：视频\n标题：《Lilith》"), null);
  assert.equal(detect("页面：视频\n博主：Lilith\n剧名：《Lilith》"), null);
  assert.equal(identifyVideo(parseCowatchFrame("页面：视频\n剧名：《Lilith》"), "Lilith"), null);
  assert.equal(detect("页面：视频\n标题：《山海》第2集").show, "山海");
  assert.equal(detect("页面：视频\n标题：猫猫短剧"), null);
  assert.equal(detect("页面：视频\n标题：雨岸短剧 第40集–第58集").episodeEnd, 58);
  assert.equal(detect("页面：视频\n剧名：《山海》\n集数：第一百零三集").episode, 103);
  let session = { startedAt: 0, endedAt: null, videos: [], observations: [] };
  const see = (ts, text) => { session = advanceCowatchFrame(session, ts, text, true).session; };
  see(1, drama(40, "你看这封信"));
  see(2, "页面：设置");
  see(3, drama(40, "信放在那里"));
  assert.equal(session.videos[0].show, undefined);
  see(4, drama(41, "快去找人"));
  assert.equal(session.videos[0].show, "山海");
  assert.deepEqual([session.videos[0].episode, session.videos[0].episodeEnd], [40, 41]);
  session = { startedAt: 0, endedAt: null, videos: [], observations: [] };
  see(1, "页面：视频\n标题：短剧\n集数：第2集");
  see(2, "页面：视频\n标题：短剧\n集数：第3集");
  assert.equal(session.videos[0].show, undefined);
  see(3, "页面：视频\n标题：短剧\n集数：第3集");
  assert.equal(session.videos[0].episode, 3);
});

test("姓名只接受标题或字幕原字，没说话忽略模型编出的反应，祂的看法只留一句", () => {
  const model = JSON.stringify({
    plot: "【段云】找到信。顾沉洲骗了【未出现的人】。随后躲起来。无用的第四句。",
    characters: [{ name: "段云", relation: "顾沉洲的朋友" }, { name: "顾沉洲" }],
    reaction: 1, her_guess: "她觉得是真的", ai_take: "我不信顾沉洲。我已经改主意了。",
  });
  const card = normalizeCowatchCard(model, "段云，你看这封信", []);
  assert.equal(card.reaction, "");
  assert.equal(card.plot, "段云找到信。某个角色骗了某个角色。随后躲起来。");
  assert.deepEqual(card.characters, [{ name: "段云", relation: "某个角色的朋友" }]);
  assert.equal(card.aiTake, "我不信某个角色。");
  assert.equal(normalizeCowatchCard('{"plot":"李明找到信。男主说出了真相。"}', "", []).plot, "某个角色找到信。男主说出了真相。");
  assert.equal(normalizeCowatchCard(model, "段云", ["我怀疑写信的人"]).reaction, "我怀疑写信的人");
  assert.equal(normalizeCowatchCard('{"plot":"女主找到信。","ai_take":"男主值得怀疑。"}', "", []).aiTake, "");
});

test("普通视频和聊天页照样能点评，只留下小记、小插曲和对话", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-v21-pages-"));
  let at = 1000, calls = 0;
  const turns = [];
  const talk = await createCowatchTalk({ env: { ECHO_DATA_DIR: dir }, now: () => at,
    getHistory: async () => ({ messages: [] }), push: async () => {},
    generateReply: async turn => { turns.push(turn); return "我看见了。"; },
    completePlot: async () => { calls++; },
  });
  t.after(async () => { await talk.close(); await rm(dir, { recursive: true, force: true }); });
  await talk.heartbeat("start", at);
  const id = talk.sessionId();
  await talk.observe("vision", at, "页面：视频\n博主：小王\n标题：午餐\n题材：美食");
  await eventually(() => talk.inbox().length === 1);
  for (let i = 0; i < 3; i++) { at += 20_000; await talk.heartbeat(null, at); }
  await talk.observe("vision", at, "页面：聊天\n她打开了聊天窗口。剧名：《Lilith》");
  await eventually(() => turns.length === 2 && talk.inbox().at(-1)?.videoId === null);
  assert.ok(turns[1].context.some(line => line.includes("她打开了聊天窗口")));
  await talk.heartbeat("stop", ++at);
  await talk.close();
  const detail = await talk.detail(id);
  assert.equal(calls, 0);
  assert.equal(detail.videos.length, 1);
  assert.deepEqual(detail.memories, []);
  assert.equal(detail.ordinary, "今天一起刷了美食");
  assert.deepEqual(detail.interludes.map(item => item.text), ["她去回消息时，祂说：我看见了。"]);
  assert.equal(await talk.removeRecord(id, detail.interludes[0].key), true);
  assert.deepEqual((await talk.detail(id)).interludes, []);
  assert.equal(await recentCowatchLine(dir), "");
});

test("同一场离开剧三分钟出一张卡，回来续看在结束时改原卡，删除后重启也不再写入", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-v21-memory-"));
  let at = Date.UTC(2026, 11, 10, 4);
  const prompts = [], scenes = [], edits = [], deletes = [];
  const deps = {
    env: { ECHO_DATA_DIR: dir }, now: () => at, getHistory: async () => ({ messages: [] }), push: async () => {},
    completePlot: async prompt => {
      prompts.push(prompt);
      return '{"plot":"【段云】找到了信。他说不是自己的。","characters":[{"name":"段云"}],"reaction":1,"ai_take":"这男主我还是不信。"}';
    },
    writeScene: async scene => { scenes.push(scene); return "scene_" + scenes.length; },
    editScene: async (id, scene) => { edits.push({ id, scene }); return id; },
    deleteScene: async id => { deletes.push(id); },
  };
  let talk = await createCowatchTalk(deps);
  t.after(async () => { await talk.close(); await rm(dir, { recursive: true, force: true }); });
  await talk.setLevel("mute");
  await talk.heartbeat("start", at);
  const id = talk.sessionId();
  const see = async frame => {
    at += 10_000;
    await talk.heartbeat(null, at);
    await talk.observe("vision", at, frame);
  };
  await see(drama(40, "段云把信收起来"));
  assert.equal(prompts.length, 0);
  await see(drama(40, "段云藏了信"));
  await see("页面：聊天\n剧名：《Lilith》\n这个页面里她说了不该进剧情的话");
  await talk.observe("audio", at, "聊天里的声音不该进剧情");
  await see("页面：聊天");
  for (let i = 0; i < 9; i++) { at += 20_000; await talk.heartbeat(null, at); }
  await eventually(async () => (await talk.detail(id)).memories[0]?.plotId === "scene_1");
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /Lilith|不该进剧情/);
  assert.doesNotMatch(scenes[0].content, /她说|她的猜测/);
  assert.match(scenes[0].content, /祂的看法：这男主我还是不信。/);
  await see("页面：视频\n博主：小猫\n标题：橘猫\n题材：猫猫");
  await see("页面：视频\n博主：小猫\n标题：橘猫\n题材：猫猫");
  await see("页面：视频\n博主：食堂\n标题：糖醋排骨\n题材：美食");
  await see("页面：视频\n博主：食堂\n标题：糖醋排骨\n题材：美食");
  await see(drama(58, "段云又找到一封信"));
  await see(drama(58, "段云把另一封信交出去"));
  await talk.say("我觉得这封是假的", at);
  assert.equal(prompts.length, 1);
  await talk.heartbeat("stop", ++at);
  await eventually(async () => edits.length === 1 && (await talk.detail(id)).memories[0]?.label === "《山海》第40–58集");
  const detail = await talk.detail(id);
  assert.equal(detail.ordinary, "今天一起刷了猫猫和美食");
  assert.deepEqual(detail.interludes, []);
  assert.equal(detail.memories.length, 1);
  assert.equal(scenes.length, 1);
  assert.equal(prompts.length, 2);
  assert.equal(edits[0].id, "scene_1");
  assert.match(edits[0].scene.content, /她说：「我觉得这封是假的」/);
  assert.doesNotMatch(prompts[1], /橘猫|排骨/);
  assert.match(await recentCowatchLine(dir), /《山海》第58集/);
  for (const key of [detail.memories[0].key, "ordinary"]) {
    assert.equal(await talk.removeRecord(id, key), true);
    assert.equal(await talk.removeRecord(id, key), true);
  }
  assert.deepEqual(deletes, ["scene_1"]);
  await talk.close();
  talk = await createCowatchTalk(deps);
  const restored = await talk.detail(id);
  assert.deepEqual(restored.memories, []);
  assert.deepEqual(restored.interludes, []);
  assert.equal(restored.ordinary, "");
  assert.equal(scenes.length, 1);
});

test("Serein 用当前版本软删场景，已删除时重复操作也成功", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    return Response.json({ result: body.name === "set_scene_status" ? { status: "updated" }
      : calls.length === 1 ? { metadata: { updated_at: "version-2" } } : { status: "not_found" } });
  });
  const env = { ECHO_SEREIN_CORE_URL: "http://127.0.0.1:18218", ECHO_SEREIN_TOKEN: "test-gateway" };
  await deleteCowatchScene("scene_2", env);
  await deleteCowatchScene("scene_2", env);
  assert.deepEqual(calls.map(call => call.name), ["read_memory", "set_scene_status", "read_memory"]);
  assert.deepEqual(calls[1].arguments, { scene_id: "scene_2", expected_updated_at: "version-2", status: "deleted" });
});

test("首次写卡回包丢失时从 Serein 找回原编号，重试不重复建卡或调用模型", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-cowatch-v21-recover-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = { complete: 0, writes: 0, edits: 0, deletes: 0 };
  const env = { ECHO_SEREIN_CORE_URL: "http://127.0.0.1:18218", ECHO_SEREIN_TOKEN: "test-gateway" };
  let stored;
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /\/api\/buckets\/light\?/);
    return Response.json({ buckets: [{ id: "saved", scene_cues: stored.cues }], count: 1 });
  });
  let session = { id: "session1", startedAt: 0, endedAt: 3, videos: [], observations: [], messages: [] };
  session = advanceCowatchFrame(session, 1, drama(40, "段云找信"), true).session;
  session = advanceCowatchFrame(session, 2, drama(40, "段云拿到了信"), true).session;
  const deps = { dir, env, enabled: () => true, findScene: findCowatchScene,
    complete: async () => { calls.complete++; return '{"plot":"男主找到了信。"}'; },
    writeScene: async scene => { calls.writes++; stored = scene; throw new Error("回包丢失"); },
    editScene: async (id, scene) => { assert.equal(id, "saved"); assert.deepEqual(scene, stored); calls.edits++; },
    deleteScene: async id => { assert.equal(id, "saved"); calls.deletes++; },
  };
  let card;
  const record = async (_id, _key, value) => { card = value; };
  await createCowatchMemory(deps).finish(session, record);
  assert.equal(card.pending, true);
  assert.equal(card.plotId, undefined);
  const restored = createCowatchMemory(deps);
  await restored.finish(session, record);
  assert.equal(card.pending, false);
  assert.equal(card.plotId, "saved");
  await restored.remove(session.id, card, record);
  assert.equal(card.deleted, true);
  await restored.finish(session, record);
  assert.deepEqual(calls, { complete: 1, writes: 1, edits: 1, deletes: 1 });
});
