import type { AlbumChatRange, AlbumUpload, AlbumWho } from "./api";
import { albumSave, albumSaveBatch } from "./api";
import { stripTr } from "./echo-actions";
import type { Msg } from "./model";

export const SHOT_MAX_HEIGHT = 1600;
const SCALE = 2;
export type ShotSlice = { start: number; end: number };
export type ChatShot = { dataUrl: string; ids: string[] };

export function planShotSlices(height: number, breaks: number[], maxHeight = SHOT_MAX_HEIGHT): ShotSlice[] {
  let start = 0;
  const slices: ShotSlice[] = [];
  const sorted = [...new Set(breaks.map(Math.ceil))].sort((a, b) => a - b);
  let index = 0;
  while (start < height) {
    let end = Math.min(height, start + maxHeight);
    while (index < sorted.length && sorted[index] <= end) index++;
    const boundary = sorted[index - 1] || 0;
    if (end < height && boundary > start) end = boundary;
    slices.push({ start, end });
    start = end;
  }
  return slices;
}

const transparent = (color: string) => !color || color === "transparent" || color === "rgba(0, 0, 0, 0)";
const STYLE = `display position top right bottom left z-index width height min-width max-width min-height max-height
  box-sizing flex flex-direction flex-wrap flex-grow flex-shrink align-self align-items justify-content
  grid-template-columns grid-template-rows row-gap column-gap place-items order float clear vertical-align
  margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left
  border-top border-right border-bottom border-left border-radius box-shadow
  background-color background-image background-repeat background-size background-position
  color font-family font-size font-weight font-style font-variant line-height letter-spacing text-align text-decoration
  text-transform text-indent text-overflow white-space overflow-wrap word-break
  overflow-x overflow-y opacity visibility clip-path transform transform-origin filter backdrop-filter
  text-shadow object-fit object-position fill stroke stroke-width stroke-linecap stroke-linejoin`.trim().split(/\s+/);
