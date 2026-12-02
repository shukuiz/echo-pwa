/** 把一条短回复按句末标点断成多个气泡；长回复/小作文原样返回一个。纯函数，方便测试。 */
export function splitTextIntoBubbles(text: string): string[] {
  const s = String(text ?? "");
  if (!s.trim()) return [s];
  const ellipses: string[] = [];
  // 译文暗号和省略号一样先遮住，别在里面断句
  const masked = s.replace(/\[\[tr:[^\]]*\]\]|\.\.\.|……|···/g, (m) => {
    ellipses.push(m);
    return `\uE000${ellipses.length - 1}\uE001`;
  });
  const restore = (p: string) => p.replace(/\uE000(\d+)\uE001/g, (_, i) => ellipses[Number(i)]).trim();
  const raw = masked.split(/(?<=[。！？!?\n])|(?<=\.)(?![0-9a-zA-Z])/);
  const parts = raw.map(restore).filter((p) => p.length > 0);
  const counted = [...s].length;
  if (counted > 120 || parts.length > 5) return [s];
  return parts.length ? parts : [s];
}

export const fmtDur = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
