const sentence = /[^。！？!?；;…]+[。！？!?；;…]*|[。！？!?；;…]+/gu;

export function splitRoomReply(text: string): string[] {
  const paragraphs = text.split(/\n+/u).map(part => part.trim()).filter(Boolean);
  return paragraphs.flatMap(paragraph => {
    const length = Array.from(paragraph).length;
    if (length <= 24) return [paragraph];
    return (paragraph.match(sentence) || [paragraph]).flatMap(sentence => {
      const chars = Array.from(sentence.trim());
      const pieces = [];
      while (chars.length > 48) {
        let edge = 48;
        while (edge > 28 && !/[\s，、,：:]/u.test(chars[edge - 1])) edge--;
        pieces.push(chars.splice(0, edge > 28 ? edge : 48).join("").trim());
      }
      pieces.push(chars.join("").trim());
      return pieces.filter(Boolean);
    });
  });
}

export function showRoomTime(at: number, previous?: number) {
  return previous === undefined || at - previous >= 4 * 60_000 || new Date(at).toDateString() !== new Date(previous).toDateString();
}
