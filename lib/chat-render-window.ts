const CHAT_RENDER_BATCH = 50;
type Row = { id: string };

export function chatRenderStart(rows: readonly Row[], firstId?: string, previous: readonly Row[] = []) {
  if (firstId !== undefined) {
    const index = rows.findIndex(row => row.id === firstId);
    if (index >= 0) return index;
    // If the first rendered row was deleted, keep the next surviving row mounted.
    const oldIndex = previous.findIndex(row => row.id === firstId);
    if (oldIndex >= 0) {
      const remaining = new Map(rows.map((row, i) => [row.id, i]));
      for (let i = oldIndex + 1; i < previous.length; i++) {
        const surviving = remaining.get(previous[i].id);
        if (surviving !== undefined) return surviving;
      }
    }
  }
  return Math.max(0, rows.length - CHAT_RENDER_BATCH);
}

export const olderChatStart = (start: number) => Math.max(0, start - CHAT_RENDER_BATCH);

export function revealChatStart(rows: readonly Row[], start: number, id: string) {
  const index = rows.findIndex(row => row.id === id);
  return index < 0 ? start : Math.min(start, index);
}
