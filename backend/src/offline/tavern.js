import { createHash } from "node:crypto";
import { estTokens } from "../usage.js";
import { escapeRegex, macros, regexFromString, regexText } from "../../shared/tavern-regex.mjs";

export { macros, regexFromString, regexText };
// SillyTavern 82b64a4 (AGPL-3.0, LICENSE-SillyTavern).
// public/scripts/world-info.js WorldInfoBuffer.matchKeys, checkWorldInfo.
// Default nonrecursive scan, 2 messages, include names, case insensitive.
function matchKeys(haystack, needle, entry, world) {
  if (!needle) return false;
  const literal = /^\/([\s\S]+?)\/([gimsuy]*)$/.exec(needle);
  if (literal && !/(^|[^\\])\//.test(literal[1])) {
    try {
      return new RegExp(literal[1].replace("\\/", "/"), literal[2]).test(haystack);
    } catch {
      // SillyTavern treats invalid keyword patterns as literal strings.
    }
  }
  if (!(entry.caseSensitive ?? world.world_info_case_sensitive)) {
    haystack = haystack.toLowerCase();
    needle = needle.toLowerCase();
  }
  if ((entry.matchWholeWords ?? world.world_info_match_whole_words) && !/\s/.test(needle)) {
    return new RegExp("(?:^|\\W)(" + escapeRegex(needle) + ")(?:$|\\W)").test(haystack);
  }
  return haystack.includes(needle);
}

// Decorator lines can provide fallbacks for clients that do not know the first decorator.
function parseDecorators(content = "") {
  if (!content.startsWith("@@")) return { content, decorators: [] };
  const lines = content.split("\n");
  const decorators = [];
  let fallback = false;
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith("@@")) return { content: lines.slice(index).join("\n"), decorators };
    if (line.startsWith("@@@") && !fallback) continue;
    const decorator = line.startsWith("@@@") ? line.slice(1) : line;
    fallback = !/^@@(?:activate|dont_activate)/.test(decorator);
    if (!fallback) decorators.push(decorator);
  }
  return { content, decorators };
}

function filtersCharacter(entry, characterFile, characterTags) {
  const filter = entry.characterFilter;
  if (!filter) return false;
  return (filter.names?.length && filter.names.includes(characterFile) === !!filter.isExclude) ||
    (filter.tags?.length && filter.tags.some(tag => characterTags.includes(tag)) === !!filter.isExclude);
}

