import { ApiError, blobFetch, jsonFetch } from "../api";

export type TextConnection = {
  mode: "chat" | "preset" | "custom";
  presetId?: string;
  url?: string;
  apiKey?: string;
  model?: string;
  chatConnection?: string;
  chatModel?: string;
};

export type ErbianContext = {
  character: string;
  self: string;
  card: string;
  connection: string;
  voice: {
    voiceId: string;
    ttsModel: string;
    speed: number;
    configured: boolean;
    cacheKey: string;
    presets?: { id: string; name: string }[];
  };
};

function relayError(error: unknown): never {
  if (error instanceof ApiError && error.status === 0) throw new Error("无法连接后端，请检查网络后再试。");
  throw error;
}

function post<T>(path: string, body: object, signal?: AbortSignal) {
  return jsonFetch<T>(`/api/erbian/${path}`, {
    method: "POST", body: JSON.stringify(body), signal, cache: "no-store",
  }).catch(relayError);
}

export function getErbianContext(connection?: string, model?: string) {
  const query = new URLSearchParams();
  if (connection) query.set("chatConnection", connection);
  if (model) query.set("chatModel", model);
  return jsonFetch<ErbianContext>("/api/erbian/context" + (query.size ? "?" + query : ""), { cache: "no-store" });
}

export async function askErbian(connection: TextConnection, prompt: { system: string; user: string }, signal?: AbortSignal) {
  const { text } = await post<{ text: string }>("text", { connection, ...prompt }, signal);
  return text;
}

export const getErbianModels = (connection: TextConnection, signal?: AbortSignal) =>
  post<{ models: string[] }>("models", { connection }, signal);

export const testErbianConnection = (connection: TextConnection, signal?: AbortSignal) =>
  post<{ ok: true }>("test", { connection }, signal);

export function synthesize(text: string, voiceId?: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return blobFetch("/api/erbian/tts", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voiceId }), signal, cache: "no-store",
  }).catch((error) => {
    signal?.throwIfAborted();
    return relayError(error);
  });
}
