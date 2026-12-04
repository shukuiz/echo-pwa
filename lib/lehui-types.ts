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
export type ImageSettings = { baseUrl: string; model: string; size: string; prompt: string; hasKey: boolean };
