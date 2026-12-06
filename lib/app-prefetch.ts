// 手指一按下 App 图标就开始取它首屏要的数据。页面挂载时用的是同一个读取函数，
// 会直接接上这个进行中的请求（lib/read-cache.ts 合并 + 5 秒内复用），不会多发一次，也不会显示旧数据。
import { albumList, api } from "./api";
import type { AppId } from "./desktop";
import { lehuiApi } from "./lehui";
import { mailApi } from "./mail";
import { prefetchMusicHome } from "./music-api";

const quiet = (work: () => Promise<unknown>) => () => { void work().catch(() => {}); };

const PREFETCH: Partial<Record<AppId, () => void>> = {
  chat: quiet(() => api.getHistory()),
  music: () => prefetchMusicHome(),
  mail: quiet(() => mailApi.inbox()),
  lehui: quiet(() => lehuiApi.worlds()),
  album: quiet(() => albumList()),
  favorites: quiet(() => api.getFavoritePage()),
  files: quiet(() => api.listFiles()),
  worldbook: quiet(() => api.getWorldbooks()),
  memory: quiet(() => api.getMemory()),
  remind: quiet(() => api.getMemory()),
  workbench: quiet(() => api.getSkills()),
  proactive: quiet(() => api.getProactive()),
  tokens: quiet(() => api.getUsage(7)),
  preset: quiet(() => api.getPromptPresets()),
  settings: quiet(() => Promise.allSettled([api.getSettings(), api.getUsage(1), api.getWorldbooks()])),
};

let last = { app: "", at: 0 };
export function prefetchApp(app: AppId) {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const now = Date.now();
  if (last.app === app && now - last.at < 1_000) return; // 同一个图标连按只发一次
  last = { app, at: now };
  PREFETCH[app]?.();
}
