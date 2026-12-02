import type { FileItem, MemoryItem, Msg, Reminder } from "./model";
import type { Favorite } from "./api";

const now = Date.now();
const H = 3600_000;

export const seedMessages: Msg[] = [
  { id: "m1", role: "echo", text: "早上好呀 (´•ω•`) 今天也一起慢慢来。", status: "done", at: now - 3 * H },
  { id: "m2", role: "user", text: "帮我记一下，晚上九点要洗衣服", status: "done", at: now - 2.9 * H },
  { id: "m3", role: "echo", text: "记好啦，今晚 21:00 提醒你洗衣服 ₍ᐢ•ﻌ•ᐢ₎", status: "done", at: now - 2.9 * H },
];

// 记忆本的本地样例（后端连不上时）：字段对齐 Serein 的 Scene / Event / 喜好
export const seedMemory: MemoryItem[] = [
  { id: "p1", tab: "persona", kind: "persona", title: "echo 的性格", text: "温柔、话不多，喜欢用颜文字，说话像雾天里的风铃。", pinned: true, importance: 5, status: "active", createdAt: now - 72 * H, updatedAt: now - 48 * H },
  { id: "p2", tab: "persona", kind: "persona", title: "称呼", text: "叫我「小雾」，不要叫全名。", pinned: false, importance: 4, status: "active", createdAt: now - 40 * H, updatedAt: now - 30 * H },
  { id: "t1", tab: "text", kind: "scene", title: "喜欢的音乐", text: "她说下雨天最想听 wave to earth 的 love.，还把 boynextdoor 的新歌循环了一整晚。", cues: ["下雨天", "音乐", "wave to earth"], domain: "日常", pinned: true, importance: 3, status: "active", createdAt: now - 26 * H, updatedAt: now - 20 * H },
  { id: "t2", tab: "text", kind: "preference", title: "口味", text: "不吃香菜，奶茶三分糖去冰。", preference: { subject: "user", polarity: "dislike", keywords: ["香菜", "奶茶"], reason: "点外卖时说过好几次" }, pinned: false, importance: 3, status: "active", createdAt: now - 12 * H, updatedAt: now - 10 * H },
  { id: "s1", tab: "summary", kind: "event", title: "今日总结", text: "上午整理了 Aidoku 图源，下午搭了 echo 的界面草稿，晚上记得洗衣服。", cues: ["echo 界面", "洗衣服"], pinned: false, importance: 2, status: "active", date: new Date(now).toISOString().slice(0, 10), createdAt: now - 2 * H, updatedAt: now - 1 * H },
];

export const seedFavorites: Favorite[] = [
  {
    id: "fav-demo", title: "记好啦，今晚 21:00 提醒你洗衣服", note: "", source: "chat", createdAt: now - 2.8 * H,
    messages: [
      { id: "m2", role: "user", text: "帮我记一下，晚上九点要洗衣服", at: now - 2.9 * H },
      { id: "m3", role: "echo", text: "记好啦，今晚 21:00 提醒你洗衣服 ₍ᐢ•ﻌ•ᐢ₎", at: now - 2.9 * H },
    ],
  },
];

export const seedReminders: Reminder[] = [
  { id: "r1", text: "洗衣服", time: todayAt(21, 0), done: false, pinned: false },
  { id: "r2", text: "交设计稿", time: todayAt(10, 0) + 24 * H, done: false, pinned: true },
  { id: "r3", text: "给植物浇水", time: todayAt(8, 30), done: true, pinned: false },
];

export const seedFiles: FileItem[] = [
  {
    id: "f1", kind: "worldbook", name: "雾中山寺 · 世界书.md", via: "Claude Code", at: now - 26 * H,
    content: "# 雾中山寺\n\n## 地点\n终年起雾的山寺，钟声能穿过三重雾。\n\n## 规则\n雾浓时说出的话会被风铃记住。\n\n## 人物\n守钟人「echo」，只在雨天说话。\n\n## 关键词\n雾、风铃、樱、旧钟",
  },
  {
    id: "f2", kind: "preset", name: "echo 温柔模式 · 预设.json", via: "Claude Code", at: now - 20 * H,
    content: '{\n  "name": "echo 温柔模式",\n  "tone": "温柔、简短、带颜文字",\n  "call_user": "小雾",\n  "avoid": ["说教", "长段落"]\n}',
  },
  {
    id: "f3", kind: "miniapp", name: "樱色番茄钟.html", via: "Codex", at: now - 5 * H,
    content: "<!-- 樱色番茄钟 -->\n<button id=start>开始</button>\n<div id=t>25:00</div>\n<script>/* 25 分钟专注 + 5 分钟休息 */</script>",
  },
];

function todayAt(h: number, m: number) {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
