import { zipEntries } from "../zip";
import { cleanVoiceText, maskVoiceMarkup, sanitizeVoiceText } from "../voice-worldbook";
import type { ReadingSegment } from "./model";

export function decodeText(input: BufferSource): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    return new TextDecoder("gb18030").decode(input);
  }
}

export async function readWorldbook(file: File): Promise<string> {
  const limit = 8 * 1024 * 1024;
  if (file.size > limit) throw new Error("语音世界书超过 8 MB");
  let text = "";
  if (/\.docx$/i.test(file.name)) {
    const [document] = await zipEntries(file, (name) => name === "word/document.xml", limit);
    if (!document) throw new Error("找不到 Word 文档正文");
    const xml = new DOMParser().parseFromString(await document.blob.text(), "application/xml");
    const namespace = xml.documentElement.namespaceURI;
    if (xml.querySelector("parsererror") || !namespace) throw new Error("Word 文档正文无法读取");
    text = Array.from(xml.getElementsByTagNameNS(namespace, "p"), (p) =>
      Array.from(p.getElementsByTagNameNS(namespace, "*"), (part) => {
        if (part.localName === "t") return part.textContent;
        if (part.localName === "tab") return "\t";
        if (part.localName === "br" || part.localName === "cr") return "\n";
        return "";
      }).join("")
    ).join("\n");
  } else if (/\.(?:txt|md)$/i.test(file.name)) {
    text = decodeText(await file.arrayBuffer());
  } else {
    throw new Error("请选择 docx、txt 或 md 文件");
  }
  const book = text.trim();
  if (!book) throw new Error("文件里没有文字");
  if (book.length > 80_000) throw new Error("语音世界书超过八万字，请选取要用的部分");
  return book;
}

export function paragraphsFromText(text: string): ReadingSegment[] {
  return text.replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n+/).flatMap((paragraph) => {
    const clean = cleanVoiceText(paragraph).trim();
    return clean ? [{ clean, spoken: sanitizeVoiceText(paragraph) }] : [];
  });
}

export function parseStory(text: string): { title: string; paragraphs: ReadingSegment[] } {
  const output = text.trim().replace(/^\x60\x60\x60[^\n]*\n|\n\x60\x60\x60$/g, "").trimStart();
  const newline = output.indexOf("\n");
  if (newline === -1) return { title: "", paragraphs: paragraphsFromText(output) };
  const heading = cleanVoiceText(output.slice(0, newline)).trim();
  const title = heading.replace(/^(?:#{1,6}\s+|标题[：:]\s*)/, "").replace(/^《(.*)》$/, "$1").trim();
  return { title, paragraphs: paragraphsFromText(output.slice(newline + 1)) };
}

export function editParagraphs(previous: ReadingSegment[], text: string) {
  const retained = new Map<string, { segments: ReadingSegment[]; used: number }>();
  for (const paragraph of previous) {
    const same = retained.get(paragraph.clean);
    if (same) same.segments.push(paragraph);
    else retained.set(paragraph.clean, { segments: [paragraph], used: 0 });
  }
  const changed: number[] = [];
  const paragraphs = paragraphsFromText(text).map((paragraph, index) => {
    const same = retained.get(paragraph.clean);
    const existing = same?.segments[same.used++];
    if (existing) return existing;
    changed.push(index);
    return paragraph;
  });
  return { paragraphs, changed };
}

const TARGET_CHARS = 520;
const SENTENCES = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "sentence" }) : null;

function splitLongParagraph(text: string): string[] {
  const masked = maskVoiceMarkup(text);
  const sentences = SENTENCES
    ? Array.from(SENTENCES.segment(masked), (entry) => entry.segment)
    : masked.match(/[^。！？.!?\n]+[。！？.!?\n]*|[。！？.!?\n]+/gu) ?? [masked];
  const chunks: string[] = [];
  let start = 0;
  let end = 0;
  for (const sentence of sentences) {
    if (end > start && end - start + sentence.length > TARGET_CHARS) {
      chunks.push(text.slice(start, end));
      start = end;
    }
    end += sentence.length;
    while (end - start > TARGET_CHARS) {
      let next = start + TARGET_CHARS;
      // 句子本身超长时仍须符合接口上限，保护 Unicode 字符及 MiniMax 标记。
      while (next > start && masked[next - 1] === "\uE000" && masked[next] === "\uE000") next--;
      if (next === start) {
        while (masked[next] === "\uE000") next++;
      }
      if (/[\uDC00-\uDFFF]/.test(masked[next] ?? "")) next--;
      chunks.push(text.slice(start, next));
      start = next;
    }
  }
  if (end > start) chunks.push(text.slice(start, end));
  return chunks;
}

export function readingSegments(paragraphs: ReadingSegment[]): ReadingSegment[] {
  return paragraphs.flatMap(({ clean, spoken }) => {
    const script = sanitizeVoiceText(spoken || clean);
    if (script.length <= TARGET_CHARS && !script.includes("\n")) return clean.trim() ? [{ clean, spoken: script }] : [];
    return script.split("\n").flatMap((line) => splitLongParagraph(line)).flatMap((segment) => {
      const visible = cleanVoiceText(segment);
      return visible.trim() ? [{ clean: visible, spoken: sanitizeVoiceText(segment) }] : [];
    });
  });
}

export function needsRework(text: string): boolean {
  return /不是.*而是|总之|原来一切|终于明白|晚安|今晚|睡/.test(text);
}
