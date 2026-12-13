// SillyTavern/SillyTavern 82b64a4, AGPL-3.0 (LICENSE-SillyTavern).
// Headless port for the controls in Echo's book. Pass names and scripts explicitly
// instead of reading the current browser chat, DOM and global extension settings.
export function macros(value, names, outlets = {}) {
  return String(value ?? "").replace(/{{\s*(char|user|outlet::([^}]+))\s*}}/gi, (_, key, outlet) =>
    outlet ? outlets[outlet.trim()]?.join("\n") || "" : names[key.toLowerCase()]);
}

// public/scripts/utils.js regexFromString
function regexFromString(input) {
  try {
    const m = input.match(/(\/?)(.+)\1([a-z]*)/i);
    if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(m[3])) return RegExp(input);
    return new RegExp(m[2], m[3]);
  } catch { return undefined; }
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// public/scripts/extensions/regex/engine.js getRegexedString + runRegexScript
export function regexText(raw, script, placement, names, { isMarkdown, isPrompt, isEdit, depth } = {}) {
  if (!raw || !script?.findRegex || script.disabled || !script.placement?.includes(placement)) return raw;
  if (!((script.markdownOnly && isMarkdown) || (script.promptOnly && isPrompt) ||
    (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt))) return raw;
  if (isEdit && !script.runOnEdit) return raw;
  if (typeof depth === "number") {
    if (script.minDepth != null && script.minDepth >= -1 && depth < script.minDepth) return raw;
    if (script.maxDepth != null && script.maxDepth >= 0 && depth > script.maxDepth) return raw;
  }
  const find = script.substituteRegex === 2
    ? macros(script.findRegex, { char: escapeRegex(names.char), user: escapeRegex(names.user) })
    : script.substituteRegex === 1 ? macros(script.findRegex, names) : script.findRegex;
  const regex = regexFromString(find);
  if (!regex) return raw;
  return raw.replace(regex, (...args) => {
    const replacement = (script.replaceString || "").replace(/{{match}}/gi, "$0");
    const grouped = replacement.replaceAll(/\$(\d+)|\$<([^>]+)>/g, (_, num, groupName) => {
      let match = num ? args[Number(num)] : args.at(-1)?.[groupName];
      if (typeof match !== "string") return "";
      for (const trim of script.trimStrings || []) match = match.replaceAll(macros(trim, names), "");
      return match;
    });
    return macros(grouped, names);
  });
}

// public/scripts/world-info.js WorldInfoBuffer.matchKeys, checkWorldInfo.
// Default nonrecursive scan, 2 messages, include names, case insensitive.
function matchKeys(haystack, needle, entry) {
  if (!needle) return false;
  const literal = /^\/(.+)\/([a-z]*)$/i.exec(needle);
  if (literal) {
    try { return new RegExp(literal[1], literal[2]).test(haystack); } catch { return false; }
  }
  if (!entry.caseSensitive) {
    haystack = haystack.toLowerCase();
    needle = needle.toLowerCase();
  }
  if (entry.matchWholeWords && !/\s/.test(needle)) {
    return new RegExp("(?:^|\\W)(" + escapeRegex(needle) + ")(?:$|\\W)").test(haystack);
  }
  return haystack.includes(needle);
}

function activated(entry, messages, names) {
  if (entry.disable || !entry.content) return false;
  if (entry.constant) return true;
  const depth = entry.scanDepth ?? 2;
  const text = depth > 0 ? messages.slice(-depth).reverse().join("\n\x01") : "";
  const match = key => matchKeys(text, macros(key, names).trim(), entry);
  if (!entry.key?.some(match)) return false;
  const secondary = entry.keysecondary;
  if (!entry.selective || !secondary?.length) return true;
  switch (entry.selectiveLogic) {
    case 1: return !secondary.every(match); // NOT_ALL
    case 2: return !secondary.some(match); // NOT_ANY
    case 3: return secondary.every(match); // AND_ALL
    default: return secondary.some(match);
  }
}

// PromptManager.getPromptCollection, global dummy character (100001).
export function promptCollection(preset, names) {
  const order = preset?.prompt_order?.find(group => group.character_id === 100001)?.order;
  const collection = new Map();
  for (const entry of order || []) {
    const prompt = preset.prompts?.find(item => item.identifier === entry.identifier);
    if (entry.enabled || entry.identifier === "main") {
      collection.set(entry.identifier, entry.enabled ? macros(prompt?.content, names) : "");
    }
  }
  return { collection, enabled: id => !order || collection.has(id) };
}

export function extensions(settings, names, messages, userCount) {
  const { world, note = {}, regex } = settings;
  const positions = Array.from({ length: 7 }, () => []);
  const outlets = Object.create(null);
  const injections = [];
  const inject = (content, depth, role) => injections.unshift({ depth: depth ?? 4, role: role ?? 0, content });
  const entries = Object.values(world?.entries || {}).sort((a, b) => b.order - a.order);
  for (const entry of entries) {
    if (!activated(entry, messages, names)) continue;
    const content = regexText(entry.content, regex, 5, names, { isPrompt: true, depth: entry.position === 4 ? entry.depth : null });
    if (!content) continue;
    if (entry.position === 4) inject(content, entry.depth, entry.role);
    else if (entry.position === 7) {
      if (entry.outletName) (outlets[entry.outletName] ??= []).push(macros(content, names));
    } else positions[entry.position ?? 0]?.unshift(content);
  }
  // authors-note.js setFloatingPrompt counts user messages, never swipes.
  const interval = note.note_interval ?? 1;
  const active = interval === 1 || (userCount > 0 && interval > 0 && userCount % interval === 0);
  const author = active ? [...positions[2], note.note_prompt, ...positions[3]].filter(Boolean).join("\n") : "";
  if (author && (note.note_position ?? 1) === 1) inject(author, note.note_depth, note.note_role);
  const expand = text => macros(text, names, outlets);
  return {
    positions: positions.map(group => group.map(expand).join("\n")),
    before: note.note_position === 2 ? expand(author) : "",
    after: note.note_position === 0 ? expand(author) : "",
    injections: injections.map(item => ({ ...item, content: expand(item.content) })),
    expand,
  };
}
