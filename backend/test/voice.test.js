import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

test("voice routes read the saved MiniMax settings and report synthesis failures", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-voice-"));
  process.env.ECHO_DATA_DIR = dir;
  process.env.NO_PROXY = "api.minimax.io";
  process.env.HTTPS_PROXY = "socks5h://127.0.0.1:7890";
  const { ensureDataTree, paths, writeJSON } = await import("../src/storage.js");
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  await ensureDataTree(dir);
  const voice = {
    enabled: true, baseUrl: "https://api.minimax.io/", groupId: "acct", apiKey: "mock-voice-key",
    ttsModel: "speech-2.8-hd", voiceId: "mock-voice",
  };
  await writeJSON(paths.config(dir), { voice: { ...voice, enabled: false } });
  await app.register((await import("../src/routes/voice.js")).default);
  const speak = () => app.inject({ method: "POST", url: "/api/voice/tts", payload: { text: "晚安" } });
  assert.equal((await speak()).json().error, "voice_off");
  await writeJSON(paths.config(dir), { voice });

  const mp3 = Buffer.from("fffb90640000", "hex");
  let upstream = () => Response.json({ data: { audio: mp3.toString("hex") }, base_resp: { status_code: 0 } });
  const fetch = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://api.minimax.io/v1/t2a_v2?GroupId=acct");
    assert.equal(opts.headers.Authorization, "Bearer mock-voice-key");
    const body = JSON.parse(opts.body);
    assert.equal(body.model, voice.ttsModel);
    assert.equal(body.voice_setting.voice_id, voice.voiceId);
    assert.equal(body.output_format, "hex");
    assert.equal(body.audio_setting.format, "mp3");
    return upstream();
  });
  const success = await speak();
  assert.equal(success.statusCode, 200);
  assert.equal(success.headers["content-type"], "audio/mpeg");
  assert.deepEqual(success.rawPayload, mp3);

  upstream = () => Response.json({ base_resp: { status_code: 1004, status_msg: "login fail" } });
  const auth = await speak();
  assert.equal(auth.statusCode, 401);
  assert.equal(auth.json().error, "voice_auth");
  assert.match(auth.json().message, /1004.*login fail/);

  for (const audio of ["not hex", "123", "64656164"]) {
    upstream = () => Response.json({ data: { audio }, base_resp: { status_code: 0 } });
    const invalid = await speak();
    assert.equal(invalid.statusCode, 502);
    assert.equal(invalid.json().error, "voice_format");
  }
  upstream = () => ({ status: 200, text: async () => { throw new DOMException("body timed out", "TimeoutError"); } });
  const timeout = await speak();
  assert.equal(timeout.statusCode, 504);
  assert.equal(timeout.json().error, "voice_timeout");

  process.env.NO_PROXY = "";
  process.env.HTTPS_PROXY = "http://127.0.0.1:7890";
  const calls = fetch.mock.callCount();
  const badProxy = await speak();
  assert.equal(badProxy.statusCode, 502);
  assert.equal(badProxy.json().error, "voice_proxy");
  assert.equal(fetch.mock.callCount(), calls);
});
