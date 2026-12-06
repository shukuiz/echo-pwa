# Echo 项目记忆（跨会话）

> 给任何新会话的 AI：接手 echo 相关任务前先读这份。它解决「换个对话框就不认识项目」的问题。
> 维护方式：有重大变更时追加，不要整篇重写。最近更新 2026-11-27。

## 项目是什么

echo 是用户的个人 AI 陪伴 PWA：前端 Next.js 部署在 Vercel，后端 Fastify 跑在用户自己的 VPS 上，可切换「普通 API 模式」与「Codex 模式」（调用本机 codex CLI）。用户一个人用，偏向简单、不折腾、不为功能引入额外存储。

## 机器与目录（最容易搞错的一条）

- VPS：`agent@187.53.84.149`，2 核 / 2GB / **无 swap**，已开免密 sudo。
- **线上后端真实位置** `/root/companion/echo-service`，systemd 单元 `echo-backend`，端口 8787，**以 root 运行**。
- `~/echo-pwa` 只是前端副本。改后端必须改 `/root/companion/echo-service` 那一份，并 `systemctl restart echo-backend`。
- 判断「改的是副本还是线上」的方法是看 systemd 单元的 `WorkingDirectory`，不要凭目录名猜。

## 网络出口（决定 Codex 能不能用）

- VPS 在香港葵涌（Ctcsci Tech），**整个 IP 段被 Cloudflare 拉黑**：`chatgpt.com` 与 `api.openai.com` 一律 403，返回 WAF 页「If you are using a VPN, try turning it off」。
- **Cloudflare WARP 无效**：其香港出口在同一黑名单，换境外接入点直接连不上。已卸载，别重装。
- 解法：本地代理 `socks5h://127.0.0.1:7890`（用户自配，2026-11-27 验证 Codex 恢复）。
- 后端通过 `/etc/systemd/system/echo-backend.service.d/proxy.conf`（600 权限）持久化代理环境变量。
- 两个硬约束：必须 `socks5h://`（远端解析）而非 `socks5://`；`NO_PROXY=127.0.0.1,localhost,::1` 不能删，否则后端连不上本机 serein MCP（127.0.0.1:18217），Codex 直接废。

## Codex 使用规则

- `codex exec` 必须带 `--sandbox workspace-write`。默认 `read-only` 时 `apply_patch` 全被拒，表现为「一直在读文件、从不产出改动」。
- **绝不用 `timeout` 硬杀**：只杀前台客户端，任务半途死，还会留 `codex app-server` 孤儿进程。
- 一次只跑一个任务（2GB 无 swap，并发即 OOM）。
- 任务书写成工单：点名改哪几个文件、逐条要求、给验收命令。指令含糊会让它读文件读满超时。
- 额度查法：读 `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` 里的 `rate_limits`（`used_percent`、`resets_at`）。agent 与 root 两个用户 account_id 相同，共用一份周额度。
- 2026-11-27 快照：已用 11%，重置 12-01 21:50。

## 仓库与发布

- 仓库 `shukuiz/echo-pwa`（公开）。**生产分支 `feat/echo-window`**，不是 main；工作分支 `feat/echo-memory-rerank-api`。
- 生产域名 `echo-pwa-eight.vercel.app`，Vercel 项目 `echo-pwa`，推分支后自动部署。
- **判断线上版本只看 `https://echo-pwa-eight.vercel.app/sw.js` 里的 `echo-vNN`**，别看页面文字：CDN 会缓存几十小时，页面看着新其实是旧的。
- 历史坑：曾出现「生产 deployment 被钉住」，推分支只生成 Preview，必须 Promote to Production 才切别名。2026-11-27 后恢复自动跟随。
- 推送需要 GitHub token。**不要在对话里贴 token**，也不要写进脚本或仓库。

## 版本三件套（每次发版必须同时改）

1. `lib/version.ts`：`APP_VERSION` 递增 + `CHANGELOG` 顶部插一条
2. `lib/release.ts`：`version` / `title` / `changes`，驱动更新弹窗
3. `public/sw.js`：`const CACHE = "echo-vNN"` 递增，否则手机上永远拿旧缓存

漏掉第 3 条最常见：代码上线了，手机端还是旧版。

## 已实现功能与实现口径

