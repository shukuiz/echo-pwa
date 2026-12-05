export type WorldSong = { id: number; name: string; artists: string; cover?: string; durationMs?: number };
export type PlotSpot = { name: string; beat: string; x: number; y: number };
export type LehuiSceneState = { spots?: PlotSpot[]; spotOptions?: Record<string, string[]>; spotOptionsStoryCount?: number };
export type WorldDraft = { name: string; intro: string; description: string; song: WorldSong | null; imageId: string; spots?: PlotSpot[] };
export type World = WorldDraft & LehuiSceneState & { id: string; builtin?: boolean };
export type StoryTurn = { text: string; hotspot: string; reply: string; at: number };
export type WorkshopField = "name" | "intro" | "description";
export type RecordChat = { role: "user" | "echo"; text: string };
export type DateTurn = {
  mode: "date" | "preview" | "options" | "spot-options";
  worldId?: string;
  draft?: WorldDraft;
  text?: string;
  hotspot?: string;
  recent?: RecordChat[];
};
export type LehuiTurn = DateTurn | { mode: "workshop"; workshopId: string; opening?: boolean; text?: string };
export type WorkshopChange =
  | { action: "field"; field: WorkshopField; value: string }
  | { action: "song"; share: string }
  | { action: "song"; songId: number }
  | { action: "image" }
  | { action: "accept"; cardId: string }
  | { action: "clear-image" };
export type WorkshopImage = ImageJob & { type: "image"; label: string; scene: string };
export type WorkshopMessage =
  | { type: "text"; id: string; role: "user" | "echo"; text: string }
  | { type: "song"; id: string; song: WorldSong }
  | WorkshopImage;
export type WorkshopDraft = { world: WorldDraft; count: number; messages: WorkshopMessage[]; busy: boolean; canRetry: boolean };
export type ImageChannel = "codex" | "compatible";
export type ImageStyle = { id: string; label: string; rules: string };
export type ImageSettings = {
  baseUrl: string; model: string; size: string; channel: ImageChannel;
  style: string; rules: string; styles: ImageStyle[]; hasKey: boolean;
};
export type ImageProgress = { status: "queued" | "writing" } | { status: "drawing"; channel: ImageChannel };
export type GeneratedImage = { imageId: string; url: string; prompt: string; spots?: PlotSpot[] };
export type ImageJob = { id: string } & (ImageProgress |
  { status: "done" } & GeneratedImage | { status: "failed"; message: string });
