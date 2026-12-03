export type StepItem = { title?: string; url?: string; content?: string };
export type ChatStep = {
  type: "step";
  id: string;
  kind: string;
  status: "running" | "done" | "error";
  title_args?: { name?: string; query?: string; count?: number };
  detail?: { text?: string; error?: string; items?: StepItem[]; count?: number };
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
};

export function mergeStep(steps: ChatStep[] = [], incoming: ChatStep) {
  return steps.some(step => step.id === incoming.id)
    ? steps.map(step => step.id === incoming.id ? incoming : step)
    : [...steps, incoming];
}

export function hasTaskTrace(steps?: ChatStep[]) {
  return Array.isArray(steps) && steps.length > 0;
}

export function uniqueStepLinks(items: StepItem[]) {
  const links = new Map<string, StepItem & { url: string; title: string }>();
  for (const item of items) {
    try {
      const url = new URL(item.url || "");
      if (!["https:", "http:"].includes(url.protocol) || links.has(url.href)) continue;
      links.set(url.href, { ...item, url: url.href, title: item.title?.trim() || url.hostname });
    } catch {}
  }
  return [...links.values()];
}

const compact = (value?: string) => {
  const chars = Array.from((value || "").replace(/\s+/g, " ").trim());
  return chars.length > 42 ? chars.slice(0, 42).join("") + "…" : chars.join("");
};

export function stepTitle(step: ChatStep) {
  const name = compact(step.title_args?.name);
  const query = compact(step.title_args?.query);
  const song = name ? `《${name}》` : "歌";
  const count = step.detail?.count ?? step.detail?.items?.length ?? 0;
  const labels: Record<string, [string, string, string]> = {
    thinking: ["正在思考…", `思考了 ${Math.round((step.durationMs ?? 0) / 1000)} 秒`, "思考中断了"],
    search: [`正在搜索${query ? " " + query : ""}…`, query ? `搜索了 ${query}` : "搜索了网页", query ? `没搜到 ${query}` : "没搜到结果"],
    recall: ["正在翻记忆…", step.detail?.count != null || step.detail?.items ? `想起了 ${count} 件事` : "翻了翻记忆", "没能翻到记忆"],
    remember: ["正在记下…", name ? `记下了「${name}」` : "记下了一件事", "没能记下"],
    music_search: [`正在找歌${query ? " " + query : ""}…`, `找了${query ? " " + query : "歌"}`, `没找到${query ? " " + query : "歌"}`],
    play_now: ["正在换歌…", `放了${song}`, "没能换歌"],
    queue_add: ["正在加歌…", `加了${song}`, "没能加歌"],
    music_send: ["正在分享歌曲…", `分享了${song}`, "没能分享歌曲"],
    skip: ["正在换歌…", "切到了下一首", "没能换歌"],
    pause: ["正在暂停…", "暂停了音乐", "没能暂停音乐"],
    resume: ["正在继续播放…", "继续播放了音乐", "没能继续播放"],
    write_letter: ["正在打算写信…", "打算晚点给你写信", "没能登记待寄信件"],
    voice: ["正在生成语音…", "发了条语音", "没能发出语音"],
    shot: ["正在截图…", "存了张聊天截图", "没能存下截图"],
    file: ["正在发文件…", name ? `发了「${name}」` : "发了个文件", "没能发出文件"],
    call: ["正在打电话…", "打了个电话", "没能发起通话"],
    command: ["正在运行命令…", "运行了命令", "命令没能完成"],
    file_change: ["正在处理文件…", "处理了文件", "没能处理文件"],
    sources: ["正在整理来源…", `用了 ${uniqueStepLinks(step.detail?.items ?? []).length} 个来源`, "没能整理来源"],
  };
  const title = labels[step.kind] ?? [`正在使用${name || "工具"}…`, `使用了${name || "工具"}`, `${name || "工具"}没有完成`];
  return title[step.status === "running" ? 0 : step.status === "done" ? 1 : 2];
}
