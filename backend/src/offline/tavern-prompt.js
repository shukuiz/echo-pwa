import { estTokens } from "../usage.js";
import { extensions, macros, regexText } from "./tavern.js";

// Chat Completion assembly from SillyTavern 82b64a4 public/scripts/openai.js
// and PromptManager.js (AGPL-3.0, LICENSE-SillyTavern).
const roles = ["system", "user", "assistant"];
const builtInPrompts = new Set(["main", "nsfw", "jailbreak", "enhanceDefinitions"]);
const cost = ({ content, name }) => 3 + estTokens(content) + (name ? 1 + estTokens(name) : 0);

export function usesTavernPrompt(settings) {
  return settings.customPreset && (settings.preset?.tavern === true || typeof settings.preset?.wi_format === "string");
}

function injectAtDepth(chat, prompts, extensionPrompts) {
  const messages = [...chat].reverse();
  let inserted = 0;
  const depths = new Set([...prompts, ...extensionPrompts].map(p => Number(p.depth ?? 4)));
  for (const depth of [...depths].filter(n => Number.isInteger(n) && n >= 0 && n <= 1000).sort((a, b) => a - b)) {
    const blocks = prompts.filter(p => Number(p.depth ?? 4) === depth);
    const orders = [...new Set([100, ...blocks.map(p => Number(p.order ?? 100))])].sort((a, b) => b - a);
    for (const order of orders) {
      for (const role of roles) {
        const preset = blocks.filter(p => Number(p.order ?? 100) === order && p.role === role).map(p => p.content).join("\n");
        const extensions = order === 100 ? extensionPrompts.filter(p =>
          Number(p.depth ?? 4) === depth && roles[p.role ?? 0] === role).map(p => p.content).join("\n") : "";
        const content = [preset, extensions].map(x => x.trim()).filter(Boolean).join("\n");
        if (content) messages.splice(depth + inserted++, 0, { role, content, injected: true });
      }
    }
  }
  return messages.reverse();
}

function dialogueExamples(sources, names, expand, heading) {
  const blocks = sources.flatMap(source => expand(source).split(/<START>/i)).map(s => s.trim()).filter(Boolean);
  return blocks.map(block => {
    const rows = [];
    for (const line of block.split(/\r?\n/)) {
      const speaker = [names.user, names.char].find(n => n && line.startsWith(n + ":"));
      if (speaker) rows.push({ role: "system", name: speaker === names.user ? "example_user" : "example_assistant", content: line });
      else if (rows.length) rows.at(-1).content += "\n" + line;
    }
    return rows.length ? [{ role: "system", content: heading, keepSeparate: true }, ...rows] : [];
  });
}

