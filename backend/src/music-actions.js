const search = /^\s*\[\[echo:music_search:([^\]\n]{1,140})\]\]\s*$/m;
const send = /^\s*\[\[echo:music_send:(\d+)(?:\|([^\]\n]{0,240}))?\]\]\s*$/m;

export function musicQuery(text) { return search.exec(text)?.[1]?.trim(); }
export async function searchMusicPrompt(service, query) {
  try {
    const results = (await service.search(query)).slice(0, 8).map(({ id, name, artists }) => ({ id, name, artists }));
    return "【music_search 结果】" + JSON.stringify(results) + "\n选合适的一首，用 music_send 发歌卡。没有合适的就直接告诉她。";
  } catch { return "音乐搜索暂时不可用，请直接告诉她。"; }
}
export async function finishMusicReply(service, gen, stream) {
  const match = send.exec(gen.text);
  if (!match) return;
  const clean = gen.text.replace(match[0], "").trim();
  try {
    const song = await service.detail(match[1]);
    if (gen.stopRequested || gen.timeout) return;
    stream.song({ type: "song", ...song });
    stream.finalText([clean, match[2]].filter(Boolean).join("\n"));
  } catch { stream.finalText([clean, "这首歌暂时没能发出来。"].filter(Boolean).join("\n")); }
}
