import { RE2 } from "re2-wasm";
import { createHash } from "node:crypto";
import { estTokens } from "../usage.js";
// SillyTavern/SillyTavern 82b64a4, AGPL-3.0 (LICENSE-SillyTavern).
// Headless port for the controls in Echo's book. Pass names and scripts explicitly
// instead of reading the current browser chat, DOM and global extension settings.
export function macros(value, names, outlets = {}) {
  return String(value ?? "").replace(
    /{{\s*(char|user|scenario|persona|description|time|date|original|outlet::([^}]+))\s*}}/gi,
    (_, key, outlet) => (outlet ? outlets[outlet.trim()]?.join("\n") || "" : (names[key.toLowerCase()] ?? "")),
  );
}

// public/scripts/utils.js regexFromString
export function regexFromString(input) {
  if (typeof input !== "string" || !input || input.length > 512) return;
  try {
    const parts = /^\/(.*)\/([a-z]*)$/s.exec(input);
    const flags = parts?.[2] || "";
    if (/[^gimsu]/.test(flags)) return;
    return new RE2(parts?.[1] || input, flags.includes("u") ? flags : flags + "u");
  } catch {
    return undefined;
  }
}
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// public/scripts/extensions/regex/engine.js getRegexedString + runRegexScript
export function regexText(raw, script, placement, names, { isMarkdown, isPrompt, isEdit, depth } = {}) {
  if (Array.isArray(script))
    return script
      .slice(0, 64)
      .reduce((s, r) => regexText(s, r, placement, names, { isMarkdown, isPrompt, isEdit, depth }), raw);
  if (
    !raw ||
    raw.length > 64000 ||
    script?.substituteRegex === 1 ||
    !script?.findRegex ||
    script.disabled ||
    !script.placement?.includes(placement)
  )
    return raw;
  if (!((script.markdownOnly && isMarkdown) || (script.promptOnly && isPrompt))) return raw;
  if (isEdit && !script.runOnEdit) return raw;
  if (typeof depth === "number") {
    if (script.minDepth != null && script.minDepth >= -1 && depth < script.minDepth) return raw;
    if (script.maxDepth != null && script.maxDepth >= 0 && depth > script.maxDepth) return raw;
  }
  const find =
    script.substituteRegex === 2
      ? macros(script.findRegex, { char: escapeRegex(names.char), user: escapeRegex(names.user) })
      : script.substituteRegex === 1
        ? macros(script.findRegex, names)
        : script.findRegex;
  const regex = regexFromString(find);
  if (!regex) return raw;
  let size = 0,
    count = 0;
  try {
    return raw.replace(regex, (...args) => {
      if (++count > 1000) throw Error();

      const replacement = (script.replaceString || "").replace(/{{match}}/gi, "$0");
      const grouped = macros(replacement, names).replaceAll(/\$(\d+)|\$<([^>]+)>/g, (_, num, groupName) => {
        let match = num ? args[Number(num)] : args.at(-1)?.[groupName];
        if (typeof match !== "string") return "";
        for (const trim of script.trimStrings || []) match = match.replaceAll(macros(trim, names), "");
        return match;
      });
      if ((size += grouped.length) > 128000) throw Error();
      return grouped;
    });
  } catch {
    return raw;
  }
}

