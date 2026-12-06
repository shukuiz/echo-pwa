import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { installAuth } from "../src/auth.js";
import { createPostOffice } from "../src/mail/index.js";
import { createMailStore } from "../src/mail/store.js";
import { formatEmail } from "../src/mail/delivery.js";
import { findCliche, parseLetter, writeLetterDraft } from "../src/mail/generate.js";
import { defaults, HOUR, quietUntil } from "../src/mail/rules.js";
import mailRoute from "../src/routes/mail.js";

const at = value => Date.parse(`${value}:00+08:00`);
const body = "小雨：\n\n我记得窗边的灯。\n\n阿宁";
const generated = { subject: "窗边的灯", body, ps: "", character: "阿宁", signature: "阿宁",
  meta: { weekday: "星期一", timeOfDay: "夜里", weather: "", imagery: "窗边的灯" } };
const mail = { email: "reader@example.com", resendKey: "re_some_secret_last" };

async function fixture(t, { now = at("2026-11-30T10:00"), userAt = 0, ...overrides } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-mail-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createMailStore(dir);
  const deliveries = [];
  const pushes = [];
  const office = createPostOffice({
    store, clock: () => now, lastUser: async () => userAt,
    generate: async () => generated,
    send: async (letter, _settings, key) => { deliveries.push({ letter, key }); },
    push: async value => { pushes.push(value); },
    config: async () => ({ charName: "阿宁", modelPresets: [] }), ...overrides,
  });
  return { dir, store, office, deliveries, pushes, advance: ms => { now += ms; }, user: time => { userAt = time; } };
}

test("免打扰顺延手动请求，后续遵守日、周与同缘由 24 小时限制", async t => {
  const { office, advance, deliveries, pushes } = await fixture(t, { now: at("2026-11-30T06:00") });
  await office.saveSettings({ ...mail, weeklyMax: 2 });
  const { pending } = await office.request({ letter_request: "聊聊那盏灯" });
  assert.equal(pending.due_at, at("2026-11-30T08:00"));
  await office.schedule();
  assert.equal(deliveries.length, 0);
  advance(2 * HOUR);
  await office.schedule();
  assert.equal(deliveries.length, 1);
  assert.deepEqual(pushes[0], { title: generated.subject, body: "阿宁给你寄了一封信", url: `/mail/${pending.id}`, tag: `echo-mail-${pending.id}` });
  assert.deepEqual(await office.quota(), { today: 0, week: 1 });
  await office.remove(pending.id);
  await assert.rejects(office.request({ sendEmail: false }), /今天/);
  advance(23 * HOUR);
  await assert.rejects(office.request({ sendEmail: false }), /24 小时/);
  advance(HOUR);
  assert.equal((await office.request({ sendEmail: false })).letter.send_status, "local");
  advance(24 * HOUR);
  await assert.rejects(office.request({ sendEmail: false }), /本周/);
  assert.equal(quietUntil({ ...defaults, quietStart: "22:00", quietEnd: "08:00" }, at("2026-12-01T23:20")), at("2026-12-02T08:00"));
});

test("标签解析和标题截断，空正文及套话触发一次重写", async () => {
  assert.deepEqual(parseLetter(`<subject>红灯</subject><body>  ${body} </body><ps></ps>`), { subject: "红灯", body, ps: "" });
  assert.equal(parseLetter("<subject>x</subject><body> </body><ps>不为空</ps>"), null);
  // 线上热修：缺 <ps> 也收下，附言留空
  assert.deepEqual(parseLetter("<subject>x</subject><body>正文</body>"), { subject: "x", body: "正文", ps: "" });
  assert.equal(parseLetter(`<subject>${"灯".repeat(18)}</subject><body>x</body><ps></ps>`).subject.length, 16);
  assert.equal(findCliche({ subject: "窗边", body: "时光，荏苒", ps: "" }), "时光荏苒");
  const prompts = [];
  const result = await writeLetterDraft(async prompt => {
    prompts.push(prompt);
    return prompts.length === 1 ? "<subject>窗边</subject><body>岁月静好</body><ps></ps>"
      : "<subject>窗边</subject><body>灯还亮着。</body><ps></ps>";
  }, "请写一封信。", { character: "阿宁", ...generated.meta });
  assert.equal(result.body, "灯还亮着。");
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /避开套话「岁月静好」/);
  const empty = [];
  await assert.rejects(writeLetterDraft(async prompt => {
    empty.push(prompt);
    return "<subject>窗边</subject><body> </body><ps></ps>";
  }, "请写一封信。", { character: "阿宁", ...generated.meta }), /还没写好/);
  assert.equal(empty.length, 2);
  assert.match(empty[1], /缺少有效正文或标签/);
});