const serializer = () => new XMLSerializer();
const svgData = (svg: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
const overlap = (rect: DOMRect, top: number, bottom: number) => rect.bottom > top && rect.top < bottom;
const length = (v?: string) => parseFloat(v || "0") || 0;

async function svgImage(src: string) {
  const image = new Image();
  image.src = svgData(src);
  await image.decode();
  return image;
}

function cloneStyled(node: Element, frame: DOMRect, slice: ShotSlice): Element {
  const out = node.cloneNode(false) as HTMLElement | SVGElement;
  const style = getComputedStyle(node);
  if (out.style) {
    out.removeAttribute("style");
    for (const property of STYLE) {
      const value = style.getPropertyValue(property);
      // All bitmap inputs are prepared before layout. Never fetch a URL from the exported SVG.
      if (value.includes("url(") && !/^url\(["']?data:/i.test(value)) continue;
      if (value) out.style.setProperty(property, value);
    }
  }
  if (node instanceof HTMLImageElement && !node.src.startsWith("data:")) out.removeAttribute("src");
  if (node instanceof HTMLDetailsElement) out.setAttribute("open", "");
  if (node.matches("[data-shot-row]") && !overlap(node.getBoundingClientRect(), frame.top + slice.start, frame.top + slice.end)) {
    out.style.visibility = "hidden"; // Preserve the row's measured height for the other messages.
    return out;
  }
  for (const child of Array.from(node.childNodes)) {
    if (child instanceof Element && child.hasAttribute("data-shot-control")) continue;
    if (child instanceof Element) out.appendChild(cloneStyled(child, frame, slice));
    else if (child.nodeType === Node.TEXT_NODE) out.appendChild(child.cloneNode());
  }
  return out;
}

async function paintDom(ctx: CanvasRenderingContext2D, root: HTMLElement, frame: DOMRect, slice: ShotSlice, fontRule: string) {
  const clone = cloneStyled(root, frame, slice) as HTMLElement;
  clone.style.margin = "0";
  clone.style.position = "absolute";
  clone.style.top = -slice.start + "px";
  clone.style.left = "0";
  const height = slice.end - slice.start;
  const width = Math.ceil(frame.width);
  const image = await svgImage(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><style>${fontRule}</style><foreignObject width="100%" height="100%">${serializer().serializeToString(clone)}</foreignObject></svg>`);
  ctx.drawImage(image, 0, 0);
  const pixel = ctx.getImageData(2, (height - 2) * SCALE, 1, 1).data;
  if (!pixel[3]) throw new Error("浏览器没有输出聊天画面");
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, style: CSSStyleDeclaration) {
  ctx.beginPath();
  const radius = style.borderRadius?.split(" ")[0];
  const round = radius?.endsWith("%") ? Math.min(width, height) * length(radius) / 100 : length(radius);
  if (ctx.roundRect) ctx.roundRect(x, y, width, height, round);
  else ctx.rect(x, y, width, height);
}

function paintBitmap(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number, fit: string, position = "center") {
  if (!image.naturalWidth || !image.naturalHeight) return;
  if (fit !== "cover" && fit !== "contain") { ctx.drawImage(image, x, y, width, height); return; }
  const scale = Math[fit === "cover" ? "max" : "min"](width / image.naturalWidth, height / image.naturalHeight);
  const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
  const [horizontal, vertical] = position.split(" ");
  const ratio = (part?: string) => part?.endsWith("%") ? length(part) / 100 : part === "top" || part === "left" ? 0 : part === "bottom" || part === "right" ? 1 : 0.5;
  ctx.drawImage(image, x + (width - w) * ratio(horizontal), y + (height - h) * ratio(vertical), w, h);
}

function textLines(node: Text) {
  const text = node.data;
  const range = document.createRange();
  const lines: { text: string; rect: DOMRect }[] = [];
  range.selectNodeContents(node);
  if (range.getClientRects().length <= 1) {
    const rect = range.getBoundingClientRect();
    return rect.width ? [{ text, rect }] : [];
  }
  const offsets = [0];
  for (const char of text) offsets.push(offsets[offsets.length - 1] + char.length);
  for (let start = 0; start < offsets.length - 1;) {
    range.setStart(node, offsets[start]);
    range.setEnd(node, offsets[start + 1]);
    const first = range.getBoundingClientRect();
    let low = start + 1, high = offsets.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      range.setEnd(node, offsets[mid]);
      if (range.getClientRects().length <= 1 && Math.abs(range.getBoundingClientRect().top - first.top) < 1) low = mid;
      else high = mid - 1;
    }
    range.setEnd(node, offsets[low]);
    const rect = range.getBoundingClientRect();
    if (rect.width) lines.push({ text: text.slice(offsets[start], offsets[low]), rect });
    start = low;
  }
  return lines;
}

function paintText(ctx: CanvasRenderingContext2D, node: Text, style: CSSStyleDeclaration, frame: DOMRect, slice: ShotSlice) {
  if (!node.data.trim()) return;
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.fillStyle = style.color;
  ctx.textBaseline = "alphabetic";
  if ("letterSpacing" in ctx) Object.assign(ctx, { letterSpacing: style.letterSpacing === "normal" ? "0px" : style.letterSpacing });
  for (const { text, rect } of textLines(node)) {
    if (!overlap(rect, frame.top + slice.start, frame.top + slice.end)) continue;
    const metrics = ctx.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent || length(style.fontSize) * 0.8;
    const descent = metrics.fontBoundingBoxDescent || length(style.fontSize) * 0.2;
    const y = rect.top - frame.top - slice.start + (rect.height + ascent - descent) / 2;
    ctx.fillText(text.replace(/\n/g, ""), rect.left - frame.left, y);
  }
}

async function paintCanvas(ctx: CanvasRenderingContext2D, node: Element, frame: DOMRect, slice: ShotSlice) {
  if (node.hasAttribute("data-shot-control")) return;
  const rect = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return;
  if (rect.height && !overlap(rect, frame.top + slice.start, frame.top + slice.end)) return;
  const { width, height } = rect;
  const x = rect.left - frame.left, y = rect.top - frame.top - slice.start;
  ctx.save();
  ctx.globalAlpha *= Number(style.opacity) || 1;
  if (!transparent(style.backgroundColor)) {
    rounded(ctx, x, y, width, height, style);
    ctx.fillStyle = style.backgroundColor;
    ctx.fill();
  }
  if (length(style.borderTopWidth) && !transparent(style.borderTopColor)) {
    ctx.lineWidth = length(style.borderTopWidth);
    ctx.strokeStyle = style.borderTopColor;
    rounded(ctx, x, y, width, height, style);
    ctx.stroke();
  }
  const wall = node instanceof HTMLElement && node.dataset.shotWallpaper !== undefined;
  if (wall || node.hasAttribute("data-shot-hidden") || node instanceof HTMLImageElement || /hidden|clip/.test(style.overflowX + style.overflowY)) {
    rounded(ctx, x, y, width, height, style);
    ctx.clip();
  }
  if (node instanceof HTMLImageElement) {
    paintBitmap(ctx, node, x, y, width, height, style.objectFit, style.objectPosition);
  } else if (node instanceof SVGSVGElement) {
    const svg = cloneStyled(node, frame, slice);
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    try { ctx.drawImage(await svgImage(serializer().serializeToString(svg)), x, y, width, height); } catch {}
  } else {
    const background = /^url\(["']?(data:.*?)["']?\)$/.exec(style.backgroundImage)?.[1];
    if (background) {
      const image = new Image();
      image.src = background;
      await image.decode().then(() => {
        if (wall) {
          const tileHeight = Math.min(850, height);
          if ("filter" in ctx && style.filter !== "none") ctx.filter = style.filter;
          for (let top = Math.max(0, Math.floor(-y / tileHeight)) * tileHeight; top < height && y + top < slice.end - slice.start; top += tileHeight) {
            paintBitmap(ctx, image, x, y + top, width, tileHeight, "cover");
          }
          if ("filter" in ctx) ctx.filter = "none";
        } else paintBitmap(ctx, image, x, y, width, height, style.backgroundSize, style.backgroundPosition);
      }).catch(() => {});
    }
    for (const child of Array.from(node.childNodes)) {
      if (child instanceof Element) await paintCanvas(ctx, child, frame, slice);
      else if (child instanceof Text) paintText(ctx, child, style, frame, slice);
    }
  }
  ctx.restore();
}

function blurHidden(ctx: CanvasRenderingContext2D, root: HTMLElement, frame: DOMRect, slice: ShotSlice) {
  for (const hidden of root.querySelectorAll("[data-shot-hidden]")) {
    const rect = hidden.getBoundingClientRect();
    if (!overlap(rect, frame.top + slice.start, frame.top + slice.end)) continue;
    const top = Math.max(slice.start, rect.top - frame.top);
    const bottom = Math.min(slice.end, rect.bottom - frame.top);
    const first = Math.max(0, Math.floor(rect.left - frame.left));
    const w = Math.min(Math.ceil(rect.width), Math.ceil(frame.width) - first);
    const h = Math.ceil(bottom - top);
    const y = Math.floor(top - slice.start);
    if (w <= 0 || h <= 0) continue;
    const tiny = document.createElement("canvas");
    tiny.width = Math.max(1, Math.floor(w / 35));
    tiny.height = Math.max(1, Math.floor(h / 45));
    const small = tiny.getContext("2d");
    if (!small) throw new Error("无法遮住这条消息");
    small.drawImage(ctx.canvas, first * SCALE, y * SCALE, w * SCALE, h * SCALE, 0, 0, tiny.width, tiny.height);
    ctx.drawImage(tiny, first, y, w, h);
    tiny.width = tiny.height = 1;
  }
}

async function exportFont(root: HTMLElement) {
  if (root.dataset.shotTheme !== "room" || !getComputedStyle(root).fontFamily.includes("ZhiSong")) return "";
  try {
    const file = await fetch("/fonts/zhisong.woff2").then(res => res.blob());
    const { blobDataUrl } = await import("./album");
    return `@font-face{font-family:ZhiSong;src:url(${await blobDataUrl(file)}) format('woff2')}`;
  } catch { return ""; }
}

export async function renderChatShot(root: HTMLElement, forceCanvas = false): Promise<ChatShot[]> {
  await document.fonts?.ready;
  await Promise.all(Array.from(root.querySelectorAll("img")).map(image => image.decode().catch(() => {})));
  const frame = root.getBoundingClientRect();
  if (!frame.width || !frame.height) throw new Error("截图还没准备好");
  const rows = Array.from(root.querySelectorAll<HTMLElement>("[data-shot-row]")).map(node => ({ id: node.dataset.shotRow!, rect: node.getBoundingClientRect() }));
  const breaks = rows.map(row => row.rect.bottom - frame.top + 2);
  // A single very long message can span sheets. Prefer a gap below a wrapped line in that case.
  for (const row of rows.filter(row => row.rect.height >= SHOT_MAX_HEIGHT)) {
    const element = Array.from(root.querySelectorAll<HTMLElement>("[data-shot-row]")).find(node => node.dataset.shotRow === row.id)!;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const line of textLines(node as Text)) breaks.push(line.rect.bottom - frame.top + 1);
    }
  }
  const slices = planShotSlices(Math.ceil(frame.height), breaks);
  const font = forceCanvas ? "" : await exportFont(root);
  let useCanvas = forceCanvas;
  const output: ChatShot[] = [];
  for (const slice of slices) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(frame.width) * SCALE;
    canvas.height = (slice.end - slice.start) * SCALE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("这台设备的画布暂时不可用");
    ctx.scale(SCALE, SCALE);
    try {
      if (!useCanvas) {
        try { await paintDom(ctx, root, frame, slice, font); }
        catch {
          useCanvas = true;
          // A rejected foreignObject can taint the canvas, even if clearing its pixels succeeds.
          canvas.width = Math.ceil(frame.width) * SCALE;
          ctx.scale(SCALE, SCALE);
        }
      }
      if (useCanvas) {
        ctx.clearRect(0, 0, frame.width + 1, slice.end - slice.start);
        await paintCanvas(ctx, root, frame, slice);
      }
      blurHidden(ctx, root, frame, slice);
      let dataUrl = canvas.toDataURL("image/png");
      if (dataUrl.length > 4_000_000) dataUrl = canvas.toDataURL("image/jpeg", 0.88);
      if (!dataUrl.startsWith("data:image/")) throw new Error("这张截图没能生成");
      const ids = rows.filter(row => overlap(row.rect, frame.top + slice.start, frame.top + slice.end)).map(row => row.id);
      output.push({ dataUrl, ids });
    } finally { canvas.width = canvas.height = 1; }
  }
  return output;
}

export async function saveChatShot(parts: ChatShot[], rows: readonly Msg[], {
  who, windowId, caption, hidden = [], savedBy = "mine",
}: { who: AlbumWho; windowId?: string; caption?: string; hidden?: readonly string[]; savedBy?: AlbumWho }) {
  const span = (ids: string[]): AlbumChatRange | undefined => {
    if (!ids.length) return;
    const summary = who === "echo" ? ids.map(id => {
      const row = rows.find(m => m.id === id);
      if (!row || hidden.includes(id)) return "";
      const text = stripTr(row.text).trim().slice(0, 56) || (row.sticker || row.expression ? "表情" : row.call ? "通话" : row.files?.length ? "文件" : "图片");
      return (row.role === "user" ? "她" : "你") + "：" + text;
    }).filter(Boolean).join(" / ").slice(0, 240) : undefined;
    return { windowId, firstId: ids[0], lastId: ids[ids.length - 1], count: ids.length, summary };
  };
  const items: AlbumUpload[] = parts.map(({ dataUrl, ids }) => ({ who, savedBy, dataUrl, title: "聊天截图", source: "chat-shot", caption, chat: span(ids) }));
  if (items.length === 1) { await albumSave(items[0]); return; }
  await albumSaveBatch(items);
}