// public/scripts/world-info.js WorldInfoBuffer.matchKeys, checkWorldInfo.
// Default nonrecursive scan, 2 messages, include names, case insensitive.
function matchKeys(haystack, needle, entry) {
  if (!needle) return false;
  const literal = /^\/(.+)\/([a-z]*)$/i.exec(needle);
  if (literal) {
    try {
      return regexFromString(needle)?.test(haystack);
    } catch {
      return false;
    }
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

// Headless WorldInfoBuffer / filterByInclusionGroups. Timers count selected messages.
const digest = (value) => createHash("sha256").update(value).digest();
export function planLore(
  world,
  messages,
  names,
  { effects = {}, seed = "", n = messages.length, semantic = [], kind = "normal" } = {},
) {
  const accepted = [],
    trace = [],
    next = { ...effects },
    tried = new Set(),
    taken = new Set(),
    propagated = [];
  let remaining = Math.min(8000, Number(world?.token_budget) || 1500);
  const roll = (key) => digest(seed + ":" + key).readUInt32BE() / 4294967296;
  const rows = Object.values(world?.entries || {}).map((e, i) => ({
    e,
    id: digest(JSON.stringify([world.version, e.uid ?? i, e.content, e.key, e.group, e.sticky, e.cooldown]))
      .toString("hex")
      .slice(0, 20),
  }));
  for (let step = 0; step <= 3; step++) {
    const candidates = [];
    for (const { e, id } of rows) {
      if (
        tried.has(id) ||
        e.disable ||
        !e.content ||
        n < Number(e.delay || 0) ||
        step < Number(e.delayUntilRecursion || 0) ||
        (step && e.excludeRecursion)
      )
        continue;
      if (e.triggers?.length && !e.triggers.includes(kind)) continue;
      const sticky = n < effects[id]?.stickyEnd;
      if (!sticky && n < effects[id]?.cooldownEnd) continue;
      const groups = String(e.group || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (groups.some((g) => taken.has(g))) continue;
      const depth = e.scanDepth ?? world.scan_depth ?? 2;
      const source = [...(depth ? messages.slice(-depth) : []), ...propagated].join("\n");
      const match = (k) => matchKeys(source, macros(k, names).trim(), e);
      const hits = (e.key || []).filter(match);
      const second = e.keysecondary || [],
        score = second.filter(match).length;
      const byMeaning = e.vectorized && semantic.includes(e.uid);
      if (!sticky && !e.constant) {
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
          : byMeaning
            ? "按意思"
            : (step ? "递归 · " : "关键词 · ") + hits.join("、");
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
      Number(b.sticky) - Number(a.sticky) || (b.e.order || 0) - (a.e.order || 0) || a.id.localeCompare(b.id);
    candidates.sort(rank);
    const winners = new Set(candidates.filter((c) => !c.groups.length));
    const occupied = new Set(taken);
    for (const g of [...new Set(candidates.flatMap((c) => c.groups))].sort()) {
      if (occupied.has(g)) continue;
      let pool = candidates.filter((c) => c.groups.includes(g) && !c.groups.some((k) => occupied.has(k)));
      if (!pool.length) continue;
      if (pool.some((c) => c.sticky)) pool = pool.filter((c) => c.sticky);
      if (pool.some((c) => c.e.useGroupScoring)) {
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
      const tokens = estTokens(macros(e.content, names));
      if (tokens > remaining) continue;
      remaining -= tokens;
      accepted.push(e);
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
        propagated.push(macros(e.content, names));
        more = true;
      }
    }
    if (!more || world?.recursive_scanning === false) break;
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
  const inject = (content, depth, role) => injections.unshift({ depth: depth ?? 4, role: role ?? 0, content });
  const plan = planLore(world || {}, messages, names, settings.scan);
  if (settings.report) Object.assign(settings.report, { trace: plan.trace, effects: plan.effects });
  const entries = plan.accepted;
  for (const entry of entries) {
    const content = regexText(entry.content, regex, 5, names, {
      isPrompt: true,
      depth: entry.position === 4 ? entry.depth : null,
    });
    if (!content) continue;
    if (entry.position === 4) inject(content, entry.depth, entry.role);
    else if (entry.position === 7) {
      if (entry.outletName) (outlets[entry.outletName] ??= []).push(macros(content, names));
    } else positions[entry.position ?? 0]?.unshift(content);
  }
  const order = settings.preset?.prompt_order?.find(g => g.character_id === 100001)?.order || [];
  for (const entry of order) {
    const p = settings.preset.prompts?.find(item => item.identifier === entry.identifier);
    if (entry.enabled && p?.injection_position === 1 && !p.marker &&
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
  };
}
