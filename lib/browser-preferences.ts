// 首屏脚本和 React 持久化共用的浏览器偏好合约。
export const STATE_STORAGE_KEY = "echo-pwa-state-v3";
export const CHAT_CACHE_KEY = "echo-chat-last-v1";
export const BEAUTY_STORAGE_KEY = "echo-beauty-v1";
export const THEME_COLORS = { light: "#e2e0df", dark: "#1c1b1e" } as const;

// 云端和本机可能以不同顺序写入同一组字段。数组顺序（如桌面布局）仍须保留。
export function preferenceSignature(value: object): string {
  return JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
}

type Theme = keyof typeof THEME_COLORS;

// 也在样式表加载前固定 iOS 恢复时看到的页面画布和浏览器配色。
function paintTheme(doc: Document, theme: Theme, colors: Record<Theme, string>) {
  const root = doc.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  root.style.backgroundColor = colors[theme];
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", colors[theme]);
}

export const applyBrowserTheme = (theme: Theme) => paintTheme(document, theme, THEME_COLORS);

export const earlyThemeScript = `(function () {
var paint = (${paintTheme.toString()});
var colors = ${JSON.stringify(THEME_COLORS)};
function savedTheme(fallback) {
  try {
    var s = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_STORAGE_KEY)}) || '{}');
    if (s.theme === 'dark' || s.theme === 'light') return s.theme;
  } catch {}
  return fallback;
}
paint(document, savedTheme('light'), colors);
function resumeTheme() {
  if (!document.hidden) paint(document, savedTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light'), colors);
}
window.addEventListener('pageshow', resumeTheme);
document.addEventListener('visibilitychange', resumeTheme);
try {
  var b = JSON.parse(localStorage.getItem(${JSON.stringify(BEAUTY_STORAGE_KEY)}) || '{}');
  var c = document.documentElement.classList;
  c.add(b.theme === 'real' ? 'th-real' : 'th-glass');
  if (b.font === 'song') c.add(b.songOrig ? 'f-ipa' : 'f-song');
} catch {}
})();`;
