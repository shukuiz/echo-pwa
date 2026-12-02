import assert from "node:assert/strict";
import { test } from "node:test";
import { isSereinGateway, sereinMemorySettings } from "../src/connection.js";

test("gateway continuity and reserved-name memory ownership use their existing rules", () => {
  const local = "http://127.0.0.1:18217/v1";
  const gateway = "https://gateway.example/v1";
  const trusted = "https://trusted.example/v1";
  const env = {
    ECHO_SEREIN_GATEWAY_URL: gateway + "/",
    ECHO_SEREIN_API_BASE: trusted + "/",
    ECHO_SEREIN_SETTINGS_URL: "https://trusted.example/settings",
  };
  assert.equal(isSereinGateway({ apiMode: "custom", proxyUrl: local }, {}), true);
  assert.equal(isSereinGateway({ apiMode: "custom", proxyUrl: local }, env), false);
  assert.equal(isSereinGateway({ apiMode: "custom", proxyUrl: trusted + "/" }, env), true);
  assert.equal(isSereinGateway({ apiMode: "official", proxyUrl: gateway }, env), false);
  assert.deepEqual(sereinMemorySettings({ proxyUrl: gateway, preset: { name: "Serein" } }, env), { memoryOwner: "echo" });
  assert.deepEqual(sereinMemorySettings({ proxyUrl: trusted, preset: { name: "Different" } }, env), { memoryOwner: "echo" });
  assert.deepEqual(sereinMemorySettings({ proxyUrl: local, preset: { name: "  SeReIn " } }, env), {
    memoryOwner: "serein", sereinSettingsUrl: "https://trusted.example/settings",
  });
  assert.deepEqual(sereinMemorySettings({ proxyUrl: trusted, preset: { name: "Serein" } }, {
    ...env, ECHO_SEREIN_SETTINGS_URL: "https://trusted.example/settings?token=secret",
  }), { memoryOwner: "serein", sereinSettingsUrl: undefined });
});