test("久未见在同一个空窗里只寄一次，新空窗可以再寄", async t => {
  const { office, advance, user, deliveries } = await fixture(t, { userAt: at("2026-11-27T10:00") });
  await office.saveSettings(mail);
  await Promise.all([office.schedule(), office.schedule()]);
  const [first] = (await office.list()).letters;
  assert.equal(first.reason, "absent");
  await office.remove(first.id);
  advance(9 * 24 * HOUR);
  await office.schedule();
  assert.equal(deliveries.length, 1);
  user(at("2026-12-09T10:00"));
  advance(49 * HOUR);
  await office.schedule();
  assert.equal(deliveries.length, 2);
});

test("待寄动作延后、取消后不会被同一条回复重新登记", async t => {
  const { office, advance } = await fixture(t, { random: () => 0.5 });
  await office.saveSettings(mail);
  await Promise.all([office.enqueue("想聊窗边的灯", "gen-a"), office.enqueue("重复", "gen-a")]);
  const [pending] = await office.pending();
  assert.equal(pending.due_at, at("2026-11-30T10:00") + 3.5 * HOUR);
  assert.equal("note" in pending, false);
  await office.cancel(pending.id);
  advance(4 * HOUR);
  await office.enqueue("想写信", "gen-a");
  assert.deepEqual(await office.pending(), []);
});

test("一次性纪念日跨年不重复，周信可在跨午夜的免打扰后补写", async t => {
  const { office, advance, deliveries } = await fixture(t, { now: at("2026-11-30T21:00") });
  await office.saveSettings({ ...mail, weekly: true, weekday: 1, quietStart: "20:00", anniversaries: [{ name: "第一次听歌", date: "11-30", repeat: false }] });
  await office.schedule();
  assert.equal((await office.pending()).length, 2);
  assert.equal(deliveries.length, 0);
  advance(11 * HOUR);
  await office.schedule();
  await office.schedule();
  assert.equal(deliveries.length, 1);
  advance(24 * HOUR);
  await office.schedule();
  assert.equal(deliveries.length, 2);
  await office.saveSettings({ weekly: false });
  advance(363 * 24 * HOUR);
  await office.schedule();
  assert.equal(deliveries.length, 2);
});

test("寄出失败保留原信，重发沿用同一幂等键，成功时才发通知", async t => {
  const keys = [];
  const { office, pushes } = await fixture(t, { send: async (_, __, key) => {
    keys.push(key);
    if (keys.length === 1) throw new Error("offline");
  } });
  await office.saveSettings(mail);
  const { letter } = await office.request({});
  assert.equal(letter.send_status, "failed");
  assert.match(letter.error, /重发/);
  assert.equal(pushes.length, 0);
  const resent = await office.resend(letter.id);
  assert.equal(resent.body, letter.body);
  assert.equal(resent.send_status, "sent");
  assert.equal(keys[0], keys[1]);
  assert.equal(pushes.length, 1);
});

test("鉴权保护邮局，Key 只落盘在后端并在接口脱敏", async t => {
  const { dir, office, store } = await fixture(t);
  const app = Fastify();
  t.after(() => app.close());
  const origin = "https://echo.example.com";
  const password = "only-a-post-office-test-password";
  const secured = installAuth(app, { ECHO_AUTH_ORIGIN: origin, ECHO_AUTH_PASSWORD: password, ECHO_DATA_DIR: dir });
  await app.register(mailRoute, { secured, office });
  const url = "/api/mail/settings";
  assert.equal((await app.inject({ method: "GET", url })).statusCode, 401);
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin }, payload: { password } });
  const headers = { origin, cookie: login.headers["set-cookie"].split(";")[0] };
  const response = await app.inject({ method: "PUT", url, headers, payload: mail });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().resendKey, "re_****last");
  await app.inject({ method: "PUT", url, headers, payload: { resendKey: "re_****last", senderName: "阿宁" } });
  assert.equal((await store.read()).settings.resendKey, mail.resendKey);
  assert.equal((await stat(path.join(dir, "mail", "state.json"))).mode & 0o777, 0o600);
  const get = await app.inject({ method: "GET", url, headers });
  assert.equal(get.headers["cache-control"], "no-store");
  assert.equal(get.json().resendKey, "re_****last");
  assert.ok(!get.body.includes(mail.resendKey));
});

test("邮件使用安全转义、表格信纸和纯文本，链接按部署配置提供", () => {
  const letter = { ...generated, id: "mail-id", created_at: at("2026-12-03T00:04"), ps: "<不执行>" };
  const result = formatEmail(letter, { ECHO_AUTH_ORIGIN: "https://echo.example.com" });
  assert.match(result.html, /<table role="presentation"[^>]+bgcolor="#/);
  assert.match(result.html, /max-width:560px/);
  assert.match(result.html, /&lt;不执行&gt;/);
  assert.match(result.html, /https:\/\/echo.example.com\/mail\/mail-id/);
  assert.match(result.text, /P\.S\. <不执行>/);
  assert.doesNotMatch(formatEmail(letter, {}).html, /里打开/);
});
