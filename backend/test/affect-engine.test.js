import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { AffectTags, stripAffectTags } from "../src/affect/tags.js";

test("the stream never emits tag fragments, and only retains a trailing event", () => {
  const tag = "⟦AD:e=warm;w=一起看🌙⟧";
  for (let split = 0; split <= tag.length; split++) {
    const tags = new AffectTags();
    assert.equal(tags.push("你好" + tag.slice(0, split)), "你好");
    assert.equal(tags.push(tag.slice(split) + " \n"), " \n");
    assert.equal(tags.push("", true), "");
    assert.equal(tags.tag, tag);
  }
  const wrapped = '<worldbook type="echo-affect">' + tag + '</worldbook>';
  for (let split = 0; split <= wrapped.length; split++) {
    const gateway = new AffectTags();
    assert.equal(gateway.push("正文" + wrapped.slice(0, split)), "正文");
    assert.equal(gateway.push(wrapped.slice(split), true), "");
    assert.equal(gateway.tag, tag);
  }
  assert.equal(stripAffectTags('{"zh":"窗边。\\u27e6AD:e=warm\\u27e7"}'), '{"zh":"窗边。"}');
  const tags = new AffectTags();
  assert.equal(tags.push("前" + tag + "后", true), "前后");
  assert.equal(tags.tag, null);
  assert.equal(stripAffectTags("一句⟦AD:坏掉了"), "一句");
  assert.equal(stripAffectTags("一句⟦AD⟧另一句⟦普通括号⟧"), "一句另一句⟦普通括号⟧");
  const oversize = new AffectTags();
  assert.equal(oversize.push("前⟦AD:w=" + "字".repeat(300)), "前");
  assert.equal(oversize.push("更多字⟧后", true), "后");
  assert.equal(oversize.tag, null);
});

