import { jsonFetch } from "./api";
export function musicGet<T>(route: string, params: Record<string, string | number> = {}, signal?: AbortSignal) {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  return jsonFetch<T>("/api/music/" + route + "?" + query, { cache: "no-store", signal });
}
export function musicPost<T = { ok: true }>(route: string, data = {}) {
  return jsonFetch<T>("/api/music/" + route, { method: "POST", body: JSON.stringify(data) });
}