export function buildTavernPrompt({ settings, names, character, persona, history, userText, online = [], fragments = [], stage = "", late = "", controls = [] }) {
  const { preset, slots = {}, regex, card = {} } = settings;
  const kind = settings.scan?.kind || "normal";
  const context = (preset.openai_max_context ?? 65536) - (preset.openai_max_tokens ?? 2048);
  const source = [
    ...(slots.Greeting ? [{ role: "char", text: macros(slots.Greeting, names) }] : []),
    ...history,
    ...(userText ? [{ role: "user", text: userText }] : []),
  ];
  const env = {
    ...names,
    personality: settings.personality || "",
    description: character || "",
    persona: slots.UserInfo || persona || "",
    scenario: slots.PlotSetting || "",
    lastmessage: source.at(-1)?.text || "",
    lastusermessage: source.findLast(x => x.role === "user")?.text || "",
    lastcharmessage: source.findLast(x => x.role === "char")?.text || "",
    variables: settings.scan?.variables || Object.create(null),
  };
  const rows = source.map(({ role, text }, i) => {
    const depth = source.length - i - (kind === "continue" && source.length ? 2 : 1);
    const mes = regexText(text, regex, role === "user" ? 1 : 2, env, { isPrompt: true, depth });
    return { role: role === "user" ? "user" : "assistant", mes, speaker: names[role] };
  });
  const scanText = rows.map(({ speaker, mes }) => settings.world?.world_info_include_names === false ? mes : speaker + ": " + mes);
  const scan = {
    ...settings.scan, context, kind, n: rows.length,
    characterFile: card.avatar || card.name,
    characterTags: Array.isArray(card.tags) ? card.tags : [],
    scanFields: {
      matchPersonaDescription: env.persona,
      matchCharacterDescription: env.description,
      matchCharacterPersonality: env.personality,
      matchCharacterDepthPrompt: card.extensions?.depth_prompt?.prompt,
      matchScenario: env.scenario,
      matchCreatorNotes: card.creator_notes,
    },
    scanNote: settings.note?.note_scan ? macros(settings.note.note_prompt, env) : "",
  };
  const onlineText = online.map(({ role, text }, i) => {
    const mes = regexText(text, regex, role === "user" ? 1 : 2, env, {
      isPrompt: true, depth: source.length + online.length - i - 1,
    });
    return { speaker: names[role], mes };
  });
  const scanOnline = onlineText.map(({ speaker, mes }) =>
    settings.world?.world_info_include_names === false ? mes : speaker + ": " + mes);
  const ext = extensions({ ...settings, scan, tavernPrompt: true }, env, [...scanOnline, ...scanText], rows.filter(r => r.role === "user").length);
  if (settings.report) settings.report.variables = env.variables;
  const { expand, positions } = ext;
  const formatWorld = value => value && (preset.wi_format?.trim() ? preset.wi_format.replaceAll("{0}", () => value) : value);
  const dynamic = {
    worldInfoBefore: formatWorld(positions[0]),
    worldInfoAfter: formatWorld(positions[1]),
    charDescription: env.description,
    charPersonality: env.personality && (preset.personality_format || env.personality),
    scenario: env.scenario && (preset.scenario_format || env.scenario),
    personaDescription: env.persona,
  };
  const regular = [], absolute = [];
  const blocks = new Map((preset.prompts || []).map(p => [p.identifier, p]));
  const order = preset.prompt_order?.find(g => Number(g.character_id) === 100001)?.order || [];
  for (const item of order) {
    const p = blocks.get(item.identifier);
    if (!p || !item.enabled || (p.injection_trigger?.length && !p.injection_trigger.includes(kind))) continue;
    const id = p.identifier;
    let content = dynamic[id];
    if (!Object.hasOwn(dynamic, id)) {
      if (id === "chatHistory" || id === "dialogueExamples") {
        regular.push({ id });
        continue;
      }
      if (p.marker || (p.system_prompt && !builtInPrompts.has(id) && p.injection_position !== 1)) continue;
      const override = id === "main" ? card.system_prompt : id === "jailbreak" ? card.post_history_instructions : "";
      content = override && !p.forbid_overrides ? macros(override, { ...env, original: p.content || "" }, ext.outlets) : p.content;
    }
    const role = roles.includes(p.role) ? p.role : "system";
    const text = expand(content);
    if (!text && id !== "main") continue;
    if (p.injection_position === 1) absolute.push({ id, role, content: text, depth: p.injection_depth, order: p.injection_order });
    else regular.push({ id, role, content: text });
  }

  const chat = rows.map(({ role, mes, speaker }) => ({
    role,
    content: expand((preset.names_behavior === 2 ? speaker + ": " + mes : mes).replace(/\r/g, "")),
    ...(preset.names_behavior === 1 && { name: speaker.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 64) }),
  }));
  // Echo context uses system messages like Tavern extensions. Keep it outside the local
  // transcript so it never changes preset injection depths or the continuation prefill.
  const contextText = [
    ...[["正文格式", slots.OutputSetting], ["物品系统", slots.ItemSystem], ["逆境处理", slots.AdversityHandling]]
      .flatMap(([label, value]) => value ? ["【" + label + "】\n" + expand(value)] : []),
    fragments.length && "【召回的记忆片段】\n" + fragments.join("\n\n"),
    settings.continuity, stage,
    controls.length && "【玩家的剧情控制/OOC诉求】\n" + controls.join("\n"),
  ].filter(Boolean).join("\n\n");
  const contextMessages = contextText ? [{ role: "system", content: contextText }] : [];
  const newest = kind === "continue" ? chat.at(-1) : undefined;
  if (newest && preset.continue_prefill) chat.pop();
  const depth = card.extensions?.depth_prompt;
  const injected = [...ext.injections];
  if (depth?.prompt) injected.unshift({ content: expand(depth.prompt), depth: depth.depth, role: depth.role });
  if (ext.before || ext.after) {
    const content = ext.before || ext.after;
    const main = regular.findIndex(p => p.id === "main");
    const atDepth = absolute.findIndex(p => p.id === "main");
    const offset = Number(!!ext.after);
    if (main >= 0) regular.splice(main + offset, 0, { role: roles[settings.note?.note_role] || "system", content });
    else if (atDepth >= 0) absolute.splice(atDepth + offset, 0, { ...absolute[atDepth], id: "authorsNote", content });
  }
  const feed = injectAtDepth(chat, absolute, injected);
  const hasHistory = regular.some(p => p.id === "chatHistory");
  const start = { role: "system", content: expand(preset.new_chat_prompt ?? "[Start a new Chat]"), keepSeparate: true };
  const continuation = newest && preset.continue_prefill ? [newest] : newest && hasHistory ? [
    newest,
    { role: "system", content: macros(preset.continue_nudge_prompt ?? "[Continue your last message without repeating its original content.]", { ...env, lastchatmessage: newest.content.trim() }, ext.outlets) },
  ] : [];
  if (continuation.length && !preset.continue_prefill) feed.splice(feed.lastIndexOf(newest), 1);
  let remaining = context - 3 - [...regular, ...contextMessages, ...continuation, ...(hasHistory ? [start] : [])].filter(p => p.content).reduce((total, p) => total + cost(p), 0);
  const included = [];
  if (hasHistory) {
    const empty = { role: "user", content: preset.send_if_empty };
    if (feed.at(-1)?.role === "assistant" && empty.content && cost(empty) <= remaining) {
      included.push(empty);
      remaining -= cost(empty);
    }
    for (const row of [...feed].reverse()) {
      if (cost(row) > remaining) break;
      remaining -= cost(row);
      included.unshift(row);
    }
  }
  const onlineHistory = { role: "system", content: "" };
  const recent = [];
  for (const { speaker, mes } of [...onlineText].reverse()) {
    const candidate = "【线上聊天 · 剧情参考】\n" + [speaker + "：" + mes, ...recent].join("\n");
    if (cost({ content: candidate }) > remaining) break;
    recent.unshift(speaker + "：" + mes);
    onlineHistory.content = candidate;
  }
  if (onlineHistory.content) remaining -= cost(onlineHistory);
  const exampleHeading = expand(preset.new_example_chat_prompt ?? "[Example Chat]");
  const configuredStyle = dialogueExamples([slots.StyleSamples], env, expand, exampleHeading);
  const supplementalStyle = expand(slots.StyleSamples);
  const examples = [
    ...dialogueExamples([positions[5]], env, expand, exampleHeading),
    ...(configuredStyle.length ? configuredStyle : supplementalStyle
      ? [[{ role: "system", content: "【风格样例】\n" + supplementalStyle }]] : []),
    ...dialogueExamples([positions[6]], env, expand, exampleHeading),
  ];
  const chosen = [];
  for (const example of examples) {
    const tokens = example.filter(p => p.content).reduce((total, p) => total + cost(p), 0);
    if (tokens > remaining) break;
    remaining -= tokens;
    chosen.push(...example);
  }
  const lateRule = { role: "system", content: late, keepSeparate: true };
  const ordered = regular.flatMap(p =>
    p.id === "chatHistory" ? [onlineHistory, ...contextMessages, start, ...included, lateRule]
      : p.id === "dialogueExamples" ? chosen : [p]);
  if (!hasHistory) ordered.push(onlineHistory, ...contextMessages, lateRule);
  ordered.push(...continuation);
  const result = [];
  let mergeable = false;
  for (const { role, content, name, keepSeparate } of ordered) {
    if (!content) continue;
    const merge = preset.squash_system_messages && role === "system" && !name && !keepSeparate;
    if (merge && mergeable) result.at(-1).content += "\n" + content;
    else result.push({ role, content, ...(name && { name }) });
    mergeable = merge;
  }
  return result;
}
