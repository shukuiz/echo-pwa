import { api, blobFetch, jsonFetch, apiUrl } from "./api";
import type { WindowModel } from "./window-model";

import type { DateTurn, ImageSettings, LehuiSceneState, LehuiTurn, StoryTurn, World, WorldSong, WorkshopChange, WorkshopDraft } from "./lehui-types";
export type { DateTurn, ImageSettings, LehuiTurn, RecordChat, StoryTurn, World, WorldDraft, WorldSong } from "./lehui-types";

const base = "/api/lehui";
const workshopPath = (id: string) => base + "/workshops/" + id;
const imageSettings = "/api/settings/lehui-images";
const write = <T>(path: string, data: unknown, method = "POST", signal?: AbortSignal) =>
  jsonFetch<T>(path, { method, body: JSON.stringify(data), signal });
const read = <T>(path: string, signal?: AbortSignal) => jsonFetch<T>(path, { cache: "no-store", signal });

export const lehuiApi = {
  worlds: () => read<World[]>(base + "/worlds"),
  story: (id: string, signal?: AbortSignal) => read<LehuiSceneState & { turns: StoryTurn[]; busy: boolean }>(base + "/worlds/" + id + "/story", signal),
  trainSong: (signal?: AbortSignal) => read<WorldSong | null>(base + "/train-song", signal),
  track: (id: number, signal: AbortSignal) => blobFetch(base + "/music/" + id, { signal, cache: "no-store" }, "audio"),
  workshop: (id: string, signal: AbortSignal) => read<WorkshopDraft>(workshopPath(id), signal),
  changeWorkshop: (id: string, change: WorkshopChange, model: WindowModel | undefined, signal: AbortSignal) =>
    write<WorkshopDraft>(workshopPath(id), { ...change, model: model?.model, modelConnection: model?.connection }, "PATCH", signal),
  publishWorkshop: (id: string, signal: AbortSignal) => write<World>(workshopPath(id) + "/publish", {}, "POST", signal),
  image: (id: string) => apiUrl(base + "/images/" + id),
  imagePrompt: (id: string, signal: AbortSignal) => read<{ prompt: string }>(base + "/images/" + id + "/prompt", signal),
  settings: () => read<ImageSettings>(imageSettings),
  saveSettings: (settings: Omit<ImageSettings, "hasKey" | "styles"> & { apiKey?: string; clearKey?: boolean }) =>
    write<ImageSettings>(imageSettings, settings, "PUT"),
};

async function lehuiStream(turn: LehuiTurn, selection: WindowModel | undefined, signal: AbortSignal,
  update?: (text: string) => void) {
  let text = "";
  let state: LehuiSceneState | undefined;
  await api.chatStream([], {
    lehui: turn, model: selection?.model, modelConnection: selection?.connection, signal,
    onDelta: delta => { text += delta; update?.(text); },
    onFinalText: final => { text = final; update?.(text); },
    onLehuiScene: result => { state = result; },
  });
  return { text: text.trim(), state };
}

export async function lehuiReply(turn: LehuiTurn, selection: WindowModel | undefined, signal: AbortSignal,
  update?: (text: string) => void, onScene?: (state: LehuiSceneState) => void) {
  const { text, state } = await lehuiStream(turn, selection, signal, update);
  if (!text) throw new Error("这次没有收到回复，再试一次吧");
  if (state) onScene?.(state);
  return text;
}

export async function lehuiSceneOptions(context: Pick<DateTurn, "worldId" | "draft">, selection: WindowModel | undefined, signal: AbortSignal) {
  const { state } = await lehuiStream({ ...context, mode: "spot-options" }, selection, signal);
  if (!state) throw new Error("暂时拿不到行动选项，可以先自己写个动作。");
  return state;
}

export function sceneReply(text: string) {
  return text.replace(/^\s*(?:旁白|台词)[:：]\s*/gm, "").split(/(「[^」]*(?:」|$)|“[^”]*(?:”|$))/g)
    .map((part, index) => ({ text: part.trim(), spoken: index % 2 === 1 })).filter(part => part.text);
}

export function pictureFrame(width: number, height: number, aspect: number) {
  const pictureWidth = Math.min(width, height * aspect);
  const pictureHeight = pictureWidth / aspect;
  return { left: (width - pictureWidth) / 2, top: (height - pictureHeight) / 2, width: pictureWidth, height: pictureHeight };
}

export function lehuiErrorMessage(cause: unknown, fallback: string) {
  if (!(cause instanceof Error)) return fallback;
  return cause.message.replace(/\becho\s*(?=后端|登录)/gi, "").replace(/^echo\s+/i, "");
}
