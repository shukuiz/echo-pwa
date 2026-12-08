// 首屏脚本和 React 持久化共用的浏览器偏好合约。
export const STATE_STORAGE_KEY = "echo-pwa-state-v3";
export const CHAT_CACHE_KEY = "echo-chat-last-v1";
export const BEAUTY_STORAGE_KEY = "echo-beauty-v1";
export const THEME_COLORS = { light: "#e2e0df", dark: "#1c1b1e" } as const;

export const earlyThemeScript = `try {
  var s = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_STORAGE_KEY)}) || '{}');
  if (s.theme === 'dark') document.documentElement.classList.add('dark');
} catch {}
try {
  var b = JSON.parse(localStorage.getItem(${JSON.stringify(BEAUTY_STORAGE_KEY)}) || '{}');
  var c = document.documentElement.classList;
  c.add(b.theme === 'real' ? 'th-real' : 'th-glass');
  if (b.font === 'song') c.add(b.songOrig ? 'f-ipa' : 'f-song');
} catch {}`;
