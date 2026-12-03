import { parse, type Container } from "postcss";
import selectorParser from "postcss-selector-parser";

const GROUPS = new Set(["media", "supports"]);
const BLOCKED_PROPERTIES = new Set(["behavior", "-ms-behavior", "-moz-binding", "user-select", "-webkit-user-select"]);

function decodeCss(value: string) {
  return value.replace(/\\(?:([\da-f]{1,6})(?:\r\n|[ \t\r\n\f])?|([\s\S]))/gi, (_, hex: string | undefined, char: string) => {
    if (!hex) return /[\r\n\f]/.test(char) ? "" : char;
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
  });
}

function safeCssValue(value: string) {
  const normalized = decodeCss(value).replace(/\/\*[\s\S]*?\*\//g, "").replace(/[\u0000-\u0020\u007f]/g, "").toLowerCase();
  return !/(?:javascript|vbscript):|expression\(/.test(normalized);
}

export function declarations(container: Container, room = false) {
  return container.nodes?.flatMap((node) => {
    if (node.type !== "decl") return [];
    const property = decodeCss(node.prop).toLowerCase();
    if (!/^[-_a-z][-_a-z0-9]*$/.test(property) || BLOCKED_PROPERTIES.has(property) || !safeCssValue(node.value) || (room && !roomDeclaration(property, node.value))) return [];
    return [`${node.prop}:${node.value}${node.important ? "!important" : ""};`];
  }).join("") ?? "";
}

function scopedSelector(value: string, room: boolean) {
  return selectorParser((list) => {
    list.each((selector) => {
      let allowed = true;
      selector.walk((node) => {
        if ((room && node.type === "pseudo" && /^(?:::backdrop|::view-transition|::scroll-|:global)/i.test(node.value)) || node.type === "nesting" || (node.type === "combinator" && ![" ", ">", "+", "~"].includes(node.value.trim() || " "))) {
          allowed = false;
        }
      });
      const first = selector.first;
      if (!first || first.type === "combinator" || !allowed) { selector.remove(); return; }
      const marker = () => room
        ? selectorParser.attribute({ attribute: "data-echo-room", value: "", raws: {} })
        : selectorParser.className({ value: "iv-note" });
      const root = (room ? first.type === "attribute" && first.attribute === "data-echo-room" && !first.operator && !first.namespace
        : first.type === "class" && first.value === "iv-note") ||
        (first.type === "pseudo" && [":root", ":scope"].includes(first.value) && !first.nodes?.length);
      if (root) {
        const combinator = selector.nodes.find((node) => node.type === "combinator");
        if (combinator && ["+", "~"].includes(combinator.value.trim())) { selector.remove(); return; }
        first.replaceWith(marker());
      } else {
        selector.prepend(selectorParser.combinator({ value: " " }));
        selector.prepend(marker());
      }
    });
  }).processSync(value, { lossless: false });
}

function scopedRules(container: Container, room: boolean): string {
  return container.nodes?.flatMap((node) => {
    if (node.type === "rule") {
      const body = declarations(node, room);
      if (!body) return [];
      try {
        const selector = scopedSelector(node.selector, room);
        return selector ? [`${selector}{${body}}`] : [];
      } catch { return []; }
    }
    if (node.type === "atrule" && GROUPS.has(node.name.toLowerCase()) && node.nodes && safeCssValue(node.params) && (!room || roomDeclaration("", node.params))) {
      const body = scopedRules(node, room);
      return body ? [`@${node.name} ${node.params}{${body}}`] : [];
    }
    return [];
  }).join("\n") ?? "";
}

export function scopedCss(css: string, scope: "inner-voice" | "room") {
  try {
    return scopedRules(parse(css, { map: false }), scope === "room").replace(/<\/style/gi, "<\\/style");
  } catch { return ""; }
}

// Treat resource functions that also accept bare strings as opaque. Only url()
// has an unambiguous path that can be checked without evaluating custom CSS.
function roomDeclaration(property: string, value: string) {
  const decoded = decodeCss(value).replace(/\/\*[\s\S]*?\*\//g, "").trim();
  if (property === "position" && !/^(static|relative|absolute|sticky)$/i.test(decoded)) return false;
  if (/(?:image(?:-set)?|src|(?:-webkit-)?cross-fade|paint|attr)\s*\(/i.test(decoded)) return false;
  let safe = true;
  const rest = decoded.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s()'"]+))\s*\)/gi, (_, d, s, u) => {
    const path = String(d ?? s ?? u).trim();
    if (!path || /[\\\u0000-\u001f\u007f]/.test(path) || /^\/\//.test(path) || /^(?!data:)[a-z][a-z\d+.-]*:/i.test(path)) safe = false;
    return "";
  });
  return safe && !/url\s*\(/i.test(rest);
}
