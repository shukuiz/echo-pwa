import type { Recognition } from "./sticker-contract";

export type VisionModel = { connection: string; model: string };
type LegacyVision = { visionConnection?: unknown; visionModel?: unknown };

export function migrateVision(vision?: Partial<VisionModel> | null, legacy?: LegacyVision): VisionModel {
  const clean = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 200) : "";
  return vision
    ? { connection: clean(vision.connection), model: clean(vision.model) }
    : { connection: clean(legacy?.visionConnection), model: clean(legacy?.visionModel) };
}

export function configuredVision(vision: VisionModel) {
  return Boolean(vision.connection && vision.model);
}

export async function requestVision(
  attempt: () => Promise<Recognition>,
  signal?: AbortSignal,
): Promise<Recognition> {
  for (let tries = 0; ; tries++) {
    signal?.throwIfAborted();
    try {
      const result = await attempt();
      signal?.throwIfAborted();
      if (!result || typeof result.name !== "string" || !result.name.trim() ||
        typeof result.group !== "string" || !result.group.trim() ||
        !Array.isArray(result.tags) || !result.tags.length || result.tags.some((tag) => typeof tag !== "string" || !tag.trim())) {
        throw new Error("识图结果格式不对");
      }
      return result;
    } catch (error) {
      if (tries === 1 || signal?.aborted) throw error;
    }
  }
}
