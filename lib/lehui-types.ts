export type WorldSong = { id: number; name: string; artists: string };
export type WorldDraft = { name: string; intro: string; description: string; song: WorldSong | null; imageId: string };
export type World = WorldDraft & { id: string; builtin?: boolean };
export type StoryTurn = { text: string; hotspot: string; reply: string; at: number };
export type RecordChat = { role: "user" | "echo"; text: string };
export type LehuiTurn = {
  mode: "date" | "preview" | "workshop" | "options";
  worldId?: string;
  draft?: WorldDraft;
  text?: string;
  hotspot?: string;
  recent?: RecordChat[];
};
export type ImageChannel = "codex" | "compatible";
export type ImageStyle = { id: string; label: string; rules: string };
export type ImageSettings = {
  baseUrl: string; model: string; size: string; channel: ImageChannel;
  style: string; rules: string; styles: ImageStyle[]; hasKey: boolean;
};
export type ImageProgress = { status: "queued" | "writing" } | { status: "drawing"; channel: ImageChannel };
export type GeneratedImage = { imageId: string; url: string; prompt: string };
export type ImageJob = { id: string } & (ImageProgress |
  { status: "done" } & GeneratedImage | { status: "failed"; message: string });
