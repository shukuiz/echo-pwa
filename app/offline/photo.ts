// Draw the caption below the frame so sharing never crops or covers the scene.
export async function storyPhoto(url: string, text: string, title: string) {
  const source = new Image();
  source.src = url;
  await source.decode();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const w = (canvas.width = source.naturalWidth),
    h = source.naturalHeight;
  const size = Math.floor(Math.min(w, h * 1.4) / 22),
    pad = Math.floor(w * 0.07);
  const font = size + "px OfflineSong,serif";
  ctx.font = font;
  const lines: string[] = [];
  let line = "";
  for (const ch of text.trim()) {
    if (ch === "\n" || ctx.measureText(line + ch).width > w - 2 * pad) {
      lines.push(line);
      line = "";
      if (lines.length === 4) {
        lines[3] = lines[3].slice(0, -1) + "…";
        break;
      }
    }
    if (ch !== "\n") line += ch;
  }
  if (line) lines.push(line);
  canvas.height = h + size * (4 + lines.length * 1.8);
  ctx.fillStyle = "#101014";
  ctx.fillRect(0, 0, w, canvas.height);
  ctx.drawImage(source, 0, 0);
  ctx.fillStyle = "#c1c1c6";
  ctx.font = size * 0.7 + "px OfflineSong,serif";
  ctx.fillText(title + "　·　" + new Date().toLocaleDateString("zh-CN"), pad, h + size * 2);
  ctx.font = font;
  ctx.fillStyle = "#f6f1e6";
  lines.forEach((value, i) => ctx.fillText(value, pad, h + size * (4 + i * 1.8)));
  return canvas.toDataURL("image/jpeg", 0.96);
}
