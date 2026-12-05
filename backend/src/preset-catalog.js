const opening = [
  ["manual", "祂的说明书", "设置里的角色说明书"],
  ["persona", "人设记忆", "记忆本里未归档的人设记忆"],
  ["memory", "文字记忆", "记忆本里未归档的文字记忆"],
  ["aboutYou", "关于你", "关于你的长期记事"],
  ["aboutUs", "关于你们", "你们的约定和大事"],
  ["today", "今天", "后端的今日记事（today.md）"],
  ["summary", "今日总结记忆", "记忆本里未归档的总结"],
  ["continuity", "上一窗的续接资料", "换窗时随普通接口带入的资料"],
  ["constantBooks", "常驻世界书", "当前聊天窗已启用的世界书"],
  ["skills", "可用技能清单 / 场景提示", "技能库里的可用技能，或当前场景的说明"],
  ["actions", "聊天里的功能提示", "聊天动作、相册、通话、搜索和写信的使用说明"],
  ["cot", "思考设置", "设置中附加的思考提示词"],
];
const tail = [
  ["triggeredBooks", "关键词触发的世界书", "最近聊天命中的世界书条目"],
  ["selectedSkills", "这轮选中的技能", "当前聊天中手动选中的技能"],
  ["album", "相册提示", "祂存过的截图文字清单，以及本轮的相册提示"],
  ["music", "音乐和一起听", "音乐记忆、正在播放和一起听房间"],
  ["expressions", "表情包清单", "本轮可用的表情包和相关提示"],
  ["letter", "引用的信件", "本轮消息带来的邮局来信"],
  ["now", "现在几点", "后端时区下的当前日期和时间。预设有自定义内容或改过内置项时才加入"],
];

export const presetCatalog = [...opening.map(row => [...row, "opening"]), ...tail.map(row => [...row, "tail"])]
  .map(([id, name, source, section]) => ({ id, name, source, section }));
export const builtinEntries = presetCatalog.map(({ id, section }) => ({ id, section, enabled: true }));
export const builtinById = new Map(builtinEntries.map(entry => [entry.id, entry]));
