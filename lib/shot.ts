// 把一段聊天画成一张图（纯 canvas，不引第三方库）：相册里存的「聊天截图」就是它
export type ShotMsg = { role: "user" | "echo"; text: string; at?: number };

import { inlineTr } from "./echo-actions";

const W = 750; // 画布宽（2x 屏，导出后看着清楚）
const PAD = 40;
const MAX_BUBBLE = 520;
const LINE = 46;
const FONT = '28px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

/** 按字符累积宽度换行：中文没有空格，只能自己量 */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of String(text || "").split("\n")) {
    let line = "";
    for (const ch of para) {
      const next = line + ch;
      if (ctx.measureText(next).width > maxWidth && line) {
        out.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

/**
 * 生成 PNG dataURL。messages 最多取最后 30 条，整图最高 8000px
 * split：和聊天页一样把一条回复拆成几个气泡（截出来每个气泡单独一块，不再是一整段）
 */
export function renderChatShot(messages: ShotMsg[], opts: { title?: string; split?: (text: string) => string[]; name?: string } = {}): string {
  const rows = messages
    .filter((m) => String(m.text || "").trim())
    .slice(-30)
    .flatMap((m, mi) => {
      const parts = m.role === "echo" && opts.split ? opts.split(m.text) : [m.text];
      return parts.map((p, pi) => ({ ...m, text: inlineTr(p).trim(), first: pi === 0, mi }));
    })
    .filter((m) => m.text);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画布不可用");

  // 先量一遍排版，才能定画布高度
  ctx.font = FONT;
  const laid = rows.map((m, i) => ({ m, lines: wrap(ctx, m.text, MAX_BUBBLE - 40), gap: rows[i + 1] && rows[i + 1].mi === m.mi ? 10 : 22 }));
  const bodyH = laid.reduce((sum, v) => sum + v.lines.length * LINE + 28 + v.gap, 0);
  const height = Math.min(8000, 120 + bodyH + 70);

  canvas.width = W;
  canvas.height = height;

  ctx.fillStyle = "#fafafa";
  ctx.fillRect(0, 0, W, height);

  // 顶部标题 + 日期
  ctx.fillStyle = "#222222";
  ctx.font = 'bold 26px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(opts.title || `和 ${opts.name || "TA"} 的聊天`, PAD, 48);
  ctx.fillStyle = "#777777";
  ctx.font = '18px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(new Date().toLocaleDateString("zh-CN"), PAD, 76);

  let y = 112;
  ctx.font = FONT;
  for (const { m, lines, gap } of laid) {
    if (y > height - 60) break;
    const textW = Math.max(...lines.map((s) => ctx.measureText(s).width), 0);
    const bw = Math.min(MAX_BUBBLE, textW + 40);
    const bh = lines.length * LINE + 28;
    const bx = m.role === "user" ? W - PAD - bw : PAD;

    ctx.beginPath();
    ctx.roundRect(bx, y, bw, bh, 26);
    ctx.fillStyle = m.role === "user" ? "#111111" : "#ffffff";
    ctx.fill();
    if (m.role === "echo") {
      ctx.strokeStyle = "#c9c9c9";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = m.role === "user" ? "#ffffff" : "#111111";
    lines.forEach((s, i) => ctx.fillText(s, bx + 20, y + 38 + i * LINE));
    y += bh + gap;
  }
  return canvas.toDataURL("image/png");
}