// Headless WorldInfoBuffer / filterByInclusionGroups. Timers count selected messages.
const digest = (value) => createHash("sha256").update(value).digest();
export function planLore(
  world,
  messages,
  names,
  { effects = {}, seed = "", n = messages.length, semantic = [], kind = "normal", context, scanFields = {}, scanNote, characterFile, characterTags = [] } = {},
) {
  const accepted = [],
    trace = [],
    next = { ...effects },
    tried = new Set(),
    taken = new Set(),
    propagated = [];
  const tavern = context != null;
  const cap = Number(world.world_info_budget_cap) || Infinity;
  const budget = tavern ? Math.min(cap, Math.round(context * (world.world_info_budget ?? 25) / 100) || 1)
    : Math.min(8000, Number(world.token_budget) || 1500);
  let remaining = Number(world.token_budget) || budget;
  let overflow = false;
  const recursion = world.recursive_scanning ?? world.world_info_recursive ?? true;
  const passes = Number(world.world_info_max_recursion_steps) || (tavern ? Object.keys(world.entries || {}).length + messages.length + 1 : 4);
  const roll = (key) => digest(seed + ":" + key).readUInt32BE() / 4294967296;
  const rows = Object.values(world?.entries || {}).map((e, i) => ({
    e: { ...e, ...parseDecorators(e.content) },
    id: digest(JSON.stringify([world.version, e.uid ?? i, e.content, e.key, e.group, e.sticky, e.cooldown]))
      .toString("hex")
      .slice(0, 20),
  }));
  const delayed = [...new Set(rows.map(({ e }) => Number(e.delayUntilRecursion) || 0).filter(Boolean))].sort((a, b) => a - b);
  let delayLevel = delayed.shift() ?? 0;
  let extraDepth = 0;
  let phase = "initial";
  const minActivations = world.world_info_max_recursion_steps ? 0 : Number(world.world_info_min_activations) || 0;
  const minDepthLimit = Number(world.world_info_min_activations_depth_max) || messages.length;
  for (let step = 0; step < passes && step <= 1000; step++) {
    const candidates = [];
    for (const { e, id } of rows) {
      if (
        tried.has(id) ||
        e.disable ||
        !e.content ||
        n < Number(e.delay || 0) ||
        filtersCharacter(e, characterFile, characterTags)
      )
        continue;
      if (e.triggers?.length && !e.triggers.includes(kind)) continue;
      const sticky = n < effects[id]?.stickyEnd;
      if (!sticky && (n < effects[id]?.cooldownEnd ||
        (e.delayUntilRecursion && (phase !== "recursion" || Number(e.delayUntilRecursion) > delayLevel)) ||
        (phase === "recursion" && recursion && e.excludeRecursion))) continue;
      const forced = e.decorators.includes("@@activate");
      if (!forced && e.decorators.includes("@@dont_activate")) continue;
      const groups = String(e.group || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (groups.some((g) => taken.has(g))) continue;
      const depth = Math.max(0, Math.min(1000, e.scanDepth ?? ((world.scan_depth ?? world.world_info_depth ?? 2) + extraDepth)));
      const extra = Object.entries(scanFields).filter(([key, value]) => e[key] && value).map(([, value]) => value);
      const source = depth ? "\x01" + [
        ...messages.slice(-depth).reverse().map(text => text.trim()),
        ...extra, ...(scanNote ? [scanNote] : []), ...(phase === "expand" ? [] : propagated),
      ].join("\n\x01") : "";
      const match = (k) => matchKeys(source, macros(k, names).trim(), e, world);
      const hits = (e.key || []).filter(match);
      const second = e.keysecondary || [],
        score = second.filter(match).length;
      const byMeaning = e.vectorized && semantic.includes(e.uid);
      if (!sticky && !e.constant && !forced) {
        if (!hits.length && !byMeaning) continue;
        if (
          e.selective &&
          second.length &&
          ![score > 0, score < second.length, score === 0, score === second.length][e.selectiveLogic ?? 0]
        )
          continue;
      }
      const reason = sticky
        ? "持续"
        : e.constant
          ? "常驻"
          : forced ? "强制启用"
          : byMeaning ? "按意思"
            : (phase === "recursion" ? "递归 · " : "关键词 · ") + hits.join("、");
      candidates.push({
        e,
        id,
        groups,
        reason,
        sticky,
        score: hits.length + ([0, 3].includes(e.selectiveLogic) ? score : 0),
      });
    }
    const rank = (a, b) =>
      Number(b.sticky) - Number(a.sticky) || (b.e.order || 0) - (a.e.order || 0);
    candidates.sort(rank);
    const winners = new Set(candidates.filter((c) => !c.groups.length));
    const occupied = new Set(taken);
    for (const g of [...new Set(candidates.flatMap((c) => c.groups))].sort()) {
      if (occupied.has(g)) continue;
      let pool = candidates.filter((c) => c.groups.includes(g) && !c.groups.some((k) => occupied.has(k)));
      if (!pool.length) continue;
      if (pool.some((c) => c.sticky)) pool = pool.filter((c) => c.sticky);
      if (world.world_info_use_group_scoring || pool.some((c) => c.e.useGroupScoring)) {
        const top = Math.max(...pool.map((c) => c.score));
        pool = pool.filter((c) => c.score === top);
      }
      const weight = (c) => Math.max(0, c.e.groupWeight ?? 100);
      let r = roll(g) * pool.reduce((s, c) => s + weight(c), 0);
      const win = pool.find((c) => c.e.groupOverride) || pool.find((c) => (r -= weight(c)) < 0) || pool[0];
      winners.add(win);
      win.groups.forEach((k) => occupied.add(k));
    }
    let more = false;
    for (const c of candidates) {
      const { e, id, groups, reason, sticky } = c;
      tried.add(id);
      if (!winners.has(c) || (!sticky && e.useProbability !== false && roll(id) * 100 >= (e.probability ?? 100)))
        continue;
      const content = macros(e.content, names);
      const tokens = estTokens(content);
      if (!e.ignoreBudget && (overflow || (tavern ? tokens >= remaining : tokens > remaining))) {
        if (tavern) overflow = true;
        continue;
      }
      remaining -= tokens;
      accepted.push(tavern ? { ...e, content } : e);
      groups.forEach((g) => taken.add(g));
      trace.push({
        uid: e.uid,
        title: e.comment || e.key?.[0] || "常驻",
        reason: reason + (groups.length ? " · 互斥组 " + groups.join(",") : ""),
        tokens,
      });
      if (!sticky)
        next[id] = {
          startN: n,
          stickyEnd: n + Number(e.sticky || 0),
          cooldownEnd: n + Number(e.sticky || 0) + Number(e.cooldown || 0),
        };
      if (!e.preventRecursion) {
        propagated.push(content);
        more = true;
      }
    }
    if (recursion && !overflow && (more || (phase === "expand" && propagated.length))) {
      phase = "recursion";
    } else if (!overflow && accepted.length < minActivations &&
      (world.scan_depth ?? world.world_info_depth ?? 2) + extraDepth <= Math.min(minDepthLimit, messages.length)) {
      phase = "expand";
      extraDepth++;
    } else if (!overflow && delayed.length) {
      phase = "recursion";
      delayLevel = delayed.shift();
    } else break;
  }
  return { accepted, trace, effects: next };
}
// PromptManager.getPromptCollection, global dummy character (100001).
export function promptCollection(preset, names) {
  const order = preset?.prompt_order?.find((group) => group.character_id === 100001)?.order;
  const collection = new Map();
  for (const entry of order || []) {
    const prompt = preset.prompts?.find((item) => item.identifier === entry.identifier);
    if (entry.enabled && !collection.has(entry.identifier)) {
      collection.set(entry.identifier, entry.enabled ? macros(prompt?.content, names) : "");
    }
  }
  return { collection, enabled: (id) => !order || collection.has(id) };
}

export function extensions(settings, names, messages, userCount) {
  const { world, note = {}, regex } = settings;
  const positions = Array.from({ length: 7 }, () => []);
  const outlets = Object.create(null);
  const injections = [];
  const inject = (content, depth, role, asMessage = false) => injections.unshift({
    depth: depth ?? 4, role: role ?? 0, content,
    ...(asMessage && { promptRole: ["system", "user", "assistant"][role] || "system" }),
  });
  const plan = planLore(world || {}, messages, names, settings.scan);
  if (settings.report) Object.assign(settings.report, { trace: plan.trace, effects: plan.effects });
  const entries = [...plan.accepted].sort((a, b) => (b.order || 0) - (a.order || 0));
  for (const entry of entries) {
    const content = regexText(entry.content, regex, 5, names, {
      isPrompt: true,
      depth: entry.position === 4 ? entry.depth ?? 4 : null,
    });
    if (!content) continue;
    if (entry.position === 4) inject(content, entry.depth, entry.role, world?.tavern);
    else if (entry.position === 7) {
      if (entry.outletName) (outlets[entry.outletName] ??= []).push(macros(content, names));
    } else positions[entry.position ?? 0]?.unshift(content);
  }
  const order = settings.preset?.prompt_order?.find(g => g.character_id === 100001)?.order || [];
  for (const entry of order) {
    const p = settings.preset.prompts?.find(item => item.identifier === entry.identifier);
    if (!settings.tavernPrompt && entry.enabled && p?.injection_position === 1 && !p.marker &&
        (!p.injection_trigger?.length || p.injection_trigger.includes(settings.scan?.kind)))
      injections.unshift({ content: p.content, depth: p.injection_depth ?? 4,
        promptRole: ["user", "assistant"].includes(p.role) ? p.role : "system" });
  }
  // authors-note.js setFloatingPrompt counts user messages, never swipes.
  const interval = note.note_interval ?? 1;
  const active = interval === 1 || (userCount > 0 && interval > 0 && userCount % interval === 0);
  const author = active ? [...positions[2], note.note_prompt, ...positions[3]].filter(Boolean).join("\n") : "";
  if (author && (note.note_position ?? 1) === 1) inject(author, note.note_depth, note.note_role);
  const expand = (text) => macros(text, names, outlets);
  return {
    positions: positions.map((group) => group.map(expand).join("\n")),
    before: note.note_position === 2 ? expand(author) : "",
    after: note.note_position === 0 ? expand(author) : "",
    injections: injections.map((item) => ({ ...item, content: expand(item.content) })),
    expand,
    outlets,
  };
}
