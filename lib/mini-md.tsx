import type { ReactNode } from "react";

const HEADING = /^(#{1,3})[ \t]+(.+)$/;
const FENCE_OPEN = /^(`{3,})[^`]*$/;
const FENCE_CLOSE = /^(`{3,})[ \t]*$/;
const RULE = /^-{3,}$/;
const QUOTE = /^>[ \t]?(.*)$/;
const LIST = /^([-*]|[0-9]{1,9}\.)[ \t]+(.+)$/;
const TASK = /^\[([xX ])\](?:[ \t]+(.*))?$/;

function inline(text: string): ReactNode[] {
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > offset) nodes.push(text.slice(offset, index));
    const [, code, bold, italic] = match;
    if (code !== undefined) {
      nodes.push(<code key={index} className="rounded bg-fog px-1 py-0.5 font-mono text-[0.92em]">{code}</code>);
    } else if (bold !== undefined) {
      nodes.push(<strong key={index} className="font-semibold">{bold}</strong>);
    } else {
      nodes.push(<em key={index}>{italic}</em>);
    }
    offset = index + match[0].length;
  }
  if (offset < text.length) nodes.push(text.slice(offset));
  return nodes;
}

export function MiniMarkdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split(/\r\n?|\n/);
  let paragraph: string[] = [];
  let paragraphStart = 0;

  function flushParagraph() {
    if (!paragraph.length) return;
    blocks.push(<p key={paragraphStart} className="whitespace-pre-line">{inline(paragraph.join("\n"))}</p>);
    paragraph = [];
  }

  let i = 0;
  while (i < lines.length) {
    const start = i;
    const line = lines[i].trim();
    i++;

    if (!line) {
      flushParagraph();
      continue;
    }

    const fence = FENCE_OPEN.exec(line)?.[1];
    if (fence) {
      flushParagraph();
      const code: string[] = [];
      while (i < lines.length) {
        const closing = FENCE_CLOSE.exec(lines[i].trim())?.[1];
        if (closing && closing.length >= fence.length) {
          i++;
          break;
        }
        code.push(lines[i]);
        i++;
      }
      blocks.push(
        <pre key={start} className="max-w-full overflow-x-auto rounded-lg border border-black/10 bg-fog p-3 text-[13px] leading-5">
          <code className="font-mono">{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      const Tag = heading[1] === "#" ? "h1" : heading[1] === "##" ? "h2" : "h3";
      const size = Tag === "h1" ? "text-xl" : Tag === "h2" ? "text-lg" : "text-base";
      blocks.push(<Tag key={start} className={`${size} font-semibold leading-tight text-ink`}>{inline(heading[2])}</Tag>);
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph();
      blocks.push(<hr key={start} className="border-0 border-t border-black/10" />);
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      flushParagraph();
      const quoted = [quote[1]];
      while (i < lines.length) {
        const next = QUOTE.exec(lines[i].trim());
        if (!next) break;
        quoted.push(next[1]);
        i++;
      }
      blocks.push(
        <blockquote key={start} className="whitespace-pre-line rounded-r-lg border-l-2 border-black/10 bg-fog px-3 py-2 text-mute">
          {inline(quoted.join("\n"))}
        </blockquote>,
      );
      continue;
    }

    const firstItem = LIST.exec(line);
    if (firstItem) {
      flushParagraph();
      const ordered = firstItem[1].endsWith(".");
      const items: ReactNode[] = [];
      let item: RegExpExecArray | null = firstItem;
      let itemLine = start;

      while (item) {
        const task = ordered ? null : TASK.exec(item[2]);
        items.push(task ? (
          <li key={itemLine} className="list-none">
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={task[1].toLowerCase() === "x"} readOnly disabled className="mt-1.5 h-3.5 w-3.5 shrink-0 accent-[#d99aa8]" />
              <span className="min-w-0">{inline(task[2] ?? "")}</span>
            </label>
          </li>
        ) : <li key={itemLine}>{inline(item[2])}</li>);

        if (i >= lines.length) break;
        const next = LIST.exec(lines[i].trim());
        if (!next || next[1].endsWith(".") !== ordered) break;
        item = next;
        itemLine = i;
        i++;
      }

      blocks.push(ordered
        ? <ol key={start} start={Number.parseInt(firstItem[1], 10)} className="list-decimal space-y-1 pl-5">{items}</ol>
        : <ul key={start} className="list-disc space-y-1 pl-5">{items}</ul>);
      continue;
    }

    if (!paragraph.length) paragraphStart = start;
    paragraph.push(line);
  }

  flushParagraph();
  return <div className="min-w-0 space-y-3 break-words text-[14px] leading-[23px] text-ink">{blocks}</div>;
}
