import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";

test("主动消息单独填写模型的设置、试连和唤醒", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-proactive-decider-"));
  process.env.ECHO_DATA_DIR = dir;
  const { default: pushRoute } = await import("../src/routes/push.js");
  const { ensureDataTree, paths, readJSON, writeJSON } = await import("../src/storage.js");
  const { getProactiveSettings, wake } = await import("../src/proactive.js");
  const { applySettingsPatch } = await import("../src/config.js");
  const { readChat } = await import("../src/chat-store.js");
  await ensureDataTree(dir);

  const file = path.join(paths.settings(dir), "proactive.json");
  const origin = "https://echo.example";
  const password = "fake-password-for-tests-only";
  const app = Fastify();
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(pushRoute, { secured });
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const prefix = "/api/proactive";
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  assert.equal(login.statusCode, 200);
  const headers = { origin, cookie: login.headers["set-cookie"].split(";")[0] };
  const put = (payload) => app.inject({ method: "PUT", url: prefix + "/settings", headers, payload });
  const post = (endpoint, payload) => app.inject({ method: "POST", url: prefix + endpoint, headers, payload });
  const status = async () => (await app.inject({ url: prefix, headers })).json();
  const key = "sk-example-private-abcd";
  const draftKey = "sk-example-unsaved-wxyz";
  const url = "https://model.example/v1";

  await t.test("旧设置和旧客户端仍能指定预设或跟随聊天", async () => {
    await writeJSON(paths.config(dir), {
      apiMode: "official", provider: "openai", model: "chat-model", temperature: 0.4,
      modelPresets: [{ id: "old", mode: "official", provider: "openai", name: "旧预设", model: "old-model" }],
    });
    await writeJSON(file, { deciderPresetId: "old", dailyCap: 7 });
    assert.equal((await status()).settings.deciderMode, "preset");
    assert.equal((await status()).settings.dailyCap, 7);
    await writeJSON(file, { enabled: false });
    assert.equal((await status()).settings.deciderMode, "chat");
    assert.equal((await put({ deciderPresetId: "old" })).json().settings.deciderMode, "preset");
    assert.equal((await put({ deciderPresetId: "" })).json().settings.deciderMode, "chat");
  });

  await t.test("校验模式、地址和模型，设置接口只返回 Key 掩码", async () => {
    for (const invalid of [
      { deciderMode: "invalid" },
      { deciderMode: "preset", deciderPresetId: "missing" },
      { deciderMode: "custom" },
      { deciderCustom: null },
      { deciderCustom: { url: `https://${key}@model.example/v1` } },
      { deciderCustom: { url: "ftp://model.example/v1" } },
      { deciderCustom: { model: "模".repeat(121) } },
      { deciderCustom: { apiKey: 123 } },
      { [key]: "错误字段" },
    ]) {
      const response = await put(invalid);
      assert.equal(response.statusCode, 400, response.body);
      assert.ok(!response.body.includes(key));
    }
    const saved = await put({
      deciderMode: "custom", deciderPresetId: "deleted",
      deciderCustom: { url: ` ${url}/// `, model: " small-model ", apiKey: key },
    });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.ok(!saved.body.includes(key));
    const masked = { url, model: "small-model", keyMask: "sk-****abcd" };
    assert.deepEqual(saved.json().settings.deciderCustom, masked);
    assert.deepEqual((await status()).settings.deciderCustom, masked);
    assert.deepEqual((await getProactiveSettings()).deciderCustom, masked);
    assert.equal((await readJSON(file)).deciderCustom.apiKey, key);
    assert.equal((await stat(file)).mode & 0o777, 0o600);

    for (const patch of [{ model: "small-model" }, { apiKey: "" }]) {
      assert.equal((await put({ deciderCustom: patch })).statusCode, 200);
      assert.equal((await readJSON(file)).deciderCustom.apiKey, key);
    }
  });

  await t.test("读取模型和测试需要登录，可用未保存或已保存的 Key", async (t) => {
    const calls = t.mock.method(globalThis, "fetch", async (endpoint) => {
      if (endpoint.endsWith("/models")) {
        return Response.json({ data: [{ id: "z" }, { id: "a" }, { id: "z" }, { id: key }, {}] });
      }
      return Response.json({ choices: [{ message: { content: `OK ${draftKey}` } }] });
    });
    for (const endpoint of ["/decider/models", "/decider/test"]) {
      const unauthorized = await app.inject({ method: "POST", url: prefix + endpoint, headers: { origin }, payload: {} });
      assert.equal(unauthorized.statusCode, 401);
    }
    assert.equal(calls.mock.callCount(), 0);
    const listed = await post("/decider/models", {});
    assert.equal(listed.statusCode, 200, listed.body);
    assert.deepEqual(listed.json(), { models: ["a", "z"] });
    const [modelUrl, modelOptions] = calls.mock.calls[0].arguments;
    assert.equal(modelUrl, url + "/models");
    assert.equal(modelOptions.method, "GET");
    assert.equal(modelOptions.headers.Authorization, "Bearer " + key);

    const draftUrl = "https://draft.example/v1";
    const tested = await post("/decider/test", { url: draftUrl, model: "draft", apiKey: draftKey });
    assert.equal(tested.statusCode, 200);
    assert.equal(tested.json().ok, true);
    assert.ok(tested.json().elapsedMs >= 0);
    assert.ok(!tested.body.includes(draftKey));
    const [testUrl, testOptions] = calls.mock.calls[1].arguments;
    assert.equal(testUrl, draftUrl + "/chat/completions");
    assert.equal(testOptions.headers.Authorization, "Bearer " + draftKey);
    assert.deepEqual(JSON.parse(testOptions.body), {
      model: "draft", messages: [{ role: "user", content: "只回复 OK" }], stream: false, temperature: 0.4,
    });
    assert.deepEqual((await readJSON(file)).deciderCustom, { url, model: "small-model", apiKey: key });
  });

  await t.test("上游错误和异常不会回显凭据", async (t) => {
    const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(key, { status: 401 }));
    const failed = await post("/decider/test", {});
    assert.equal(failed.json().ok, false);
    assert.ok(failed.json().elapsedMs >= 0);
    assert.match(failed.json().message, /HTTP 401/);
    assert.ok(!failed.body.includes(key));
    const failedList = await post("/decider/models", {});
    assert.equal(failedList.statusCode, 502);
    assert.ok(!failedList.body.includes(key));
    fetchMock.mock.mockImplementation(async () => { throw new Error(key); });
    assert.ok(!(await post("/decider/test", {})).body.includes(key));
    assert.ok(!(await post("/decider/models", {})).body.includes(key));
  });

  await t.test("单独填写的模型直接写草稿，缺 Key 时自动唤醒至少等 30 分钟", async (t) => {
    const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({
      choices: [{ message: { content: JSON.stringify({
        thought: `心里话 ${key}`, summary: `想问候 ${key}`, send: true, message: "早上好",
      }) } }],
    }));
    assert.equal((await put({ writer: "decider" })).statusCode, 200);
    const fired = await post("/run", {});
    assert.equal(fired.json().result.kind, "sent", fired.body);
    assert.equal(fired.json().result.writer, "decider");
    assert.ok(!fired.body.includes(key));
    assert.equal(upstream.mock.callCount(), 1);
    const [target, options] = upstream.mock.calls[0].arguments;
    assert.equal(target, url + "/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer " + key);
    assert.equal(JSON.parse(options.body).model, "small-model");
    assert.equal(JSON.parse(options.body).temperature, 0.4);
    assert.equal((await readChat()).messages.at(-1).model, "small-model");

    await applySettingsPatch({ temperature: null });
    assert.equal((await post("/run", {})).json().result.kind, "sent");
    assert.ok(!Object.hasOwn(JSON.parse(upstream.mock.calls[1].arguments[1].body), "temperature"));

    const cleared = await put({
      deciderCustom: { apiKey: null }, enabled: true, wakeMinMin: 5, wakeMaxMin: 5,
      quietStart: "00:00", quietEnd: "00:00", minGapMin: 0, maxUnanswered: 5,
    });
    assert.equal(cleared.statusCode, 200, cleared.body);
    assert.equal(cleared.json().settings.deciderCustom.keyMask, "");
    assert.equal((await readJSON(file)).deciderCustom.apiKey, "");
    const now = Date.now();
    const result = await wake();
    assert.equal(result.kind, "error", result.reason);
    assert.match(result.reason, /请填写决定模型的 API Key/);
    assert.ok((await status()).nextWakeAt >= now + 30 * 60_000);
    assert.equal(upstream.mock.callCount(), 2);
  });
});
