# Echo 架构地图

基点为生产分支的 `cec5d0c`。这份地图记录当前所有权，以及重构必须保留的兼容边界。

## 入口与模块

| 层 | 模块 | 职责 |
|---|---|---|
| PWA 壳 | `app/layout.tsx`、`components/AuthGate.tsx`、`PWARegister`、`PushPresence`、`UpdateNotes` | 首屏主题、鉴权挂载、SW 注册和升级门槛、前后台在场、首次展示与按需打开更新公告 |
| 桌面和外观 | 首页、`components/home/*`、`components/glass/*`、`components/beauty/*`、`lib/beauty.tsx`、`color`、`ball`、全局和主题 CSS | 桌面网格、小部件、壁纸与玻璃合成、用户美化、悬浮球 |
| 对话 | `app/chat/`、`components/chat/*`、`lib/generation.ts`、`chat-history`、`chat-presentation`、`echo-actions`、`shot`、`wav` | 当前聊天、流式回复与回前台接续、思考翻译、气泡/截图、附件、语音和电话、窗口归档与换窗 |
| 个人资料 | 记忆本、提醒、文件、收藏、相册、世界书页面；`lib/memory`、`favorites`、`worldbook`、`idb`、`docx`、`parseTime` | 资料编辑和本地兜底，资料导入、预览、导出；世界书启用记录按窗管理 |
| 聊天预设 | `app/preset`、`lib/prompt-preset`、`routes/prompt-presets`、`prompt-presets`、`preset-catalog`、`preset-prompt`、`task-preset` | 条目编辑、发送预览、连接绑定、导入导出。后端按连接选择预设，普通聊天和 Codex 共用来源目录，后台写作任务共用可用的固定区条目 |
| 设置与工具 | 设置及子页、工作台、tokens、主动消息页面；`lib/presets`、`tokens`、`push` | 聊天连接与模型预设、记忆模型、语音、思考、等待、说明书、配额与用量、通知与主动消息 |
| 浏览器数据边界 | `lib/api.ts`、`lib/model.ts`、`lib/store.tsx`、`settings-sync`、`browser-preferences`、`public/sw.js` | JSON、流和二进制 HTTP 客户端；共享画面状态及持久化；SW 安装、网络/缓存策略、推送和点击 |
| Fastify 入口 | `backend/server.js`、`src/auth.js`、`src/routes/*` | 入口装配、健康检查、鉴权或 CORS、路由契约与入参处理 |
| 回复编排 | `routes/chat.js`、`chat-reply`、`reply-notification`、`prompt`、`thinking`、`inner-voice`、`generations`、`reply-errors`、`timeouts`、`usage`、`skills`、`websearch` | API 和 Codex 两条通路、提示词/世界书/技能、模型串流、心声小纸条提取、可脱离页面的生成、超时/取消/分类、用量记录 |
| 换窗与模型 | `windows`、`windows-store`、`chat-store`、`config`、`codex`、`serein-client` | 当前窗写入与归档、续接选择、Serein 网关/记忆核心 HTTP、Codex JSON-RPC 及线程、普通 API 连接配置 |
| 外部适配 | `voice`、`translate-thought`、`memory-recall`、`memory-model-config`、`shared-memory`、`serein-memory.py` | MiniMax、Google/MyMemory、向量检索和重排、可选 Serein SQLite 共享记忆 |
| 落盘与通知 | `storage`、`worldbooks`、资源路由、`push`、`proactive` | JSON/Markdown 初始化、读写和索引，Web Push/VAPID、在场状态、主动消息调度、决定、撰写和记录 |
| 构建工具 | 两份 npm lockfile、Next/Tailwind/PostCSS、`scripts/serve.js`、浏览器脚本、Node 测试 | 前后端各自安装，Next 重写或托管转发，单端口入口，自动化验证 |

## 依赖图

```mermaid
flowchart LR
  App["Next 路由和布局"] --> View["页面组件"]
  App --> Browser["store / API / 浏览器数据模块"]
  View --> Browser
  Browser -->|"HTTP / JSON / NDJSON / Blob"| Routes["Fastify 路由"]
  SW["Service Worker"] -->|"订阅更新"| Routes
  Routes --> Domain["回复 / 窗口 / 记忆 / 通知"]
  Domain --> Storage["JSON / MD / 进程状态"]
  Domain --> Adapters["模型 HTTP / Codex stdio / Serein / MiniMax / Web Push"]
  Adapters -->|通知| SW
```

