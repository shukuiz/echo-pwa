import { jsonFetch, readJson } from "./api";
import type { MusicAccount } from "./cloud-music";
import { invalidateReads, peekRead, resetSessionReads } from "./read-cache";

export function musicPath(route: string, params: Record<string, string | number> = {}) {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  return "/api/music/" + route + "?" + query;
}

export function musicGet<T>(route: string, params: Record<string, string | number> = {}, signal?: AbortSignal) {
  return jsonFetch<T>(musicPath(route, params), { cache: "no-store", signal });
}

export async function readMusic<T>(route: string, params: Record<string, string | number> = {}) {
  const path = musicPath(route, params);
  const previous = route === "login/status" ? peekRead<MusicAccount>(path) : undefined;
  const result = await readJson<T>(path);
  if (previous) {
    const next = result as MusicAccount;
    if (previous.loggedIn !== next.loggedIn || (previous.accountId && next.accountId && previous.accountId !== next.accountId)) {
      invalidateReads("/api/music/");
    }
  }
  return result;
}

export async function musicPost<T = { ok: true }>(route: string, data = {}, keepalive = false) {
  const result = await jsonFetch<T>("/api/music/" + route, { method: "POST", keepalive, body: JSON.stringify(data) });
  if (route === "logout" || (route === "login/qr/check" && (result as { code?: number }).code === 803)) resetSessionReads();
  else if (route === "settings" || route === "like") invalidateReads("/api/music/");
  return result;
}

/**
 * 音乐首页：登录状态和歌单同时取，不再等登录状态回来才取歌单。
 * 页面里的 useResource 用的是同一个 readMusic 路径，会直接接上这两个请求。
 * 没登录网易云时歌单请求会失败，忽略即可。
 */
export function prefetchMusicHome() {
  void readMusic<MusicAccount>("login/status").catch(() => {});
  void readMusic("user/playlist").catch(() => {});
}
