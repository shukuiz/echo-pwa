import { api, blobFetch, jsonFetch, apiUrl } from "./api";
import type { WindowModel } from "./window-model";

import type { ImageJob, ImageProgress, ImageSettings, LehuiTurn, RecordChat, StoryTurn, World, WorldDraft, WorldSong } from "./lehui-types";
export type { ImageSettings, LehuiTurn, RecordChat, StoryTurn, World, WorldDraft, WorldSong } from "./lehui-types";

const base = "/api/lehui";
const imageSettings = "/api/settings/lehui-images";
const write = <T>(path: string, data: unknown, method = "POST", signal?: AbortSignal) =>
  jsonFetch<T>(path, { method, body: JSON.stringify(data), signal });
const read = <T>(path: string, signal?: AbortSignal) => jsonFetch<T>(path, { cache: "no-store", signal });

export const lehuiApi = {
  worlds: () => read<World[]>(base + "/worlds"),
  save: (id: string | undefined, draft: WorldDraft) =>
    write<World>(base + "/worlds" + (id ? "/" + id : ""), draft, id ? "PUT" : "POST"),
  story: (id: string, signal?: AbortSignal) => read<{ turns: StoryTurn[]; busy: boolean }>(base + "/worlds/" + id + "/story", signal),
  song: (share: string) => write<WorldSong>(base + "/song", { share }),
  trainSong: (signal?: AbortSignal) => read<WorldSong | null>(base + "/train-song", signal),
  track: (id: number, signal: AbortSignal) => blobFetch(base + "/music/" + id, { signal, cache: "no-store" }, "audio"),
  async generate(draft: WorldDraft, recent: RecordChat[], selection: WindowModel | undefined,
    previousImageId: string, signal: AbortSignal, progress: (job: ImageProgress) => void) {
    let job = await write<ImageJob>(base + "/images", {
      ...draft, recent: recent.slice(-8).map(row => ({ ...row, text: row.text.slice(0, 400) })),
      previousImageId, model: selection?.model, modelConnection: selection?.connection,
    }, "POST", signal);
    while (job.status !== "done" && job.status !== "failed") {
      progress(job);
      await new Promise(resolve => setTimeout(resolve, 1200));
      signal.throwIfAborted();
      job = await read<ImageJob>(base + "/image-jobs/" + job.id, signal);
    }
    if (job.status === "failed") throw new Error(job.message);
    return job;
  },
  image: (id: string) => apiUrl(base + "/images/" + id),
  imagePrompt: (id: string, signal: AbortSignal) => read<{ prompt: string }>(base + "/images/" + id + "/prompt", signal),
  settings: () => read<ImageSettings>(imageSettings),
  saveSettings: (settings: Omit<ImageSettings, "hasKey" | "styles"> & { apiKey?: string; clearKey?: boolean }) =>
    write<ImageSettings>(imageSettings, settings, "PUT"),
};

export async function lehuiReply(turn: LehuiTurn, selection: WindowModel | undefined, signal: AbortSignal, update: (text: string) => void) {
  let text = "";
  await api.chatStream([], {
    lehui: turn, model: selection?.model, modelConnection: selection?.connection, signal,
    onDelta: delta => { text += delta; update(text); },
    onFinalText: final => { text = final; update(text); },
  });
  if (!text.trim()) throw new Error("这次没有收到回复，再试一次吧");
  return text.trim();
}

export function sceneReply(text: string) {
  return text.replace(/^\s*(?:旁白|台词)[:：]\s*/gm, "").split(/(「[^」]*(?:」|$)|“[^”]*(?:”|$))/g)
    .map((part, index) => ({ text: part.trim(), spoken: index % 2 === 1 })).filter(part => part.text);
}

export function actionOptions(text: string, fallback: readonly string[]) {
  try {
    const raw: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    if (!Array.isArray(raw)) return fallback;
    const options = [...new Set(raw.filter((item): item is string => typeof item === "string")
      .map(item => item.trim()).filter(item => item && item.length <= 44))].slice(0, 3);
    return options.length >= 2 ? options : fallback;
  } catch { return fallback; }
}
