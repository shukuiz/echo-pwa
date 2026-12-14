import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const dir = await mkdtemp(path.join(os.tmpdir(), "echo-usage-"));
process.env.ECHO_DATA_DIR = dir;
after(() => rm(dir, { recursive: true, force: true }));
const { logUsage, readUsage, usageDetail } = await import("../src/usage.js");
const { inSession, modelFetch, codexTurn } = await import("../src/model-usage.js");
const { buildOfflinePrompt } = await import("../src/offline/prompt.js");
const file = (name) => path.join(dir, "memory", name + ".json");

test("调用数字单独保存，跨窗只留最近 20 次明细，按类型和游标分页", async () => {
  await Promise.all(
    Array.from({ length: 23 }, (_, i) =>
      logUsage({
        kind: i % 2 ? "翻译" : "聊天",
        windowId: "w1",
        in: 2,
        out: 1,
        messages: [{ role: "user", content: "独立明细" + i }],
        raw: "原文" + i,
      }),
    ),
  );
  const { rows } = await readUsage();
  assert.equal(rows.length, 23);
  assert.equal((await usageDetail(rows[19].id)).raw, "原文3");
  assert.equal(await usageDetail(rows[20].id), null);
  assert.equal(JSON.parse(await readFile(file("usage-details"))).length, 20);
  assert.doesNotMatch(await readFile(file("usage-log"), "utf8"), /独立明细|原文|messages/);
  const page = await readUsage(7, { windowId: "w1", kind: "翻译", limit: 5 });
  assert.equal(page.total, 11);
  assert.equal(page.tokens, 33);
  assert.deepEqual(page.counts, { 聊天: 12, 翻译: 11 });
  const next = await readUsage(7, { windowId: "w1", kind: "翻译", before: page.next });
  assert.deepEqual(
    [...page.rows, ...next.rows],
    rows.filter((r) => r.kind === "翻译"),
  );
  assert.equal((await readUsage(7, { windowId: "w2" })).total, 0);
});

test("模型成功和失败都记，保留用量、场次、原文，去掉图片和 Key", async () => {
  const meta = { kind: "线下剧情", title: "第 1 回", via: "主接口" };
  const init = {
    headers: { Authorization: "Bearer private-credential" },
    body: JSON.stringify({
      model: "test",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "开场" },
            { type: "image", source: { data: "binary" } },
          ],
        },
      ],
    }),
  };
  await inSession({ sessionId: "s1", windowId: "w2" }, async () => {
    await modelFetch(meta, "mock", init, () =>
      Response.json({
        choices: [{ message: { content: "正文<scene/>" } }],
        usage: { prompt_tokens: 100, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 30 } },
      }),
    );
    await modelFetch(meta, "mock", init, () =>
      Response.json({ error: { message: "private-credential" } }, { status: 429 }),
    );
    await assert.rejects(
      modelFetch(meta, "mock", init, () => {
        throw Error("连接中断");
      }),
    );
  });
  const { rows } = await readUsage(7, { sessionId: "s1" });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].ok, false);
  assert.match(rows[1].error, /429/);
  assert.equal(rows[2].windowId, "w2");
  assert.equal(rows[2].kind, "线下剧情");
  assert.equal(rows[2].cached, 30);
  assert.equal((await usageDetail(rows[2].id)).raw, "正文<scene/>");
  assert.doesNotMatch(await readFile(file("usage-details"), "utf8"), /binary|private-credential/);
  await writeFile(file("usage-log"), JSON.stringify(Array(4000).fill(rows[2])));
  await logUsage({ kind: "识图" });
  assert.equal((await readUsage()).rows.length, 4000);
});

test("编辑后的有序角色和深度实际进入剧情提示词，关闭动态块不回填", () => {
  const prompts = [
    { identifier: "a", content: "扮演", role: "assistant" },
    { identifier: "b", content: "在结尾", role: "user", injection_position: 1, injection_depth: 0 },
    { identifier: "chatHistory", marker: true },
  ];
  const preset = {
    prompts,
    prompt_order: [
      {
        character_id: 100001,
        order: prompts.map(({ identifier }) => ({ identifier, enabled: identifier !== "chatHistory" })),
      },
    ],
  };
  const result = buildOfflinePrompt({
    settings: { customPreset: true, preset },
    names: { char: "祂", user: "你" },
    history: [{ role: "user", text: "不要回填" }],
    userText: "继续",
  });
  assert.deepEqual(result[0], { role: "assistant", content: "扮演" });
  assert.match(result.at(-1).content, /在结尾/);
  assert.doesNotMatch(JSON.stringify(result), /不要回填/);
});

test("合并心声可按两种类型筛选，原文和用量只算一次，检索向量不折算成输出字数", async () => {
  const bridge = {
    async runTurn({ handlers }) {
      handlers.onPrompt("当前指令", [{ role: "assistant", content: "前文" }]);
      handlers.onContent("回答");
      return { status: "completed", usage: { inputTokens: 120, outputTokens: 2, cachedInputTokens: 60 } };
    },
  };
  await codexTurn({ kind: "聊天", tags: ["心声"], via: "主接口", windowId: "w5" }, bridge, { text: "你好" });
  const page = await readUsage(7, { windowId: "w5", kind: "心声" });
  assert.equal(page.all, 1);
  assert.equal(page.tokens, 122);
  assert.deepEqual(page.counts, { 聊天: 1, 心声: 1 });
  const detail = await usageDetail(page.rows[0].id);
  assert.deepEqual(
    detail.messages.map((m) => m.content),
    ["当前指令", "前文", "你好"],
  );
  assert.equal(detail.raw, "回答");
  await modelFetch(
    { kind: "记忆检索", windowId: "w5" },
    "mock",
    {
      body: JSON.stringify({ model: "test", encoding_format: "float", input: ["问题"] }),
    },
    () => Response.json({ data: [{ embedding: [0.1, 0.2] }], usage: { prompt_tokens: 8 } }),
  );
  const { rows } = await readUsage(7, { windowId: "w5", kind: "记忆检索" });
  assert.equal(rows[0].out, 0);
  assert.equal(rows[0].in, 8);
});