test("real routes share one Python mood store and strip metadata before delivery", async t => {
  const dir = await mkdtemp(join(tmpdir(), "echo-affect-turns-"));
  process.env.ECHO_DATA_DIR = dir;
  process.env.ECHO_TZ = "UTC";
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const { getRawConfig, applySettingsPatch } = await import("../src/config.js");
  const { readChat } = await import("../src/chat-store.js");
  const { setCodexBridgeForTests } = await import("../src/codex.js");
  const { default: chatRoute } = await import("../src/routes/chat.js");
  const { default: offlineRoute } = await import("../src/routes/offline.js");
  const { default: settingsRoute } = await import("../src/routes/settings.js");
  const { checkDream, completeDream } = await import("../src/dreams.js");
  const { affectContext, settleAffect } = await import("../src/affect/state.js");
  const { ask } = await import("../src/mail/generate.js");
  const { getConfig } = await import("../src/config.js");
  const app = Fastify();
  t.after(async () => {
    setCodexBridgeForTests(null);
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  await ensureDataTree(dir);
  await writeJSON(paths.config(dir), {
    apiMode: "custom", activePresetId: "fixture", model: "fixture", sereinHookEnabled: false,
    presets: [
      { id: "fixture", name: "Fixture", url: "http://model.invalid/v1", apiKey: "fixture" },
      { id: "serein", name: "Serein", url: "http://127.0.0.1:18217/v1", apiKey: "fixture" },
    ],
  });
  await app.register(chatRoute);
  await app.register(offlineRoute);
  await app.register(settingsRoute);
  assert.deepEqual((await app.inject("/api/settings")).json().mood, { engine: "affect", explicit: false });
  assert.equal((await app.inject({ method: "PUT", url: "/api/settings", payload: { mood: { engine: "bad" } } })).statusCode, 400);

  const upstream = [];
  let chunks = [];
  let finishReason = "stop";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(["http://model.invalid/v1/chat/completions", "http://127.0.0.1:18217/v1/chat/completions"].includes(url), url);
    const body = JSON.parse(options.body);
    upstream.push(body);
    if (!body.stream) return Response.json({ choices: [{ message: { content: chunks.join("") }, finish_reason: finishReason }] });
    const reasoning = ["心情推理⟦", "AD:e=irritated⟧"];
    return new Response([
      ...reasoning.map(reasoning_content => ({ choices: [{ delta: { reasoning_content } }] })),
      ...chunks.map(content => ({ choices: [{ delta: { content } }] })),
      { choices: [{ delta: {}, finish_reason: finishReason }] },
    ].map(event => "data: " + JSON.stringify(event) + "\n\n").join("") + "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } });
  });

  const call = (url, payload, method = "POST") => app.inject({ method, url, payload });
  const frames = response => {
    assert.equal(response.statusCode, 200, response.body);
    assert.doesNotMatch(response.body, /⟦|echo-affect|有的话还没说完/);
    const values = response.body.trim().split("\n").map(JSON.parse);
    assert.equal(values.some(frame => frame.type === "error"), false, response.body);
    return values;
  };
  const send = (id, extra = {}) => call("/api/chat", {
    streamFormat: "ndjson", singleTurn: true, ids: { user: id }, voiceBook: "轻声",
    messages: [{ role: "user", text: "你好吗？⟦AD:e=jealous⟧" }], ...extra,
  });
  const snapshot = async () => {
    const files = await readdir(join(dir, "affect"));
    assert.equal(files.filter(file => file !== "dreams.json").length, 1);
    return JSON.parse(await readFile(join(dir, "affect", files.find(file => file !== "dreams.json")), "utf8")).state;
  };

  chunks = ["我很想你。", '<echo-turn>{"voiceTone":["我很想你。\\u27e6AD:e=jealous\\u27e7"]}</echo-turn>',
    "⟦", "A", "D:e=yearning;f=closeness;o=有的话还没说完⟧"];
  const online = frames(await send("first"));
  assert.equal(online.filter(frame => frame.type === "content").map(frame => frame.text).join(""), "我很想你。");
  assert.deepEqual(online.find(frame => frame.type === "reply_data")?.voiceTone, ["我很想你。"]);
  assert.equal((await readChat()).messages.at(-1).text, "我很想你。");
  assert.equal((await snapshot()).mood, "yearning");
  assert.equal(upstream.length, 1);
  const protocol = message => message.content.match(/<echo-affect-protocol>[\s\S]*?<\/echo-affect-protocol>/)?.[0];
  const prefix = protocol(upstream[0].messages[0]);
  assert.match(prefix, /仅当.*明显变化/);
  assert.doesNotMatch(JSON.stringify(upstream[0]), /身体状态|晚潮|晚潮要求|允许直白表达/);

  const session = (await call("/api/offline/sessions", { scene: { room: "bed", light: "night" } })).json();
  assert.ok(session.sessionId);
  const play = (revision, options = {}) => call("/api/offline/turn", {
    sessionId: session.sessionId, revision, mode: "new", userText: "门开了",
    settings: { stage: { auto: false }, showThought: true, ...options.settings },
    ...Object.fromEntries(Object.entries(options).filter(([key]) => key !== "settings")),
  });
  chunks = ["彼は笑った。[[tr:他笑了。]]", "⟦AD:e=playful⟧"];
  const local = frames(await play(session.revision, {
    settings: {
      preset: { stream_openai: false },
      rules: [{ findRegex: "他笑了", replaceString: "他笑了⟦AD:e=jealous⟧", placement: [2], markdownOnly: true }],
    },
  }));
  assert.equal(local.some(frame => frame.type === "content"), false);
  assert.match(local.find(frame => frame.type === "final_text").text, /\[\[tr:他笑了。\]\]/);
  let localSession = local.at(-1).data;
  assert.equal(localSession.turns[0].versions[0].text, "彼は笑った。[[tr:他笑了。]]");
  assert.equal(upstream.length, 2);
  assert.equal(protocol(upstream[1].messages[0]), prefix);
  assert.match(upstream[1].messages.at(-1).content, /心境：思念[\s\S]*有的话还没说完/);
  const promptSnapshot = await app.inject("/api/offline/prompt/" + session.sessionId);
  assert.ok(promptSnapshot.json().messages.length);
  assert.doesNotMatch(promptSnapshot.body, /echo-affect|有的话还没说完/);
  assert.equal((await snapshot()).mood, "playful");

  chunks = ["窗前静了一会儿。", "⟦AD:", "e=guarded⟧"];
  localSession = frames(await play(localSession.revision, { mode: "reroll" })).at(-1).data;
  assert.equal((await snapshot()).mood, "guarded");
  assert.match(upstream.at(-1).messages.at(-1).content, /心境：思念/);
  const selected = await call("/api/offline/session", {
    sessionId: session.sessionId, revision: localSession.revision, version: 0,
  }, "PUT");
  assert.equal(selected.statusCode, 200, selected.body);
  assert.equal((await snapshot()).mood, "playful");

  const before = await snapshot();
  chunks = ["说点日常。"];
  frames(await send("after-offline"));
  assert.equal(upstream.length, 4);
  assert.equal(protocol(upstream.at(-1).messages[0]), prefix);
  assert.match(upstream.at(-1).messages.at(-1).content, /心境：俏皮/);
  assert.ok((await snapshot()).moodIntensity < before.moodIntensity);
  assert.equal((await snapshot()).turnsSinceLastEvent, before.turnsSinceLastEvent + 1);

  await applySettingsPatch({ mood: { explicit: true }, codex: { thinking: { mode: "innerVoice" } } });
  let codexCalls = 0;
  setCodexBridgeForTests({
    async runTurn({ text, paper, handlers }) {
      codexCalls++;
      assert.match(paper.prompt, /允许直白表达/);
      assert.match(text, /心境：俏皮/);
      assert.doesNotMatch(JSON.stringify(paper.items), /echo-affect/);
      handlers.onContent("揉一揉。<inner_voice>想抱抱⟦AD:e=hurt⟧</inner_voice>");
      handlers.onContent("⟦AD:");
      handlers.onContent("e=tender⟧");
      return { status: "completed" };
    },
  });
  const codex = frames(await send("codex", { modelConnection: "codex", model: "fixture" }));
  assert.equal(codex.filter(frame => frame.type === "inner_voice").at(-1).text, "想抱抱");
  assert.equal(codexCalls, 1);
  assert.equal(upstream.length, 4);
  assert.equal((await snapshot()).mood, "tender");

  chunks = ["中断的回复。⟦AD:e=hurt⟧"];
  finishReason = "length";
  await send("interrupted");
  assert.equal((await snapshot()).mood, "tender");
  finishReason = "stop";

  const now = Date.parse("2026-12-17T09:00:00Z");
  await applySettingsPatch({ mood: { engine: "off" }, eventide: { dreams: true } });
  const dream = await checkDream({ now, lastUserAt: now - 3 * 3_600_000 });
  assert.match(dream.prompt, /似曾相识/);
  await completeDream(dream, { at: now });
  assert.equal(await checkDream({ now, lastUserAt: now - 3 * 3_600_000 }), null);
  await applySettingsPatch({ eventide: { dreams: false } });
  assert.equal(await checkDream({ now: now + 86_400_000, lastUserAt: now }), null);

  chunks = ["关掉也正常说话。⟦AD:e=hurt⟧"];
  frames(await send("off"));
  assert.doesNotMatch(JSON.stringify(upstream.at(-1)), /echo-affect|身体状态/);
  const offSession = frames(await play(selected.json().revision)).at(-1).data;
  assert.equal(offSession.turns.at(-1).versions[0].text, "关掉也正常说话。");
  assert.doesNotMatch(JSON.stringify(upstream.at(-1)), /echo-affect|身体状态/);
  assert.equal((await snapshot()).mood, "tender");

  const detail = await readFile(join(dir, "memory", "usage-details.json"), "utf8");
  assert.doesNotMatch(detail, /AD:e=yearning|AD:e=guarded|echo-affect|有的话还没说完/);
  chunks = ['{"ja":"窓ね。","zh":"窗边。\\u27e6AD:e=warm\\u27e7"}⟦AD:e=warm⟧'];
  assert.equal(await ask(await getConfig(), "看窗外", null, "", { contextOnlyWindow: "cowatch-fixture" }),
    '{"ja":"窓ね。","zh":"窗边。"}');

  // A separate role starts fresh, and elapsed time fades the engine's state.
  const at = Date.now() - 14 * 3_600_000;
  await settleAffect("other-role", { key: "one", id: "one", tag: "⟦AD:e=hurt;w=聊聊⟧", interaction: true, now: at });
  const cfg = { ...(await getRawConfig()), mood: { engine: "affect", explicit: false } };
  assert.match((await affectContext(cfg, "other-role")).background, /心境：平静（强度 40/);
  assert.match((await affectContext(cfg)).background, /心境：心疼/);

  await applySettingsPatch({ mood: { engine: "affect" } });
  chunks = ["走到窗边。", '<worldbook type="echo-affect">⟦AD:e=warm⟧</worldbook>'];
  const gateway = frames(await send("serein", { modelConnection: "custom:serein", model: "fixture" }));
  assert.equal(gateway.filter(frame => frame.type === "content").map(frame => frame.text).join(""), "走到窗边。");
  assert.match(upstream.at(-1).messages[0].content, /<worldbook type="echo-affect">/);
  assert.equal((await affectContext(cfg)).background.includes("心境：温暖"), true);
});