基线静态导入的循环集中在前端类型层。运行时无对应循环，TypeScript 会擦除 type-only 边。

- `store → api → store`，API 的 `EchoSettings` 借用 UI Store 的 `Settings`。
- `store → echo-actions → store`，动作解析借用 Store 的 `Card`。
- `store → mock → store`，种子数据借用 Store 的实体。以上三个环属于同一个强连通分量。
- 后端相对模块导入未发现静态环。后端层逆向依赖有 `chat-store → windows-store` 同时取窗口索引和通用原子写盘，以及 `config → codex` 为设置默认值载入进程桥。前者只有索引依赖具有业务意义。
- SW 顶层脚本独立运行。网络与通知协议交互是一条业务链，不是模块循环。

机器检查补充发现后端运行时的 `proactive → push → import(proactive)` 环。A1 将已完成回复的推送编排放到 `reply-notification`，让基础推送仅负责订阅和发送。前端共享实体迁到 `lib/model.ts`。目前模块图无循环。

## 状态所有权

| 状态 | 权威写入者、位置与读取者 |
|---|---|
| 会话 | `auth.js`，后端内存及 `auth-sessions.json`。浏览器存 `__Host-echo-session`，AuthGate 读会话状态 |
| 前端共享快照 | `StoreProvider`，`echo-pwa-state-v3`。非登录模式保存客户端设置和离线状态、去图片与附件正文。登录模式只存明暗主题，聊天和记忆由后端同步 |
| 正在生成 | `lib/generation.ts` 持有接续用的 genId、流/轮询和 AbortController，UI 共享消息是显示快照。服务端 `generations.js` 持有结果、计时器与取消；最终结果写入聊天仓储 |
| 窗口 | `chat-store` 持有 `memory/chat.json` 和写入队列；`windows-store` 持有 `memory/windows/index.json`，归档 `windows/<id>.json`；世界书激活列表与恢复锚点在窗口索引 |
| 模型与线程 | `config.js` 持有 `memory/settings/config.json`；向量/重排另由 `memory-model-config` 持有 `memory-models.json`。Codex 进程桥持有连接/当前 turn，`codex-thread.json` 保存线程 ID。前端表单暂存编辑草稿 |
| 聊天预设 | `prompt-presets` 持有 `data/memory/prompt-presets.json`，按版本号原子保存。页面以 `echo-prompt-presets-v1` 缓存只读快照，发送在后端重新按绑定解析 |
| 记忆、提醒与提示词 | 记忆路由持有 `memory/store.json` 的两部分；开启共享时记忆条目的权威在 Serein SQLite，提醒留在 Echo。提示词用 `about-you.md`、`about-us.md`、`today.md`、说明书和未归档记忆。召回向量是进程内缓存 |
| 文件与收藏 | 文件路由持有 `memory/files/index.json` 及对应正文，世界书沿用文件仓库。收藏路由持有 `favorites.json`，非登录兜底 `echo-favorites-v1`；相册仓储持有 `album/index.json`、`album/files/` 和 `album/thumbs/`。乐会画作引用 `lehui/images/`。相册互动持有 `album/chat.json`，只存已授权的待分享引用和请求状态 |
| 美化与媒体 | 美化 Provider 持有 `echo-beauty-v1` 和 `memory/beauty.json` 备份，按 `savedAt` 同步；`echo-media` IndexedDB v1 的 `blobs` 存壁纸、桌面照片/动图、悬浮球图、附件正文和聊天图片缩略图。语音 Blob 与播放器是进程内缓存 |
| 独立终端偏好 | `echo-ball-v1` 悬浮球、`echo-chat-css-v1` 聊天样式草稿/预设、`echo-beauty-open-v1` 设置展开项、`echo-glass-guard` WebGL 保护、`echo-seen-version` 已读公告、`echo-shot-theme-v1` 截图样式 |
| 通知与主动消息 | SW 持有 CacheStorage `echo-v65`（基线 `echo-v32`） 和浏览器 push subscription；后端 `push` 持有 `vapid.json`、`push-subs.json` 和在场状态，`proactive` 持有设置、定时器、`proactive-state.json`、`proactive-log.json` |
| 使用记录 | `usage` 写用量日志，Codex 配额路由持有短时缓存。页面筛选或展开项由页面维护 |

明确兼容面包括所有上述存储名称及历史形状、Fastify HTTP 和流式协议、SW 缓存策略和系统推送；路由名、环境变量以及生产进程配置独立于内部模块组织。
