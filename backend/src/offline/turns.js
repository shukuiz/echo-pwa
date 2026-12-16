import { affectBackground } from "../affect/tags.js";
import { randomUUID } from "node:crypto";
import { semanticLore } from "../memory-recall.js";
import { estTokens } from "../usage.js";
import { opening } from "./prompt.js";
import { runTavern } from "./prompt-worker.js";
import { problem, secondaryText } from "./models.js";
import { cuesFor } from "./scene.js";

export function editPath(state, s, b, processed = false) {
  if (s.sealed) throw problem("请先续上这一场");
  if (b.mark) {
    const marks = new Set(s.marks || []);
    if (marks.has(b.mark)) marks.delete(b.mark);
    else marks.add(String(b.mark).slice(0, 12000));
    s.marks = [...marks];
  }
  if (b.block) {
    const blocked = new Set(s.blocked || []);
    if (blocked.has(b.block)) blocked.delete(b.block);
    else blocked.add(b.block);
    s.blocked = [...blocked];
  }
  if (typeof b.rolling === "string") s.rolling = b.rolling.slice(0, 4000);
  if (!b.operation) return s;
  const row = s.turns[b.index];
  if (!Number.isInteger(b.index) || !row) throw problem("没有找到这段");
  if (b.operation === "branch") {
    s = {
      ...structuredClone(s),
      sessionId: randomUUID(),
      revision: 0,
      title: s.title + " · 分支",
      created: Date.now(),
      receipts: [],
      marks: [],
      draft: "",
    };
    state.sessions.unshift(s);
    s.turns.splice(b.index + 1);
    if (Number.isInteger(b.selected) && s.turns.at(-1).versions[b.selected]) s.turns.at(-1).version = b.selected;
  } else if (b.operation === "delete") s.turns.splice(b.index, 1);
  else if (b.operation === "edit" && typeof b.text === "string" && (b.text.trim() || processed)) {
    const text = cuesFor(b.text.slice(0, 12000), row.before || opening).text;
    if (b.user) row.input = row.display = text;
    else {
      const old = row.versions[row.version];
      row.version = row.versions.push({ text, display: text, at: Date.now(), scene: old.scene }) - 1;
    }
  } else throw problem("操作无效");
  s.rolling = "";
  s.covered = 0;
  for (const t of s.turns.slice(b.index + 1))
    for (const v of t.versions) {
      delete v.effects;
      delete v.trace;
    }
  restore(s);
  return s;
}
export function restore(s) {
  s.scene = s.turns.at(-1)?.versions[s.turns.at(-1).version]?.scene || s.initial || opening;
  s.inventory = structuredClone(s.baseInventory || []);
  s.route = [s.initial || opening];
  s.roomState = { ...s.baseRooms };
  for (const t of s.turns) {
    const v = t.versions[t.version];
    if (v.gift) putGift(s, v.gift);
    for (const scene of [t.before, ...(v.cues || []).map((c) => c.scene), v.scene].filter(Boolean)) {
      s.roomState[scene.room] = scene.props || {};
      s.route.push(scene);
    }
  }
}
export async function compose({ session: s, turn, history, ctx, settings, scene, fragments, mode, chat, state, affect }) {
  const n = history.length + Number(!!turn.input),
    notes = [];
  const prev = history.at(-1);
  const report = {};
  const semantic = await semanticLore(turn.input || prev?.text || "开场", settings.world).catch(() => []);
  if (s.covered > history.length) {
    s.covered = 0;
    s.rolling = "";
  }
  if (history.length - (s.covered || 0) >= 20) {
    const end = history.length - 4;
    const chunk = history
      .slice(s.covered || 0, end)
      .map((m) => m.role + "：" + m.text)
      .join("\n");
    try {
      s.rolling = await secondaryText(
        chat,
        "把旧摘要与本场新增段落合并为500字以内的事实摘要，保留约定与未完成的事。\n" +
          (s.rolling || "") +
          "\n" +
          chunk,
        s.sessionId,
        20000,
      );
      s.covered = end;
    } catch {
      notes.push("摘要暂未更新");
    }
  }
  const carry =
    state.sessions
      ?.filter((i) => i.role === s.role && i.carry && i.sealed)
      .slice(0, 5)
      .map((i) => i.summary).filter(Boolean) || [];
  const scan = {
    seed: randomUUID(),
    n,
    semantic,
    effects: prev?.effects,
    variables: prev?.variables,
    kind: { reroll: "swipe", continue: "continue" }[mode] || "normal",
  };
  const rules = [settings.regex, ...(settings.rules || [])];
  const origin = state.sessions?.find((i) => i.role === s.role && i.sessionId === turn.action?.source);
  const config = {
    ...settings,
    scan,
    report,
    regex: rules,
    slots: { ...settings.slots, UserInfo: s.persona || settings.slots?.UserInfo, Greeting: s.greeting },
    continuity: [
      s.rolling && "本场摘要：" + s.rolling,
      ...carry.map((c) => "前情：" + c),
      turn.action && "动作事件（已发生，请直接回应）：" + turn.input,
      origin &&
        "物件来历：" + [origin.summary, ...(origin.receipts || []).map((r) => r.fact)].filter(Boolean).join(" "),
      s.inventory?.length && "随身物：" + s.inventory.map((g) => g.name).join("、"),
    ]
      .filter(Boolean)
      .join("\n"),
  };
  const prepared = await runTavern("prompt", {
    ...ctx,
    history: history.slice(s.covered || 0),
    fragments: fragments.filter((f) => !s.blocked?.includes(f)),
    scene,
    userText: turn.input,
    settings: config,
  });
  const { messages } = prepared;
  Object.assign(report, prepared.report);
  const requestMessages = affect ? [...messages] : messages;
  if (affect) {
    const first = requestMessages[0];
    if (first?.role === "system") requestMessages[0] = { ...first, content: affect.protocol + "\n\n" + first.content };
    else requestMessages.unshift({ role: "system", content: affect.protocol });
    const background = affectBackground(affect.background);
    const lastUser = requestMessages.findLastIndex(message => message.role === "user");
    if (lastUser >= 0) {
      const latest = requestMessages[lastUser];
      requestMessages[lastUser] = { ...latest, content: latest.content + "\n\n" + background };
    } else {
      requestMessages.push({ role: "user", content: background });
    }
  }
  const tokens = estTokens(requestMessages.map((m) => m.content).join("\n"));
  const max = Math.max(1, Math.min(65536, Number(settings.preset?.openai_max_tokens) || 2048));
  if (tokens + max > Math.min(131072, Number(settings.preset?.openai_max_context) || 65536))
    throw problem("预计 " + tokens + " 输入 token，请缩短内容或调整预设中的上下文上限");
  if (tokens > 24000) notes.push("本轮较长，约 " + tokens + " 输入 token");
  return {
    messages,
    requestMessages,
    report: { ...report, tokens, fragments },
    notes,
    rules,
    preset: { ...settings.preset, openai_max_tokens: max },
  };
}

export function putGift(s, gift) {
  const list = (s.inventory ??= []);
  const index = list.findIndex((g) => g.name === gift.name && g.source === gift.source);
  if (index >= 0) list[index] = gift;
  else list.push(gift);
}
export function rememberGift(s, turn, reply) {
  const a = turn.action || {};
  const given = reply.text.match(/(?:送给你|递给你|送你|放在你手心)[^。！？]{0,18}?(玫瑰|花|信|礼物)/)?.[1];
  const name = ["玫瑰", "信", "礼物"].includes(a.gift) ? a.gift : given;
  if (!name) return;
  const existing = s.inventory?.find((g) => g.name === name && g.source === a.source);
  reply.gift = {
    name,
    source: existing?.source || s.sessionId,
    origin: existing?.origin || s.title + " · " + (given ? reply.text : turn.input).slice(0, 180),
    room: a.place || given ? reply.scene.room : null,
  };
  putGift(s, reply.gift);
}
