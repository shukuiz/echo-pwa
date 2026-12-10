import { api, jsonFetch } from "./api";

export type RecapSections = { events: string; state: string; promises: string; quotes: string };
export type RecapSettings = {
  enabled: boolean;
  remind300: boolean;
  provider: "agy" | "siliconflow";
  agyModel: string;
  siliconflowModel: string;
};

export type RecapStatus = {
  windowId: string;
  messageCount: number;
  uncoveredCount: number;
  text: string;
  sections: RecapSections;
  coveredUntilId: string | null;
  coveredCount: number;
  updatedAt: number | null;
  version: number;
  pending: boolean;
  failures: { fromId: string | null; toId: string | null; count: number; at: number; error: string }[];
  settings: RecapSettings;
  siliconflowKeyTail: string | null;
};

export type RecapEdit = Pick<RecapStatus, "windowId" | "version" | "sections">;
export type RecapSettingsPatch = Partial<RecapSettings> & { siliconflowKey?: string };

export const readRecap = (signal?: AbortSignal) => jsonFetch<RecapStatus>("/api/recap", { cache: "no-store", signal });

export const saveRecap = (edit: RecapEdit) => jsonFetch<RecapStatus>("/api/recap", { method: "PUT", body: JSON.stringify(edit) });

export const rebuildRecap = (windowId: string, mode: "catch-up" | "rebuild") =>
  jsonFetch<RecapStatus>("/api/recap/rebuild", { method: "POST", body: JSON.stringify({ windowId, mode }) });

export const saveRecapSettings = (patch: RecapSettingsPatch) => api.saveSettings({ recap: patch });
