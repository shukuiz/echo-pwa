import { readFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../storage.js";
import { localTime } from "../local-time.js";
import { RECAP_HISTORY } from "../recap-store.js";
import { stripThink } from "../thinking.js";
import { extensions, macros, promptCollection, regexText } from "./tavern.js";
import { rooms } from "./scene.js";

// 内置预设原文不进 Git（仓库公开），放在 data/offline/preset-moumao.txt
const presetFile = process.env.ECHO_OFFLINE_PRESET || path.join(DATA_DIR, "offline", "preset-moumao.txt");
export const presetText = (() => { try { return readFileSync(presetFile, "utf8"); } catch { console.warn("[offline] 缺少预设文件 " + presetFile); return ""; } })();
const summaryText = readFileSync(new URL("./summary-prompt-v2.md", import.meta.url), "utf8");
const oocMarker = "以下是**玩家的剧情控制/OOC诉求**（如有）：";
export const opening = { room: "bed", light: "night", act: 1, cam: "wide" };

export function linesFor(turns) {
  let scene = opening;
  return turns.flatMap(turn => {
    const lines = turn.input ? [{ role: "user", text: turn.input, at: turn.at, scene }] : [];
    const reply = turn.versions[turn.version];
    scene = reply.scene;
    return [...lines, { ...reply, role: "char" }];
  });
}

function onlineLines(chat) {
  return chat.filter(m => !m.room && !m.interactionOnly && (!m.status || m.status === "done") &&
    ["user", "echo"].includes(m.role) && m.text?.trim()).slice(-RECAP_HISTORY)
    .map(m => ({ role: m.role === "user" ? "user" : "char", text: stripThink(m.text) }));
}

export function stageRule(scene) {
  return [
    "【舞台规则】始终留在角色里，不跳出角色，不催睡，不管作息，不展示思考过程。",
    "房间 dome 穹顶厅、bed 烛夜卧室、snow 雪庭、wt 旧钟楼。当前 " +
      scene.room + "，灯光 " + scene.light + "，第 " + scene.act + " 幕。",
    '仅在确实换房或换灯时，回复最后单独一行输出隐藏标签 <scene room="dome|bed|snow|wt" light="day|dusk|night" cam="" act=""/>。',
    'room 和 light 各选一个值，未变的一项沿用当前值。cam 填 wide 或 near，act 填正整数幕号。没有变化时不要写标签。',
  ].join("\n");
}

const join = parts => parts.filter(Boolean).join("\n");
const roleLabel = ["系统", "用户", "角色"];

// Depth zero is after the current input. Other depths count back from that input,
// including it only when the player actually spoke (continue adds no player line).
function insertAtDepth(rows, injections, hasInput) {
  const tail = [];
  const length = rows.length + Number(hasInput);
  for (const item of [...injections].sort((a, b) => a.depth - b.depth)) {
    const text = "【" + (roleLabel[item.role] || "系统") + "】" + item.content;
    if (item.depth <= 0) tail.push(text);
    else rows.splice(Math.max(0, length - item.depth), 0, text);
  }
  return tail;
}

export function buildOfflinePrompt({ names, character, persona, online = [], history = [], fragments = [],
  settings = {}, userText = "", scene = opening }) {
  const { slots = {}, regex, preset } = settings;
  const { collection, enabled } = promptCollection(preset, names);
  const format = (line, depth) => names[line.role] + "：" + regexText(line.text, regex,
    line.role === "user" ? 1 : 2, names, { isPrompt: true, depth });
  const input = regexText(userText, regex, 1, names, { isPrompt: true, depth: 0 });
  const chat = onlineLines(online);
  const messages = [...chat, ...history, ...(input ? [{ text: input, role: "user" }] : [])];
  const rows = messages.map((line, i) => format(line, messages.length - i - 1));
  const ext = extensions(settings, names, rows, history.filter(m => m.role === "user").length + Number(!!input));
  if (input) rows.pop();
  const local = rows.splice(chat.length);
  const tail = insertAtDepth(local, ext.injections, !!input);
  const { positions, expand } = ext;
  const fields = {
    CharaPrompt: enabled("charDescription") ? expand(character) : "",
    UserInfo: enabled("personaDescription") ? expand(slots.UserInfo || persona) : "",
    Greeting: expand(slots.Greeting), OutputSetting: expand(slots.OutputSetting),
    StyleSamples: enabled("dialogueExamples") ? join([positions[5], expand(slots.StyleSamples), positions[6]]) : "",
    PlotSetting: enabled("scenario") ? expand(slots.PlotSetting) : "",
    ItemSystem: expand(slots.ItemSystem), AdversityHandling: expand(slots.AdversityHandling),
    RecalledFragments: fragments.join("\n\n"),
    RecentHistory: enabled("chatHistory") ? join(["【线上聊天】", ...rows, "【本场线下】", ...local]) : "",
  };
  // Expand only blank slots, once. Quoted tag names and player text aren't templates.
  const controls = input.match(/（[^（）]*）|\([^()]*\)|[$＄][^\r\n]*/gu) || [];
  const body = presetText.replace(oocMarker, () => join([oocMarker, ...controls]))
    .replace(/^<(\w+)>\n\n<\/\1>$/gm, (all, id) =>
      Object.hasOwn(fields, id) ? "<" + id + ">\n" + fields[id] + "\n</" + id + ">" : all);
  // Fixed templates keep their slots. ST's ordered extensions use the character as anchor.
  const extras = { worldInfoBefore: positions[0], worldInfoAfter: positions[1] };
  const before = [ext.before], after = [ext.after];
  let side = before;
  for (const [id, content] of collection) {
    if (id === "charDescription") side = after;
    if (id === "main") continue; // supplied verbatim by the built-in preset
    side.push(extras[id] ?? content);
  }
  if (!collection.size) { before.push(positions[0]); after.push(positions[1]); }
  const system = join([...before, body, ...after, stageRule(scene)]);
  const text = input || preset?.continue_nudge_prompt || "继续当前剧情，不重复上一段。";
  return [{ role: "system", content: system }, { role: "user", content: join([text, ...tail]) }];
}

export function summaryPrompt(names, history, recent) {
  const transcript = history.map(line => localTime(line.at).time + " " + rooms[line.scene.room] +
    " " + names[line.role] + "：" + line.text).join("\n");
  return macros(summaryText, names).replace(/{{最近10条总结}}|{{待总结对话}}/g,
    key => key === "{{最近10条总结}}" ? recent.slice(-10).join("\n") : transcript);
}
