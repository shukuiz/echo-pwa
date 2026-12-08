const search = /^\s*\[\[echo:music_search:([^\]\n]{1,140})\]\]\s*$/m;
const send = /^\s*\[\[echo:music_send:(\d+)(?:\|([^\]\n]{0,240}))?\]\]\s*$/m;
const command = /^[ \t]*\[\[echo:music_(?:(skip|pause|resume)|(play_now):(\d+)|(queue_add):(\d+)(?:\|(next|end))?)\]\][ \t]*$/m;
export function playerActionText({ action, song, position }) {
  if (action === "play_now") return `点播了《${song.name}》`;
  if (action === "queue_add") return `把《${song.name}》加到了${position === "next" ? "下一首" : "队尾"}`;
  return { skip: "切到了下一首", pause: "暂停了播放", resume: "继续播放了音乐" }[action];
}

export function musicQuery(text) { return search.exec(text)?.[1]?.trim(); }
export async function searchMusicPrompt(service, query, gen) {
  const step = gen?.startStep("music_search", { query });
  try {
    const results = (await service.search(query)).slice(0, 8).map(({ id, name, artists }) => ({ id, name, artists }));
    gen?.endStep(step, results.length ? { items: results.map(song => ({ title: song.name, content: song.artists })) } :
      { error: "没找到合适的歌曲" });
    return "【music_search 结果】" + JSON.stringify(results) + "\n按她的意思选合适的歌，使用本轮开放的音乐操作。没有合适的就直接告诉她。";
  } catch (error) {
    gen?.endStep(step, { error: error.message || "音乐搜索暂时不可用" });
    return "音乐搜索暂时不可用，请直接告诉她。";
  }
}

export async function finishMusicReply(service, gen, stream, allowControl = false) {
  const match = command.exec(gen.text);
  if (match) {
    const clean = gen.text.replace(match[0], "").trim();
    const action = match[1] || match[2] || match[4];
    const id = match[3] || match[5];
    const step = gen.startStep(action, { name: id });
    try {
      if (!allowControl || !await service.canControl()) {
        gen.endStep(step, { error: "播放器操作已关闭" });
        stream.finalText([clean, "播放器操作已关闭。"].filter(Boolean).join("\n"));
        return;
      }
      const song = id ? await service.detail(id) : undefined;
      const position = action === "queue_add" ? match[6] || "end" : undefined;
      if (gen.stopRequested || gen.timeout) return;
      if (song && !await service.canControl()) {
        gen.endStep(step, { error: "播放器操作已关闭" });
        stream.finalText(clean || "播放器操作已关闭。");
        return;
      }
      const label = playerActionText({ action, song, position });
      stream.finalText(clean);
      stream.playerCommand({ type: "player_command", action, label, ...(song ? { song } : {}), ...(position ? { position } : {}) });
      gen.endStep(step, {}, { name: song?.name });
    } catch (error) {
      gen.endStep(step, { error: error.message || "这次没能操作播放器" });
      stream.finalText([clean, "这次没能操作播放器。"].filter(Boolean).join("\n"));
    }
    return;
  }

  const share = send.exec(gen.text);
  if (!share) return;
  const clean = gen.text.replace(share[0], "").trim();
  const step = gen.startStep("music_send", { name: share[1] });
  try {
    const song = await service.detail(share[1]);
    if (gen.stopRequested || gen.timeout) return;
    stream.song({ type: "song", ...song });
    stream.finalText([clean, share[2]].filter(Boolean).join("\n"));
    gen.endStep(step, {}, { name: song.name });
  } catch (error) {
    gen.endStep(step, { error: error.message || "这首歌暂时没能发出来" });
    stream.finalText([clean, "这首歌暂时没能发出来。"].filter(Boolean).join("\n"));
  }
}