- **分气泡**：只拆 AI 回复，≤120 字且 ≤5 句才按句拆，逐个冒出带停顿；`settings.splitBubbles` 可关。
- **收图**：前端 `compressImage` 长边≤1280、JPEG 0.78；base64 只随单次请求走，**不入库、不落盘、不写 localStorage**。后端按接口类型输出 `image_url`（chat/completions）或 `input_image`（responses）两种多模态格式，历史消息里的图不重发。
- **文件收发**：`/api/attach/extract`，文本直读、`pdf-parse@2.4.5`（v1 在 Node 22 加载失败）、`mammoth` 读 docx；上限 3MB / 20 万字；文件读完即弃，不存储；无文字层 PDF 明确报错而非塞乱码给模型。
- **语音**：MiniMax TTS `t2a_v2` / ASR `speech_to_text`，key 与 GroupId 在**设置 → 语音**由用户自己填。录音不使用 MediaRecorder（MiniMax 不收 webm），自写 PCM→16k 单声道 WAV，60 秒自动停，iOS 需先 `resume()` AudioContext。
- **思考翻译**：完全免费，不消耗用户模型额度。主用 Google `clients5.google.com/translate_a/t`，兜底 MyMemory；`needsTranslation` 对中文直接跳过；前端**展开思考框才发请求**，结果缓存，可切「看原文 / 看译文」。旧的 Cloudflare 方案是死代码，已删除。
- **思考框修复**：`backend/src/thinking.js` 的 `ThinkSplitter.push()` 在 `this.started === true` 时必须保留 `<think>` / `</think>` 原样，否则正文会断在「不过」。

## 沟通与交付习惯

- 用户要**结论 + 表格**，不要长篇；术语翻成大白话（他明确说过「说人话」）。
- 他明确提过的边界：功能接在 echo 里、别为存图复杂化、MiniMax 的 key 由他自己在设置页填、做完要发更新公告（`lib/release.ts`）。
- 改完后端必须重启服务并**实测一条**，不要只报「已部署」。

## 0.22.0 音乐桌面、悬浮歌词和音乐记忆

- 本地与网易云小组件共享六种样式，各自沿用已有播放状态。旧组件进入 A 款 4×2。悬浮歌词设置存在本机 `echo-floating-lyrics-v1`，播放进度从布局级音频元素读取。
- 一起听可以切到桌面，房间菜单的「结束一起听」才关闭房间并生成世界书「音乐记忆」。房间里常驻，主聊天依本次消息里的关键词注入。
- 收听反常每天按 `ECHO_TZ` 的当地 05:00 结算。聊天和主动消息最多读取近三天的一条小记。开关在音乐设置。聊天附件原件存在本机 IndexedDB，后端历史保存文件名、大小等元资料。

## 0.24.0 邮局

- 桌面打开「邮局」。可以请角色写信，也可以只留在邮局。角色自己想写时先登记，随机等 1–6 小时。默认久未见 48 小时，一个空窗只写一封。还可以设置纪念日和每周指定一天 21:00 后写信。
- 定时任务每 10 分钟检查一次，按上海时间计算。默认每天 1 封、每周 3 封（周一开始），同一缘由隔至少 24 小时。免打扰默认 00:00–08:00，待寄顺延。手动写信和仅存邮局的信也占写信额度。重发使用原信。测试信单独发送。
- 需要新版并已开启登录的 Echo 后端。在「邮局 → 设置」填收件邮箱及有发送权限的 Resend API Key，后端通过 socks5h 代理请求 Resend。固定发件地址 `onboarding@resend.dev` 只支持寄给 Resend 账号的邮箱。邮件内链接取 `ECHO_FRONTEND_URL`、`ECHO_APP_URL` 或 `ECHO_AUTH_ORIGIN`。

## 0.31.0 邮局：写信、仿真信纸、往来、信件记忆

- 列表 `GET /api/mail?summary=1` 只给摘要（含她的信 `sent`、待寄、额度），正文点开 `GET /api/mail/:id` 再拿；前端读过的信存 IndexedDB `echo-mail`（不走 SW）。旧后端没有 `summary` 字段时前端自动回退老接口。
- 信纸编号前后端一致：`backend/src/mail/stationery.js` ↔ `lib/stationery.ts`，样子全在 `components/mail/Stationery.tsx` + `stationery.css`。周屿的信写信时随机一套存进 `letter.stationery`；老信按 id 稳定哈希。
- 她写的信：`POST /api/mail/send`，存 `data/mail/outbox.json`（`state.json` 结构不动）。回信是 `reason: "reply"` 的待寄任务，不占限频；慢寄 1–4 小时，落进免打扰推到结束时间。
- 每封信送达后总结 1–2 句写进记忆（tab `summary`、kind `event`、`source.type = "letter"`、`source.letterId`；Serein 模式用 `operation: echo-letter:<id>` 去重）。聊天时 `letterChatContext` 按关键词 + 复用 `createMemoryRecall` 向量召回，最多注入 2 封原文（每封 ≤3000 字）。
