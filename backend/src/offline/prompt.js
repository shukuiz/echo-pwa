import { readFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../storage.js";
import { localTime } from "../local-time.js";
import { RECAP_HISTORY } from "../recap-store.js";
import { stripAffectTags } from "../affect/tags.js";
import { stripThink } from "../thinking.js";
import { extensions, macros, promptCollection, regexText } from "./tavern.js";
import { rooms } from "./scene.js";
import { buildTavernPrompt, usesTavernPrompt } from "./tavern-prompt.js";

// 内置预设原文不进 Git（仓库公开），放在 data/offline/preset-moumao.txt
const presetFile = process.env.ECHO_OFFLINE_PRESET || path.join(DATA_DIR, "offline", "preset-moumao.txt");
export const presetText = (() => {
  try {
    return readFileSync(presetFile, "utf8");
  } catch {
    console.warn("[offline] 缺少预设文件 " + presetFile);
    return "";
  }
})();
const summaryText = readFileSync(new URL("./summary-prompt-v2.md", import.meta.url), "utf8");
const playerControls = text => text.match(/（[^（）]*）|\([^()]*\)|[$＄][^\r\n]*/gu) || [];
const oocMarker = "以下是**玩家的剧情控制/OOC诉求**（如有）：";
export const opening = { room: "bed", light: "night", act: 1, cam: "wide" };

export function linesFor(turns) {
  let scene = opening;
  return turns.flatMap((turn) => {
    const lines = turn.input ? [{ role: "user", text: turn.input, at: turn.at, scene }] : [];
    const reply = turn.versions[turn.version];
    scene = reply.scene;
    return [...lines, { ...reply, role: "char", text: stripAffectTags(reply.text) }];
  });
}

function onlineLines(chat) {
  return chat
    .filter(
      (m) =>
        !m.room &&
        !m.interactionOnly &&
        !m.call &&
        (!m.offline || m.offline.kind === "invite") &&
        (!m.status || m.status === "done") &&
        ["user", "echo"].includes(m.role) &&
        m.text?.trim(),
    )
    .slice(-RECAP_HISTORY)
    .map((m) => ({ role: m.role === "user" ? "user" : "char", text: stripChatMarkers(stripThink(m.role === "echo" ? stripAffectTags(m.text) : m.text)) }))
    .filter((m) => m.text.trim());
}

const CHAT_MARKER = /\[(?:语音条|语音|图片|照片|表情|表情包|视频)[：:][^\]\n]*\]|\[\[echo:[^\]]*\]\]/g;
export function stripChatMarkers(text) {
  return String(text || "").replace(CHAT_MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
}

// Sent right after the story history so it outranks a preset's own language rules.
export function lateStageRule(char = "祂") {
  return [
    "【线下正文 · 最后确认，优先于前面任何语言要求】",
    char + "说出口的每句台词都用日语，每句日语台词后紧跟 [[tr:中文翻译]]；台词里不夹中文。旁白、动作、心理和环境描写照常用中文。",
    "这是小说正文，不是手机聊天：不写 [语音条]、[图片]、[表情] 之类的聊天格式；需要语音时直接写出日语台词即可。",
    "场景或动作发生时照常写隐藏的 <scene/> 标签。",
  ].join("\n");
}

export function stageRule(scene) {
  return [
    "【舞台规则】始终留在角色里，不跳出角色，不催睡，不管作息，不展示思考过程。",
    "【正文语言与朗读】祂说的话使用日语。每句日语台词后紧跟 [[tr:中文翻译]]，译文只供阅读，朗读时必须剥掉。旁白、动作和环境描写使用中文。角色朗读只输出日语台词原句，不读中文译文、旁白或动作。",
    "【正文格式】祂说出口的台词使用日语，每句日语台词后紧跟 [[tr:中文翻译]]。台词正文只写日语，不夹中文。旁白、动作和环境描写使用中文。",
    "朗读时只读日语台词，忽略旁白、动作和 [[tr:中文翻译]] 标记及译文。",
    "房间 dome 穹顶厅、bed 烛夜卧室、snow 雪崖花房、wt 酒红烛室。当前 " +
      scene.room +
      "，灯光 " +
      scene.light +
      "，第 " +
      scene.act +
      " 幕。",
    '场景或动作实际发生时在正文相应位置写隐藏标签，可多次，属性清单示例 <scene room="dome|bed|snow|wt" light="day|dusk|night" cam="" act=""/>。',
    'room 和 light 各选一个值，未变的一项沿用当前值。cam=wide/near/window，act=正整数幕号或open_curtain/close_curtain/fire_on/fire_off/candles_on/candles_off/fountain_on/fountain_off。可只写变化字段，如 <scene pos="near" pose="hold" gaze="camera"/>，pos=center/left/right/window/seat/near，pose=idle/walk/sit/hug/hold/bow/wave/read/play，gaze=camera/window/down，weather=clear/rain/snow/wind，props="curtainOpen:true,candlesOn:false"。没有变化时不要写标签。',
    "当前快照 " + JSON.stringify(scene),
  ].join("\n");
}

const join = (parts) => parts.filter(Boolean).join("\n");
const roleLabel = ["系统", "用户", "角色"];

// Depth zero is after the current input. Other depths count back from that input,
// including it only when the player actually spoke (continue adds no player line).
function insertAtDepth(rows, injections, hasInput) {
  const tail = [];
  const length = rows.length + Number(hasInput);
  for (const item of [...injections].sort((a, b) => a.depth - b.depth)) {
    const text = item.promptRole ? { role: item.promptRole, content: item.content }
      : "【" + (roleLabel[item.role] || "系统") + "】" + item.content;
    if (item.depth <= 0) tail.push(text);
    else rows.splice(Math.max(0, length - item.depth), 0, text);
  }
  return tail;
}

export function buildOfflinePrompt({
  names,
  character,
  persona,
  online = [],
  history = [],
  fragments = [],
  settings = {},
  userText = "",
  scene = opening,
}) {
  const { slots = {}, regex, preset } = settings;
  names = {
    ...names,
    description: character,
    persona: slots.UserInfo || persona,
    scenario: slots.PlotSetting,
    ...localTime(Date.now()),
  };
  const chat = onlineLines(online);
  if (usesTavernPrompt(settings)) return buildTavernPrompt({
    settings, names, character, persona, history, userText, online: chat, fragments, stage: stageRule(scene), late: lateStageRule(names.char),
    controls: playerControls(userText),
  });
  const { collection, enabled } = promptCollection(preset, names);
  const format = (line, depth) =>
    names[line.role] +
    "：" +
    regexText(line.text, regex, line.role === "user" ? 1 : 2, names, { isPrompt: true, depth });
  const input = regexText(userText, regex, 1, names, { isPrompt: true, depth: 0 });
  const messages = [...chat, ...history, ...(input ? [{ text: userText, role: "user" }] : [])];
  const rows = messages.map((line, i) => format(line, messages.length - i - 1));
  const importedWorld = settings.world?.tavern;
  const scan = importedWorld ? {
    ...settings.scan,
    characterFile: settings.card?.avatar || settings.card?.name,
    characterTags: Array.isArray(settings.card?.tags) ? settings.card.tags : [],
    context: (preset?.openai_max_context ?? 65536) - (preset?.openai_max_tokens ?? 2048),
    scanFields: {
      matchPersonaDescription: names.persona,
      matchCharacterDescription: names.description,
      matchCharacterPersonality: settings.personality,
      matchScenario: names.scenario,
      matchCharacterDepthPrompt: settings.card?.extensions?.depth_prompt?.prompt,
      matchCreatorNotes: settings.card?.creator_notes,
    },
  } : settings.scan;
  const scanRows = importedWorld ? messages.map((line, index) => {
    const text = rows[index].slice(names[line.role].length + 1);
    return settings.world.world_info_include_names === false ? text : names[line.role] + ": " + text;
  }) : rows;
  const ext = extensions({ ...settings, scan }, names, scanRows, history.filter((m) => m.role === "user").length + Number(!!input));
  if (input) rows.pop();
  const local = rows.splice(chat.length);
  const tail = insertAtDepth(local, ext.injections, !!input);
  const { positions, expand } = ext;
  const transcript = enabled("chatHistory") ? ["【线上聊天】", ...rows, "【本场线下】", ...local] : [];
  const fields = {
    CharaPrompt: enabled("charDescription") ? expand(character) : "",
    UserInfo: enabled("personaDescription") ? expand(slots.UserInfo || persona) : "",
    Greeting: expand(slots.Greeting),
    OutputSetting: expand(slots.OutputSetting),
    StyleSamples: enabled("dialogueExamples")
      ? join([positions[5], expand(slots.StyleSamples), positions[6]])
      : "",
    PlotSetting: enabled("scenario") ? expand(slots.PlotSetting) : "",
    ItemSystem: expand(slots.ItemSystem),
    AdversityHandling: expand(slots.AdversityHandling),
    RecalledFragments: fragments.join("\n\n"),
    RecentHistory: transcript,
  };
  // Expand only blank slots, once. Quoted tag names and player text aren't templates.
  const controls = playerControls(input);
  // Keep preset depth injections as messages, even inside the fixed history slot.
  const body = presetText.split(/^<RecentHistory>\n\n<\/RecentHistory>$/m).map(part => part
    .replace(oocMarker, () => join([oocMarker, ...controls]))
    .replace(/^<(\w+)>\n\n<\/\1>$/gm, (all, id) =>
      Object.hasOwn(fields, id) ? "<" + id + ">\n" + fields[id] + "\n</" + id + ">" : all,
    ));
  // Fixed templates keep their slots. ST's ordered extensions use the character as anchor.
  const extras = { worldInfoBefore: positions[0], worldInfoAfter: positions[1] };
  const markers = {
    ...extras,
    charDescription: fields.CharaPrompt,
    personaDescription: fields.UserInfo,
    scenario: fields.PlotSetting,
    charPersonality: settings.personality,
    dialogueExamples: fields.StyleSamples,
    chatHistory: fields.RecentHistory,
  };
  const builtIn = enabled("main") && presetText && !settings.customPreset;
  const result = [];
  function append(content, role = "system") {
    if (Array.isArray(content)) {
      for (const part of content) {
        if (typeof part === "string") append(part);
        else append(part.content, part.role);
      }
      return;
    }
    if (!content) return;
    if (role === "system" && result.at(-1)?.role === role)
      result.at(-1).content = join([result.at(-1).content, content]);
    else result.push({ role, content });
  }
  function appendTemplate() {
    if (body.length === 1) return append(body[0]);
    append(body[0].replace(/\n$/, "") + "\n<RecentHistory>");
    append(transcript);
    append((transcript.length ? "" : "\n") + "</RecentHistory>" + body[1]);
  }
  append(ext.before);
  let placed = false;
  for (const [id, content] of collection) {
    const block = preset?.prompts?.find(p => p.identifier === id);
    if (block?.injection_position === 1 ||
        (block?.injection_trigger?.length && !block.injection_trigger.includes(settings.scan?.kind))) continue;
    if (builtIn && id === "charDescription") {
      appendTemplate();
      placed = true;
    }
    if (builtIn && id === "main") {
      const old = settings.presetHistory?.originals?.find(p => p.identifier === id);
      if (!old || (old.content === block?.content && old.role === block?.role)) continue;
    }
    if (Object.hasOwn(markers, id)) {
      if (!builtIn || Object.hasOwn(extras, id)) append(markers[id]);
    } else if (!block?.marker) append(content, ["user", "assistant"].includes(block?.role) ? block.role : "system");
  }
  if (builtIn && !placed) {
    if (!preset?.prompt_order) append(positions[0]);
    appendTemplate();
    if (!preset?.prompt_order) append(positions[1]);
  }
  if (!builtIn) {
    if (!preset?.prompt_order) for (const value of Object.values(markers)) append(value);
    append(join([fields.Greeting, fields.OutputSetting, fields.RecalledFragments]));
  }
  if (!enabled("chatHistory")) append(local.filter(item => typeof item !== "string"));
  append(join([ext.after, settings.continuity, stageRule(scene)]));
  const text = input || preset?.continue_nudge_prompt || "继续当前剧情，不重复上一段。";
  append(join([text, ...tail.filter(item => typeof item === "string")]), "user");
  append(tail.filter(item => typeof item !== "string").reverse());
  return result;
}

export function summaryPrompt(names, history, recent) {
  const transcript = history
    .map(
      (line) => localTime(line.at).time + " " + rooms[line.scene.room] + " " + names[line.role] + "：" + line.text,
    )
    .join("\n");
  return macros(summaryText, names).replace(/{{最近10条总结}}|{{待总结对话}}/g, (key) =>
    key === "{{最近10条总结}}" ? recent.slice(-10).join("\n") : transcript,
  );
}
