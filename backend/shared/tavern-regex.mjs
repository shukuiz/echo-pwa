// SillyTavern 82b64a4, public/scripts/utils.js and extensions/regex/engine.js.
// AGPL-3.0, see LICENSE-SillyTavern. Callers execute user patterns in workers.
export function regexFromString(input) {
  try {
    const m = input.match(/(\/?)(.+)\1([a-z]*)/i);
    if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(m[3])) return RegExp(input);
    return new RegExp(m[2], m[3]);
  } catch {
    return undefined;
  }
}

export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const escapes = { "\n": "\\n", "\r": "\\r", "\t": "\\t", "\v": "\\v", "\f": "\\f", "\0": "\\0" };
const escapeMacro = (text) => text.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (c) => escapes[c] || "\\" + c);

export function macros(value, names, outlets = {}, transform = (text) => text) {
  return String(value ?? "")
    .replace(/<(user|bot|char|charifnotgroup|group)>/gi, (_, key) => transform(String(names[key.toLowerCase() === "user" ? "user" : "char"] ?? "")))
    .replace(/{{\/\/[\s\S]*?}}/g, "")
    .replace(/(?:\r?\n)*{{trim}}(?:\r?\n)*/gi, "")
    .replace(/{{(setvar|getvar)::([^}:]+)(?:::([^}]*))?}}/gi, (_, op, key, val) => {
      const vars = names.variables;
      if (op.toLowerCase() === "getvar") return transform(String(vars && Object.hasOwn(vars, key.trim()) ? vars[key.trim()] : ""));
      if (vars) Object.defineProperty(vars, key.trim(), { value: val ?? "", writable: true, enumerable: true, configurable: true });
      return "";
    })
    .replace(/{{\s*(outlet::([^}]+)|[\w]+)\s*}}/gi, (all, key, outlet) => {
      const id = key.toLowerCase();
      if (outlet) return transform(Object.hasOwn(outlets, outlet.trim()) ? outlets[outlet.trim()].join("\n") : "");
      if (id === "newline" || id === "noop" || id === "original") return transform(id === "newline" ? "\n" : String(names[id] ?? ""));
      return Object.hasOwn(names, id) && typeof names[id] !== "object" ? transform(String(names[id] ?? "")) : all;
    })
    .replace(/{{roll[ : ]([^}]+)}}/gi, (_, input) => {
      const formula = input.trim();
      const parts = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(/^\d+$/.test(formula) ? "1d" + formula : formula);
      if (!parts) return "";
      const count = Number(parts[1] || 1), sides = Number(parts[2]);
      if (count > 1000 || !Number.isSafeInteger(sides) || sides < 1) return "";
      let total = Number(parts[3] || 0);
      for (let i = 0; i < count; i++) total += 1 + Math.floor(Math.random() * sides);
      return transform(String(total));
    })
    .replace(/{{random\s?::?([^}]+)}}/gi, (_, input) => {
      const list = input.includes("::") ? input.split("::") : input.split(/(?<!\\),/).map(s => s.trim().replaceAll("\\,", ","));
      return transform(list[Math.floor(Math.random() * list.length)]);
    });
}

export function regexText(raw, scripts, placement, names, { isMarkdown, isPrompt, isEdit, depth } = {}) {
  if (typeof raw !== "string") return "";
  for (const script of (Array.isArray(scripts) ? scripts : [scripts]).slice(0, 64)) {
    if (!raw || raw.length > 128000 || !script?.findRegex || script.disabled || !script.placement?.includes(placement)) continue;
    if (!((script.markdownOnly && isMarkdown) || (script.promptOnly && isPrompt) ||
        (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt))) continue;
    if (isEdit && !script.runOnEdit) continue;
    if (typeof depth === "number") {
      if (script.minDepth != null && script.minDepth >= -1 && depth < script.minDepth) continue;
      if (script.maxDepth != null && script.maxDepth >= 0 && depth > script.maxDepth) continue;
    }
    const mode = Number(script.substituteRegex);
    const find = mode === 1 || mode === 2
      ? macros(script.findRegex, names, {}, mode === 2 ? escapeMacro : undefined)
      : script.findRegex;
    const pattern = regexFromString(find);
    if (!pattern) continue;
    let size = 0;
    try {
      raw = raw.replace(pattern, (...args) => {
        const replacement = (script.replaceString || "").replace(/{{match}}/gi, "$0");
        const grouped = replacement.replaceAll(/\$(\d+)|\$<([^>]+)>/g, (_, num, groupName) => {
          const groups = args.at(-1);
          let match = num ? args[Number(num)] : typeof groups === "object" && Object.hasOwn(groups, groupName) ? groups[groupName] : "";
          if (typeof match !== "string" || !match) return "";
          for (const trim of script.trimStrings || []) match = match.replaceAll(macros(trim, names), "");
          return match;
        });
        const result = macros(grouped, names);
        size += result.length;
        if (size > 256000) throw new RangeError("regex output limit");
        return result;
      });
    } catch {
      // Keep the last valid result if a replacement expands beyond the output limit.
    }
  }
  return raw;
}

export function displayBatch(lines, scripts, names) {
  const env = {
    ...names,
    lastmessage: lines.findLast(line => line.placement !== 6)?.text || "",
    lastusermessage: lines.findLast(line => line.placement === 1)?.text || "",
    lastcharmessage: lines.findLast(line => line.placement === 2)?.text || "",
  };
  return lines.map(({ text, placement, depth, isEdit }) =>
    regexText(text, scripts, placement, env, { isMarkdown: true, depth, isEdit }));
}
