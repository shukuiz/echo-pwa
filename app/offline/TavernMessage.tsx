import { useEffect, useMemo, useRef, useState } from "react";
import Showdown from "showdown";
import DOMPurify from "dompurify";
import type { Line } from "./presentation";
import type { Settings } from "./settings";
import type { DisplayInput, Names } from "../../backend/shared/tavern-regex.mjs";

// SillyTavern 82b64a4 public/script.js messageFormatting and Showdown settings
// (AGPL-3.0, backend/src/offline/LICENSE-SillyTavern).
const converter = new Showdown.Converter({
  emoji: true, literalMidWordUnderscores: true, parseImgDimensions: true,
  tables: true, underline: true, simpleLineBreaks: true, strikethrough: true,
  disableForced4SpacesIndentedSublists: true,
  extensions: [{
    type: "output",
    regex: /(<code(?:\s+[^>]*)?>[\s\S]*?<\/code>|<style(?:\s+[^>]*)?>[\s\S]*?<\/style>)|\b(?<!_)_(?!_)(.*?)(?<!_)_(?!_)\b/gi,
    replace: (match: string, tag: string, italic: string) => tag ? match : "<em>" + italic + "</em>",
  }],
});
const quotations = /<style>[\s\S]*?<\/style>|\x60\x60\x60[\s\S]*?\x60\x60\x60|~~~[\s\S]*?~~~|\x60\x60[\s\S]*?\x60\x60|\x60[\s\S]*?\x60|(".*?"|“.*?”|«.*?»|「.*?」|『.*?』|＂.*?＂)/gim;

function fixMarkdown(source: string) {
  return source.replace(/([*_]{1,2})([\s\S]*?)\1/gm, match => match.replace(
    /(\*|_)([\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+)|([\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+)(\*|_)/g, "$1$4",
  )).split("\n").map(line => {
    for (const char of ['*', '"']) if ((line.split(char).length - 1) % 2) line = line.trimEnd() + char;
    return line;
  }).join("\n");
}

function safeDeclarations(css: CSSStyleDeclaration) {
  for (const property of Array.from(css)) {
    const value = css.getPropertyValue(property);
    if (/\\|url\s*\(|(?:image-set|image|src|attr)\s*\(/i.test(value)) css.removeProperty(property);
  }
}

function scopedStyles(source: string): string {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(source);
    return Array.from(sheet.cssRules).flatMap(rule => {
      if (!(rule instanceof CSSStyleRule) || /\\|:host|::slotted/i.test(rule.selectorText)) return [];
      safeDeclarations(rule.style);
      return [rule.cssText];
    }).join("\n");
  } catch {
    return "";
  }
}

export function tavernHTML(text: string, character = "") {
  const fixed = fixMarkdown(text)
    .replace(/<([^>]+)>/g, (_, contents) => "<" + contents.replaceAll('"', "\ufffe") + ">")
    .replace(quotations, (match, quote) => quote ? "<q>" + quote + "</q>" : match)
    .replaceAll("\ufffe", '"')
    .replaceAll("\\begin{align*}", "$$").replaceAll("\\end{align*}", "$$");
  let html = converter.makeHtml(fixed).trim()
    .replace(/<code(.*)>[\s\S]*?<\/code>/g, match => match.replaceAll("&amp;", "&"));
  if (character) html = html.replace(new RegExp("(^|\n)" + character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":", "g"), "$1");
  return html.replace(/<style>([\s\S]+?)<\/style>/gim, (_, css) => "<custom-style>" + encodeURIComponent(css) + "</custom-style>");
}

export function tavernFragment(text: string, character = "") {
  const html = tavernHTML(text, character);
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
    ADD_TAGS: ["custom-style"],
    FORBID_TAGS: ["style", "audio", "video", "source", "img", "form", "input", "button", "textarea", "select", "iframe"],
    FORBID_ATTR: ["src", "srcset", "poster", "ping", "is", "slot", "popover", "id", "name"],
    ALLOW_DATA_ATTR: false,
  }) ?? document.createDocumentFragment();
  for (const style of fragment.querySelectorAll("custom-style")) {
    const tag = document.createElement("style");
    try { tag.textContent = scopedStyles(decodeURIComponent(style.textContent || "")); } catch {}
    style.replaceWith(tag);
  }
  for (const node of fragment.querySelectorAll<HTMLElement>("[style]")) safeDeclarations(node.style);
  for (const link of fragment.querySelectorAll("a[href]")) {
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }
  return fragment;
}

export function tavernSpeech(text: string, character?: string) {
  const fragment = tavernFragment(text, character);
  for (const node of fragment.querySelectorAll("style, pre, details:not([open])")) node.remove();
  for (const node of fragment.querySelectorAll("br, p, li, div")) node.after(document.createTextNode("\n"));
  return fragment.textContent || "";
}

export function TavernMessage({ text, character, className }: { text: string; character?: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot || element.attachShadow({ mode: "open" });
    const base = document.createElement("style");
    base.textContent = "q::before,q::after{content:none}summary{cursor:pointer}pre{white-space:pre-wrap}table{max-width:100%}p:first-child{margin-top:0}p:last-child{margin-bottom:0}";
    const content = document.createElement("div");
    content.className = "mes_text";
    content.append(tavernFragment(text, character));
    root.replaceChildren(base, content);
  }, [text, character]);
  return <div className={className ? "of-tavern-message " + className : "of-tavern-message"} ref={host} />;
}

