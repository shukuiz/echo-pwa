import { stripAffectTags } from "./affect/tags.js";

// Keep first-seen order even when tools run in parallel or finish out of order.
export function updateStep(steps, event) {
  const old = steps.find(step => step.id === event.id);
  if (old) Object.assign(old, event);
  else if (event.id.startsWith("client-")) {
    const index = steps.findIndex(step => step.kind === "sources" ||
      (step.id.startsWith("client-") && Number(step.id.slice(7)) > Number(event.id.slice(7))));
    steps.splice(index < 0 ? steps.length : index, 0, { ...event });
  } else steps.push({ ...event });
}

export function codexToolKind(item) {
  switch (item.type) {
    case "reasoning": return "thinking";
    case "webSearch": return "search";
    case "commandExecution": return "command";
    case "fileChange": return "file_change";
    case "mcpToolCall":
    case "dynamicToolCall": {
      const name = item.tool || "";
      if (/recall|retriev|search_mem|memory_search/.test(name)) return "recall";
      if (/remember|save_mem|write_mem|write_scene|add_mem|memory_(add|write|save)/.test(name)) return "remember";
      if (/web.?search|search_web/.test(name)) return "search";
      if (name === "write_letter") return "write_letter";
      if (name === "send_file") return "file";
      if (name === "screenshot") return "shot";
      if (name === "send_voice") return "voice";
      if (item.server === "serein") return "recall";
      return "tool";
    }
    default: return null;
  }
}

const short = value => typeof value === "string" ? stripAffectTags(value).slice(0, 240) : "";
export function codexToolArgs(item) {
  const args = item.arguments || {};
  const query = short(item.query || item.action?.query || item.action?.queries?.[0] || item.action?.url || args.query || args.keyword);
  const kind = codexToolKind(item);
  const name = short(args.title || args.name || (kind === "remember" ? args.scene || args.text : item.tool || item.command));
  return { ...(query ? { query } : {}), ...(name ? { name } : {}) };
}

export function codexToolResult(item) {
  const result = item.result;
  const error = item.error?.message || item.error || (item.result?.isError ? "工具返回错误" : "") ||
    (item.success === false || ["failed", "declined", "interrupted"].includes(item.status) || item.exitCode > 0
      ? "工具没有完成" : "");
  const content = Array.isArray(result?.content) ? result.content.flatMap(entry => {
    if (entry?.type !== "text" || typeof entry.text !== "string") return [];
    try { return [JSON.parse(entry.text)]; } catch { return [entry.text]; }
  }) : [];
  if (item.type === "webSearch" && item.action?.url) content.push({ url: item.action.url });
  const data = result?.structuredContent ?? (content.length === 1 ? content[0] : content.length ? content : undefined);
  const list = Array.isArray(data) ? data : data?.memories ?? data?.results ?? data?.items ?? (data?.url ? [data] : undefined);
  const items = Array.isArray(list) ? list.slice(0, 12).flatMap(entry => {
    if (typeof entry === "string") return [{ content: stripAffectTags(entry).slice(0, 800) }];
    if (!entry || typeof entry !== "object") return [];
    return [{ title: short(entry.title || entry.name), url: typeof entry.url === "string" ? entry.url.slice(0, 2048) : undefined,
      content: stripAffectTags(String(entry.content || entry.text || entry.snippet || "")).slice(0, 800) }];
  }) : [];
  return {
    error: error ? stripAffectTags(String(error)).slice(0, 500) : undefined,
    ...(Array.isArray(list) ? { items } : {}),
    ...(typeof data === "string" ? { text: stripAffectTags(data).slice(0, 2500) } : {}),
    ...(typeof data?.count === "number" ? { count: data.count } : {}),
  };
}

export function usedSearchSources(steps, reply) {
  const text = reply.toLowerCase();
  const sources = new Map();
  for (const step of steps) {
    if (step.kind !== "search" || step.status !== "done") continue;
    for (const { url, title } of step.detail?.items || []) {
      try {
        const link = new URL(url);
        if (!["https:", "http:"].includes(link.protocol)) continue;
        const host = link.hostname.replace(/^www\./, "");
        if (text.includes(url.toLowerCase()) || text.includes(host) || (title && text.includes(title.toLowerCase()))) {
          if (!sources.has(link.href)) sources.set(link.href, { url: link.href, title });
        }
      } catch {}
    }
  }
  // Codex's native search reports the query or visited page. Its result URLs are
  // only exposed when the final answer cites them.
  if (steps.some(step => step.kind === "search" && step.status === "done" && step.id.startsWith("codex-"))) {
    for (const match of reply.matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g)) {
      const [, title, url] = match;
      try {
        const href = new URL(url).href;
        if (!sources.has(href)) sources.set(href, { url: href, title });
      } catch {}
    }
  }
  return [...sources.values()];
}
