import { parse } from "postcss";
import { declarations, scopedCss } from "./scoped-css";
import type { InnerVoiceStyle } from "./inner-voice-style";

export const scopeInnerVoiceCss = (css: string) => scopedCss(css, "inner-voice");

function inlineStyle(value: string) {
  try {
    const root = parse(`x{${value}}`, { map: false });
    return root.nodes.length === 1 && root.first?.type === "rule" ? declarations(root.first) : "";
  } catch { return ""; }
}

const TAGS = new Set("a abbr article aside b blockquote br caption cite code dd del div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img li main mark ol p pre q s section small span strong sub sup table tbody td th thead time tr u ul".split(" "));
const VOID_TAGS = new Set(["br", "hr", "img"]);
const TEXT_ATTRIBUTES = new Set(["class", "title", "aria-label", "alt", "width", "height", "colspan", "rowspan", "datetime"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]!));

function safeUrl(value: string, link: boolean) {
  const url = value.trim();
  if (!url || /[\u0000-\u001f\u007f]/.test(url)) return "";
  try {
    const { protocol } = new URL(url, "https://echo.invalid/");
    if (protocol === "http:" || protocol === "https:" || (link && ["mailto:", "tel:"].includes(protocol))) return url;
  } catch {}
  return "";
}

function attributes(element: Element) {
  return Array.from(element.attributes, ({ name, value }) => {
    let safe = "";
    if (TEXT_ATTRIBUTES.has(name)) safe = value;
    else if (name === "style") safe = inlineStyle(value);
    else if (name === "href" && element.localName === "a") safe = safeUrl(value, true);
    else if (name === "src" && element.localName === "img") safe = safeUrl(value, false);
    return safe ? ` ${name}="${escapeHtml(safe)}"` : "";
  }).join("");
}

type Slot = "{{content}}" | "{{name}}" | "{{time}}";
type PaperValues = { text: string; name: string; time: string };

export function compileInnerVoiceTemplate(fragment: ParentNode) {
  const parts: (string | { slot: Slot })[] = [];
  const styles: string[] = [];
  let hasContent = false;
  function visit(node: Node) {
    if (node.nodeType === 3) {
      for (const part of (node.textContent ?? "").split(/(\{\{(?:content|name|time)\}\})/g)) {
        if (part === "{{content}}" || part === "{{name}}" || part === "{{time}}") {
          parts.push({ slot: part });
          hasContent ||= part === "{{content}}";
        } else parts.push(escapeHtml(part));
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.namespaceURI !== HTML_NS) return;
    const tag = element.localName;
    if (tag === "style") { styles.push(scopeInnerVoiceCss(node.textContent ?? "")); return; }
    if (!TAGS.has(tag)) return;
    parts.push(`<${tag}${attributes(element)}>`);
    if (VOID_TAGS.has(tag)) return;
    element.childNodes.forEach(visit);
    parts.push(`</${tag}>`);
  }
  fragment.childNodes.forEach(visit);
  if (!hasContent) return;
  const css = styles.filter(Boolean).join("\n");
  return {
    css,
    source: (css ? `<style>\n${css}\n</style>\n` : "") +
      parts.map((part) => typeof part === "string" ? part : part.slot).join(""),
    render({ text, name, time }: PaperValues) {
      const content = text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n(?:[ \t]*\n)*/).map((p) =>
        `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
      const slots = { "{{content}}": content, "{{name}}": escapeHtml(name), "{{time}}": escapeHtml(time) };
      return parts.map((part) => typeof part === "string" ? part : slots[part.slot]).join("");
    },
  };
}

type CompiledStyle = { css: string; template?: ReturnType<typeof compileInnerVoiceTemplate> };
const cache = new WeakMap<InnerVoiceStyle, CompiledStyle>();

export function compileInnerVoiceStyle(style: InnerVoiceStyle): CompiledStyle {
  const existing = cache.get(style);
  if (existing) return existing;
  let template: CompiledStyle["template"];
  if (style.html.trim() && typeof document !== "undefined") {
    try {
      const source = document.createElement("template");
      source.innerHTML = style.html;
      template = compileInnerVoiceTemplate(source.content);
    } catch {} // 过深或损坏的模板保留原纸条。
  }
  const compiled = { css: [template?.css, scopeInnerVoiceCss(style.css)].filter(Boolean).join("\n"), template };
  cache.set(style, compiled);
  return compiled;
}