export function useTavernLines(lines: Line[], settings: Settings, names: Names, warn: (text: string) => void): Line[] {
  const rules = useMemo(() => [settings.regex, ...settings.rules].filter(rule => !rule.disabled && rule.markdownOnly && rule.findRegex),
    [settings.regex, settings.rules]);
  const { char, user } = names;
  const enabled = settings.customPreset || rules.length > 0;
  const inputs = useMemo<DisplayInput[]>(() => lines.flatMap((line, i) => {
    const depth = line.transient ? undefined : lines.length - i - 1;
    return [
      { text: line.original ?? line.text, placement: line.speaker === "你" ? 1 : 2, depth },
      { text: line.thought || "", placement: 6, depth },
    ];
  }), [lines]);
  const [result, setResult] = useState<{ inputs: DisplayInput[]; text: string[]; rules: Settings["rules"]; char: string; user: string }>();

  useEffect(() => {
    if (!enabled || !rules.length || !inputs.length) return;
    const worker = new Worker(new URL("./tavern-display.worker.ts", import.meta.url));
    const timer = window.setTimeout(() => {
      worker.terminate();
      warn("这段的显示正则运行超时，已显示原文");
    }, 1500);
    worker.onmessage = ({ data }: MessageEvent<string[]>) => {
      window.clearTimeout(timer);
      setResult({ inputs, text: data, rules, char, user });
      worker.terminate();
    };
    worker.onerror = () => {
      window.clearTimeout(timer);
      worker.terminate();
      warn("这段的显示正则无法运行，已显示原文");
    };
    worker.postMessage({ lines: inputs, rules, names: { char, user } });
    return () => {
      window.clearTimeout(timer);
      worker.terminate();
    };
  }, [inputs, enabled, rules, char, user, warn]);

  return useMemo(() => {
    if (!enabled) return lines;
    const value = (index: number) => {
      const input = inputs[index], previous = result?.inputs[index];
      const matches = result?.rules === rules && result.char === char && result.user === user &&
        previous?.text === input.text && previous.depth === input.depth && previous.placement === input.placement;
      return matches ? result.text[index] : input.text;
    };
    return lines.map((line, i) => ({
      ...line,
      rich: true,
      character: line.speaker === "祂" ? char : undefined,
      text: value(i * 2),
      thought: value(i * 2 + 1),
    }));
  }, [lines, enabled, rules, result, inputs, char, user]);
}
