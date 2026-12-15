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

// Chat-only markers (voice notes, photos) never belong in story prose.
export function stripChatMarkers(text: string) {
  return text.replace(/^[ \t]*\[(?:语音条|语音|图片|照片|表情|表情包|视频)[：:][^\]\n]*\][ \t]*\n?/gm, "")
    .replace(/\[(?:语音条|语音|图片|照片|表情|表情包|视频)[：:][^\]\n]*\]/g, "");
}

export function tavernHTML(text: string, character = "") {
  // Format before pagination so a page break cannot split the marker.
  const translated = stripChatMarkers(text)
    .replace(/\[\[(?:t(?:r)?)?$/i, "")
    .replace(/\[\[tr[:：]([\s\S]*?)(?:\]\]|\]?$)/gi, (_, body: string) =>
      body.trim() ? '<small class="of-translation">' + body.trim().replace(/\s*\n\s*/g, " ") + "</small>" : "");
  const fixed = fixMarkdown(translated)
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
  for (const node of fragment.querySelectorAll("style, pre, .of-translation, details:not([open])")) node.remove();
  for (const node of fragment.querySelectorAll("br, p, li, div")) node.after(document.createTextNode("\n"));
  return fragment.textContent || "";
}

// Paginate the sanitized tree. Inline formatting can span pages, while
// disclosures and tables stay intact and can be opened or scrolled in place.
export function tavernPages(text: string, character: string | undefined, limit: number) {
  const fragment = tavernFragment(text, character);
  const styles = Array.from(fragment.querySelectorAll("style"));
  styles.forEach(node => node.remove());
  const pages: string[] = [];
  const page = document.createElement("div");
  let remaining = limit;
  function flush() {
    if (!page.hasChildNodes()) return;
    for (const style of styles) page.append(style.cloneNode(true));
    pages.push(page.innerHTML);
    page.replaceChildren();
    remaining = limit;
  }

  const atomic = "details, pre, table, hr, [hidden]";
  const sentenceEnd = /[。！？!?]/u;
  const closers = /[」』”"’）)\]】…~～]/u;
  const consume = (node: Node, parents: HTMLElement[]) => {
    const mount = (child: Node) => {
      let branch: HTMLElement = page;
      for (const parent of parents) {
        const last = branch.lastElementChild as HTMLElement | null;
        if (last && last === copies.get(parent)) branch = last;
        else {
          const copy = parent.cloneNode(false) as HTMLElement;
          branch.append(copy);
          copies.set(parent, copy);
          branch = copy;
        }
      }
      branch.append(child);
    };
    if (node instanceof HTMLElement && !node.matches(atomic) && node.hasChildNodes()) {
      for (const child of Array.from(node.childNodes)) consume(child, [...parents, node]);
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const chars = Array.from(node.textContent || "");
      while (chars.length) {
        if (!remaining) flush();
        let count = Math.min(remaining, chars.length);
        if (count < chars.length) {
          // Only break after a whole sentence, never in the middle of one.
          const end = chars.slice(0, count).findLastIndex(char => sentenceEnd.test(char));
          if (end >= 0) count = end + 1;
          else if (page.hasChildNodes()) { flush(); continue; }
          else {
            const next = chars.findIndex((char, i) => i >= count && sentenceEnd.test(char));
            count = next >= 0 ? next + 1 : chars.length;
          }
          while (count < chars.length && closers.test(chars[count])) count++;
        }
        mount(document.createTextNode(chars.splice(0, count).join("")));
        remaining = Math.max(0, remaining - count);
        if (chars.length) flush();
      }
    } else if (node instanceof HTMLElement) {
      const label = node.matches("details:not([open])") ? node.querySelector("summary")?.textContent : node.textContent;
      const size = node.hidden ? 0 : Math.max(1, Math.min(limit, Array.from(label || "").length));
      if (size > remaining) flush();
      mount(node.cloneNode(true));
      remaining -= size;
    }
  };
  const copies = new WeakMap<HTMLElement, HTMLElement>();
  for (const node of Array.from(fragment.childNodes)) {
    if (!node.textContent?.trim() && node.nodeType === Node.TEXT_NODE) continue;
    // A paragraph that fits on a page starts on a fresh page instead of being split.
    const size = Array.from(node.textContent || "").length;
    if (size > remaining && size <= limit) flush();
    consume(node, []);
    // Account for margins and the line break between top-level blocks.
    remaining = Math.max(0, remaining - 4);
  }
  flush();
  return pages;
}

export function TavernMessage({ text, character, className, pageHTML, onAdvance }: {
  text: string; character?: string; className?: string; pageHTML?: string; onAdvance?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot || element.attachShadow({ mode: "open" });
    const base = document.createElement("style");
    base.textContent = ".of-translation{display:block;color:#929195;font-size:.82em;line-height:1.65;text-indent:0;margin-top:2px}q::before,q::after{content:none}summary{cursor:pointer}pre{white-space:pre-wrap}table{max-width:100%}p:first-child{margin-top:0}p:last-child{margin-bottom:0}";
    const content = document.createElement("div");
    content.className = "mes_text";
    if (pageHTML === undefined) content.append(tavernFragment(text, character));
    else content.innerHTML = pageHTML; // Produced by tavernPages from the sanitized tree.

    root.replaceChildren(base, content);
  }, [text, character, pageHTML]);
  return <div className={className ? "of-tavern-message " + className : "of-tavern-message"} ref={host}
    onClick={onAdvance && (event => {
      if (event.nativeEvent.composedPath().some(node => node instanceof HTMLElement && node.matches("details, a"))) return;
      onAdvance();
    })} />;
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

  const submit = useRef<(lines: DisplayInput[]) => void>();
  useEffect(() => {
    if (!enabled || !rules.length) return;
    let worker: Worker | undefined;
    let timer: number;
    let queued: DisplayInput[] | undefined;
    let working = false;
    function sendNext() {
      if (working || !queued) return;
      const batch = queued;
      queued = undefined;
      worker ??= new Worker(new URL("./tavern-display.worker.ts", import.meta.url));
      working = true;

      function fail(message: string) {
        window.clearTimeout(timer);
        worker?.terminate();
        worker = undefined;
        working = false;
        warn(message);
        sendNext();
      }
      timer = window.setTimeout(() => fail("这段的显示正则运行超时"), 1500);
      worker.onmessage = ({ data }: MessageEvent<string[]>) => {
        window.clearTimeout(timer);
        working = false;
        setResult({ inputs: batch, text: data, rules, char, user });
        sendNext();
      };
      worker.onerror = () => fail("这段的显示正则无法运行");
      worker.postMessage({ lines: batch, rules, names: { char, user } });
    }
    submit.current = next => {
      queued = next;
      sendNext();
    };
    return () => {
      window.clearTimeout(timer);
      worker?.terminate();
      submit.current = undefined;
    };
  }, [enabled, rules, char, user, warn]);
  useEffect(() => {
    submit.current?.(inputs);
  }, [inputs, enabled, rules, char, user, warn]);

  return useMemo(() => {
    if (!enabled) return lines;
    const value = (index: number) => {
      const input = inputs[index], previous = result?.inputs[index];
      const line = lines[Math.floor(index / 2)];
      const matches = result?.rules === rules && result.char === char && result.user === user &&
        previous && previous.depth === input.depth && previous.placement === input.placement &&
        (previous.text === input.text || (line.transient && input.text.startsWith(previous.text)));
      if (matches) return result.text[index];
      if (!rules.length) return input.text;
      return index % 2 ? line.thought || "" : line.transient ? "" : line.text;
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
