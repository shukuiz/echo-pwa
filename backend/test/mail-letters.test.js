import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createPostOffice } from "../src/mail/index.js";
import { createMailStore } from "../src/mail/store.js";
import { cleanStationery, randomStationery } from "../src/mail/stationery.js";
import { fallbackSummary, parseSummary, recallLetters } from "../src/mail/memory.js";
import { HOUR } from "../src/mail/rules.js";

const at = value => Date.parse(`${value}:00+08:00`);
const mail = { email: "reader@example.com", resendKey: "re_some_secret_last" };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fixture(t, now) {
  const dir = await mkdtemp(path.join(tmpdir(), "echo-mail-letters-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const jobs = [];
  const remembered = [];
  const deliveries = [];
  const office = createPostOffice({
    store: createMailStore(dir), clock: () => now, random: () => 0.5, lastUser: async () => 0,
    generate: async (_settings, job) => {
      jobs.push(job);
      return { subject: "收到你的信", body: "小雨：\n\n我读了好几遍。\n\n阿宁", ps: "", character: "阿宁", signature: "阿宁",
        meta: { weekday: "星期一", timeOfDay: "上午", weather: "", imagery: "" } };
    },
    send: async letter => { deliveries.push(letter.id); }, push: async () => {},
    config: async () => ({ charName: "阿宁", modelPresets: [] }),
    remember: async letter => { remembered.push(letter.id); return { summary: `总结：${letter.subject}`, keywords: ["银杏"], memoryId: "m1", source: "model" }; },
  });
  return { dir, office, jobs, remembered, deliveries, advance: ms => { now += ms; } };
}

test("她写信立刻送到：周屿马上用信回她，回信不占限频、带她的全文，双方都进记忆", async t => {
  const { office, jobs, remembered, deliveries, dir } = await fixture(t, at("2026-11-30T10:00"));
  await office.saveSettings({ ...mail, dailyMax: 1 });
  const { letter } = await office.post({ subject: "银杏", body: "阿宁：\n\n今天路过一排银杏，全黄了。\n\n小雨",
    mode: "now", stationery: { set: "lace", paper: "kraft-lined", envelope: "cool", stamp: "lace-rose" } });
  assert.deepEqual(letter.stationery, { set: "lace", paper: "kraft-lined", envelope: "cool", stamp: "lace-rose" });
  assert.equal(letter.delivered_at, at("2026-11-30T10:00"));
  for (let i = 0; i < 50 && deliveries.length < 1; i++) await wait(10);
  assert.equal(jobs[0].reason, "reply");
  assert.match(jobs[0].replyLetter.body, /一排银杏/);
  const list = await office.list(false, true);
  assert.equal(list.letters[0].reply_to, letter.id);
  assert.equal(list.letters[0].body, undefined, "列表只给摘要");
  assert.ok(list.letters[0].preview);
  assert.ok(list.letters[0].stationery.paper);
  assert.equal(list.sent[0].reply_status, "done");
  assert.equal(list.sent[0].reply_id, list.letters[0].id);
  assert.deepEqual(list.quota, { today: 1, week: 3 }, "回信不占周屿主动写信的额度");
  for (let i = 0; i < 50 && remembered.length < 2; i++) await wait(10);
  assert.deepEqual(new Set(remembered), new Set([letter.id, list.letters[0].id]));
  assert.equal((await office.get(letter.id)).summary, "总结：银杏");
  const saved = JSON.parse(await readFile(path.join(dir, "mail", "outbox.json"), "utf8"));
  assert.equal(saved.letters[0].memoryId, "m1");
});

test("慢慢寄 1–4 小时；落在免打扰就推到 8 点，送到后才写回信", async t => {
  const { office, jobs, advance } = await fixture(t, at("2026-11-30T22:00"));
  await office.saveSettings(mail);
  const { letter } = await office.post({ body: "夜里好安静", mode: "slow" });
  assert.equal(letter.deliver_at, at("2026-12-01T08:00"), "22:00 + 2.5 小时落在 0–8 点，推到 8 点");
  assert.equal(letter.delivered_at, null);
  assert.equal(letter.subject, "夜里好安静");
  await office.schedule();
  assert.equal(jobs.length, 0);
  advance(10 * HOUR);
  await office.schedule();
  assert.equal(jobs.length, 1);
  const hers = await office.get(letter.id);
  assert.ok(hers.delivered_at);
  assert.equal(hers.reply_status, "done");
  await assert.rejects(office.post({ body: "  " }), /还没有字/);
});

test("信纸编号：随机成套、混搭校验", () => {
  const kit = randomStationery(() => 0.99);
  assert.equal(kit.set, "lace");
  assert.ok(kit.paper.startsWith("lace-") && kit.stamp.startsWith("lace-"));
  assert.deepEqual(cleanStationery({ set: "bad", paper: "x" }), { set: "wenyi", paper: "wenyi-ivory", envelope: "wenyi", stamp: "wenyi-daisy" });
});

test("总结解析、兜底和关键词召回（最多 2 封）", async () => {
  assert.deepEqual(parseSummary("<summary>她说银杏黄了。</summary><keywords>银杏、 秋天,x</keywords>"), { summary: "她说银杏黄了。", keywords: ["银杏", "秋天"] });
  const fallback = fallbackSummary({ from: "user", subject: "银杏", body: "阿宁：\n今天路过「银杏大道」。", character: "阿宁" }, "阿宁");
  assert.match(fallback.summary, /^她写给阿宁的信《银杏》/);
  assert.deepEqual(fallback.keywords, ["银杏", "银杏大道"]);
  const letters = [
    { id: "a", subject: "银杏", keywords: ["银杏", "秋天"], created_at: 1 },
    { id: "b", subject: "窗边的灯", keywords: ["台灯"], created_at: 2 },
    { id: "c", subject: "海", keywords: ["秋天"], created_at: 3 },
    { id: "d", subject: "雪", keywords: [], created_at: 4 },
  ];
  const hits = await recallLetters(letters, "你还记得银杏吗，秋天到了", { vector: false });
  assert.deepEqual(hits.map(row => row.id), ["a", "c"]);
  assert.deepEqual((await recallLetters(letters, "今天吃了面", { vector: false })), []);
  assert.deepEqual((await recallLetters(letters, "你上封信写得真好", { vector: false })).map(row => row.id), ["d"]);
});
