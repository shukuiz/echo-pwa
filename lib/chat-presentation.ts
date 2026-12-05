/** 长段的门槛：一行（不换行的一整段）超过这么多字就整段一个气泡 */
export const LONG_PARAGRAPH = 80;

/** 把回复拆成气泡：每行、每句各一个；只有一整段很长的才原样留成一个。纯函数，方便测试。 */
export function splitTextIntoBubbles(text: string): string[] {
  const s = String(text ?? "");
  if (!s.trim() || s.includes("```")) return [s];
  const ellipses: string[] = [];
  // 译文暗号和省略号一样先遮住，别在里面断句
  const masked = s.replace(/\[\[tr:[^\]]*\]\]|\.\.\.|……|···/g, (m) => {
    ellipses.push(m);
    return `\uE000${ellipses.length - 1}\uE001`;
  });
  const restore = (p: string) => p.replace(/\uE000(\d+)\uE001/g, (_, i) => ellipses[Number(i)]).trim();
  const parts: string[] = [];
  for (const line of masked.split("\n")) {
    const plain = restore(line);
    if (!plain) continue;
    if ([...plain].length > LONG_PARAGRAPH) { parts.push(plain); continue; }
    for (const piece of line.split(/(?<=[。！？!?])|(?<=\.)(?![0-9a-zA-Z])/)) {
      const p = restore(piece);
      if (p) parts.push(p);
    }
  }
  return parts.length ? parts : [s];
}

export const fmtDur = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const GROUP_GAP = 5 * 60 * 1000;
export function chatGroup(previous: { role: string; at: number } | undefined, message: { role: string; at: number }) {
  const time = !!previous && message.at - previous.at > GROUP_GAP;
  const date = new Date(message.at);
  const stamp = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return {
    first: !previous || previous.role !== message.role || time,
    time: time ? (new Date(previous!.at).toDateString() === date.toDateString() ? stamp : `${date.getMonth() + 1}月${date.getDate()}日 ${stamp}`) : "",
  };
}
