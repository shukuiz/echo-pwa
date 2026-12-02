const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const UTF8_FLAG = 0x0800;
const encoder = new TextEncoder();

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return crc >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: readonly { name: string; text: string }[]): ArrayBuffer {
  const entries = files.map(({ name, text }) => {
    const path = encoder.encode(name);
    const data = encoder.encode(text);
    return { path, data, crc: crc32(data) };
  });
  const centralOffset = entries.reduce((size, { path, data }) => size + 30 + path.length + data.length, 0);
  const centralSize = entries.reduce((size, { path }) => size + 46 + path.length, 0);
  const buffer = new ArrayBuffer(centralOffset + centralSize + 22);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const u16 = (offset: number, value: number) => view.setUint16(offset, value, true);
  const u32 = (offset: number, value: number) => view.setUint32(offset, value, true);

  let local = 0;
  let central = centralOffset;
  for (const { path, data, crc } of entries) {
    // Local file header，压缩方法与时间字段使用缓冲区默认的零。
    u32(local, 0x04034b50);
    u16(local + 4, 20);
    u16(local + 6, UTF8_FLAG);
    u16(local + 12, 0x0021); // DOS 日期 1980-01-01
    u32(local + 14, crc);
    u32(local + 18, data.length);
    u32(local + 22, data.length);
    u16(local + 26, path.length);
    bytes.set(path, local + 30);
    bytes.set(data, local + 30 + path.length);

    // Central directory file header。
    u32(central, 0x02014b50);
    u16(central + 4, 20);
    u16(central + 6, 20);
    u16(central + 8, UTF8_FLAG);
    u16(central + 14, 0x0021);
    u32(central + 16, crc);
    u32(central + 20, data.length);
    u32(central + 24, data.length);
    u16(central + 28, path.length);
    u32(central + 42, local);
    bytes.set(path, central + 46);

    local += 30 + path.length + data.length;
    central += 46 + path.length;
  }

  // End of central directory，单磁盘、无归档注释。
  u32(central, 0x06054b50);
  u16(central + 8, entries.length);
  u16(central + 10, entries.length);
  u32(central + 12, centralSize);
  u32(central + 16, centralOffset);
  return buffer;
}

function escapeXml(text: string): string {
  return text
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\uFFFD")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wordRun(text: string, bold = false): string {
  if (!text) return "";
  const props = bold ? "<w:rPr><w:b/></w:rPr>" : "";
  return `<w:r>${props}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function wordRuns(text: string): string {
  const bold = /\*\*(.+?)\*\*/g;
  let offset = 0;
  let result = "";
  for (const match of text.matchAll(bold)) {
    const index = match.index ?? 0;
    result += wordRun(text.slice(offset, index));
    result += wordRun(match[1], true);
    offset = index + match[0].length;
  }
  return result + wordRun(text.slice(offset));
}

function wordParagraph(line: string): string {
  const trimmed = line.trim();
  if (!trimmed || /^-{3,}$/.test(trimmed)) return "<w:p/>";

  let text = line;
  let props = "";
  const heading = /^(#{1,3})[ \t]+(.+)$/.exec(trimmed);
  const task = /^[-*][ \t]+\[([xX ])\](?:[ \t]+(.*))?$/.exec(trimmed);
  const bullet = /^[-*][ \t]+(.+)$/.exec(trimmed);
  const quote = /^>[ \t]?(.*)$/.exec(trimmed);

  if (heading) {
    props = `<w:pStyle w:val="Heading${heading[1].length}"/>`;
    text = heading[2];
  } else if (task) {
    text = `${task[1] === " " ? "☐" : "☑"} ${task[2] ?? ""}`;
  } else if (bullet) {
    text = `• ${bullet[1]}`;
  } else if (quote) {
    props = '<w:ind w:left="480"/>';
    text = quote[1];
  }

  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${wordRuns(text)}</w:p>`;
}

const contentTypes = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const packageRels = `${XML_HEADER}
<Relationships xmlns="${PACKAGE_REL_NS}">
  <Relationship Id="rId1" Type="${OFFICE_REL_NS}/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const documentRels = `${XML_HEADER}
<Relationships xmlns="${PACKAGE_REL_NS}">
  <Relationship Id="rId1" Type="${OFFICE_REL_NS}/styles" Target="styles.xml"/>
</Relationships>`;

const font = '<w:rFonts w:ascii="PingFang SC" w:hAnsi="PingFang SC" w:eastAsia="PingFang SC" w:cs="PingFang SC"/>';
const headingStyles = [34, 28, 24].map((size, index) => {
  const level = index + 1;
  return `<w:style w:type="paragraph" w:styleId="Heading${level}">
    <w:name w:val="heading ${level}"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="180" w:after="80"/><w:outlineLvl w:val="${index}"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>
  </w:style>`;
}).join("");

const styles = `${XML_HEADER}
<w:styles xmlns:w="${WORD_NS}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr>${font}<w:sz w:val="22"/></w:rPr>
  </w:style>
  ${headingStyles}
</w:styles>`;

export function markdownToDocx(md: string): Blob {
  const paragraphs = md.split(/\r\n?|\n/).map(wordParagraph).join("");
  const document = `${XML_HEADER}
<w:document xmlns:w="${WORD_NS}">
  <w:body>${paragraphs}</w:body>
</w:document>`;

  return new Blob([zipStore([
    { name: "[Content_Types].xml", text: contentTypes },
    { name: "_rels/.rels", text: packageRels },
    { name: "word/document.xml", text: document },
    { name: "word/styles.xml", text: styles },
    { name: "word/_rels/document.xml.rels", text: documentRels },
  ])], { type: DOCX_MIME });
}
