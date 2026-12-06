# echo 后端（P0）

## 带登录保护的部署

有公网入口的部署应先启用登录保护。后端配置写入服务自己的 `.env`，不要提交文件。将 `ECHO_HOST` 设为 `127.0.0.1`，把 `ECHO_AUTH_ORIGIN` 设为用户打开 Echo 的 HTTPS 来源（只含协议和主机，不要末尾斜杠），并为 `ECHO_AUTH_PASSWORD` 设置单独生成的至少 20 个字符的密码。Node.js 22 可用 `node --env-file=.env server.js` 加载该文件。

构建前端时设 `NEXT_PUBLIC_ECHO_AUTH=1`。前端托管配置把同源的 `/api/*` 转发到后端 HTTPS 入口，保留路径、Cookie、Set-Cookie 和浏览器 Origin。登录密码与模型 API Key 应分别配置。启用登录时，旧版的跨域直连关闭，私有 API 不缓存，后端重启会要求重新登录。

轻量后端，适配 4 GiB 内存的 Altare 常开。提供四个接口：聊天转发、记忆读写、文件读写、工具调用（预留）。数据全部落盘为纯文本/JSON，无数据库。

## 目录结构

```
backend/
  server.js              入口（Fastify，零重型依赖）
  src/
    storage.js           数据目录初始化 + 文件读写工具（DATA_DIR 单点定义）
    config.js            配置读写（Key 只存后端）
    prompt.js            System Prompt 拼接
    routes/
      chat.js           聊天流式转发
      memory.js         记忆 + 提醒读写
      files.js          文件读写
      tools.js          工具调用（预留）
      settings.js       设置读写 + 测试连接
  data/                  数据根目录（首次启动自动生成）
    AGENTS.md           说明书（给 Codex）
    CLAUDE.md           说明书（给 Claude Code，内容同步）
    memory/
      about-you.md      你的喜好/习惯
      about-us.md       你们聊过的大事/约定
      today.md          今天发生了什么
      diary/            每日总结（按日期）
      files/            预设/世界书/小应用 + index.json
      settings/config.json   聊天连接的 API Key / 代理地址
      store.json        结构化记忆 + 提醒
      chat.json         聊天记录
```

## 启动

```bash
cd backend
npm install
npm start          # 默认监听 0.0.0.0:8787
```

环境变量（可选）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `ECHO_PORT` | `8787` | 后端端口 |
| `ECHO_HOST` | `0.0.0.0` | 监听地址 |
| `ECHO_DATA_DIR` | `backend/data` | 数据目录 |
| `ECHO_SEREIN_API_BASE` | `http://127.0.0.1:18217/v1` | 使用其他 Serein 地址时，填写可信的聊天接口地址。自定义连接名称使用 `Serein` |
| `ECHO_SEREIN_SETTINGS_URL` | 空 | 可选的 Serein 控制台 HTTPS 设置页地址，供 Echo 设置页跳转 |

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET/POST | `/api/chat` | 聊天历史 / 流式聊天（可带 `ids: {user, echo}` 让前后端消息 id 一致；`regenerate: true` 不重复存用户消息）|
| GET/POST/PUT/DELETE | `/api/memory` | 记忆读写（`/api/memory/:id` 改/删）|
| POST | `/api/memory/recall` | 先按向量筛选，再对记忆候选重排（未配置模型回 503）|
| DELETE | `/api/chat/messages` | 批量删除聊天记录 `{ ids }`（多选删除、重新生成前删旧回复）|
| GET/POST/PUT/DELETE | `/api/favorites` | 收藏本（`/api/favorites/:id` 改/删），存 `memory/favorites.json` |
| GET/PUT | `/api/beauty` | 美化设置云端备份（只收更新的 `savedAt`），存 `memory/beauty.json` |
| GET/POST/DELETE | `/api/files` | 文件读写（`/api/files/:id` 读/删）|
| GET/POST | `/api/tools` | 工具调用（P1 接入 MCP，现为占位）|
| GET/PUT | `/api/settings` | 设置读写（Key 脱敏返回）|
| POST | `/api/settings/test` | 测试连接 |
| POST | `/api/settings/chat-models` | 拉取聊天连接草稿的候选模型 |

## 记忆向量召回与重排

在 Echo 的「设置 → 记忆检索」分别填写 Echo 向量和重排模型的完整接口地址、模型名及可选 API Key。保存立即生效，每个模型都可以独立测试。测试发送固定示例文案。刷新页面后，API Key 以掩码呈现。更换端点时，原端点的 Key 不会随地址迁移。地址支持 HTTPS 或本机 HTTP。

当前聊天连接使用受信任的 Serein 地址时，「记忆检索」会引导用户进入 Serein 设置。Echo 的 `/api/memory/recall` 使用独立的 Echo 向量和重排配置。

已有服务端环境配置也可继续使用。设置页第一次保存某个模型后，已保存的配置优先。

| 变量 | 用途 |
|---|---|
| `ECHO_EMBEDDING_URL` | 向量端点，例如 `https://embedding.example/v1/embeddings` |
| `ECHO_EMBEDDING_MODEL` | 端点支持的向量模型名 |
| `ECHO_EMBEDDING_API_KEY` | 端点要求鉴权时设置 |
| `ECHO_RERANK_URL` | 重排端点，例如 `https://reranker.example/v1/rerank` |
| `ECHO_RERANK_MODEL` | 端点支持的重排模型名 |
| `ECHO_RERANK_API_KEY` | 端点要求鉴权时设置 |
| `ECHO_RERANK_MIN_SCORE` | 重排最低相关分，范围 0–1，默认 0.65 |

向量端点接收 OpenAI 格式的批量文本，返回 `data[].index` 与 `data[].embedding`。重排端点接收 `query`、`documents`、`top_n` 和 `return_documents: false`，每条候选都要返回 `results[].index` 与范围 0–1 的 `results[].relevance_score`。启用前确认配置的服务可以接收你的记忆查询和记忆文本片段。

请求体示例为 `{"query":"备用钥匙放哪了？","limit":2}`，返回 `{"results":[{"id":"…","tab":"text","title":"…","text":"…","score":0.96}]}`，结果按重排分数降序。查询限 1000 字符，`limit` 默认 2，范围 1–20。启用 Echo 登录时，需使用已有会话 Cookie 和受信任的 Origin。

接口只检索记忆本中的文字记忆和总结。每条最多取 1200 字符用于模型调用，最多送 20 条向量候选去重排。进程内按内容缓存文档向量，新增或编辑后按需生成，删除后从结果消失。没有达标内容时返回空列表。模型未配置、请求失败或超时分别返回 503、502 或 504。调用这个接口只返回查询结果，自动带入聊天需由调用方接入。

## Key 安全

- 聊天模型 Key 存在 `data/memory/settings/config.json`。设置页保存的向量和重排 Key 存在同目录的 `memory-models.json`。这些凭据文件均由 Git 忽略。
- 后端不打印请求日志、不打印 Key；`GET /api/settings` 只回脱敏掩码。
- 聊天设置前端拿到的是掩码。钥匙串另有通过鉴权的单条密钥接口，供浏览器加密保存离线副本。
- 导出备份（前端「记忆本 → 导出」）不含 settings，天然不携带 Key。

## 钥匙串

前端开启 `NEXT_PUBLIC_ECHO_AUTH=1`，后端开启 Echo 登录并通过同源 `/api/*` 转发。余额查询需要后端能解析并访问所填 API 域名，同域公网上游最多允许 3 次重定向。建议填写 HTTPS API 地址。

`ECHO_KEYCHAIN_KEY` 可填 32 字节随机值（64 位十六进制或带填充的标准 Base64）。留空配置时请省略整个变量，后端会在首次保存密钥时生成 `keychain.key` 并记录一次提示。钥匙串密文存于 `$ECHO_DATA_DIR/keychain.json`，自动生成的主密钥在同目录。两文件都以 0600 写入。迁移时备份密文及对应主密钥，换用环境变量时须使用原主密钥。关联的聊天连接沿用 `memory/settings/config.json` 的凭据存储。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET/PUT/DELETE | `/api/keychain` | 全量读取、合并写入 `{entries}`、删除全部 |
| GET/PUT/DELETE | `/api/keychain/:id` | 读取、保存、标记删除。同步按 `updatedAt` 比较，同毫秒用 `revision` 决定顺序 |
| GET | `/api/keychain/:id/secret` | 读取单条明文密钥，可带 `?revision=` 校验版本 |
| POST | `/api/keychain/:id/balance` | 查询余额；结果缓存 60 秒 |
| POST | `/api/keychain/:id/preset` | 生成并关联聊天连接 |
| POST | `/api/keychain/import` | 从已有聊天连接导入，按 API 地址和密钥去重 |

## 前端如何连后端

前端 `lib/api.ts` 的默认后端地址为 `http://localhost:8787`，可通过 `NEXT_PUBLIC_ECHO_API` 覆盖：

```bash
# 与后端同机部署时：
NEXT_PUBLIC_ECHO_API=http://127.0.0.1:8787 npm run build

# 手机浏览器访问 Altare 时，填 Altare 的公网/内网地址：
NEXT_PUBLIC_ECHO_API=http://<altare-ip>:8787
```

## P0 验收

1. 后端跑起来，手机浏览器能打开小手机。
2. 设置页填 Key（或本地代理地址）后能真聊天，流式逐字、可停止、可重试。
3. 改一条记忆，下一条回复就用上。
4. 刷新/重启后端，聊天记录与记忆不丢，可导出备份。

## Codex 连接（ChatGPT 订阅）

设置 → 聊天连接 → 「Codex（ChatGPT 订阅）」。后端用 `backend/src/codex.js` 常驻一个 `codex app-server`（stdio JSON-RPC），这是 echo 自己按 Codex app-server 协议写的实现。

- 一条长期对话：对话 id 存在 `data/memory/settings/codex-thread.json`；每条消息只把新的用户消息发给 Codex，Codex 自己保管上下文。「新对话」清掉 id，下一条消息开新对话。
- 只读：`cwd` = 数据目录（Codex 读同一份 `AGENTS.md`），`sandbox: read-only`、`approvalPolicy: never`；Codex 想执行命令或改文件时一律拒绝。
- `AGENTS.md` 只在开新对话时被 Codex 读取（已在 codex-cli 0.172.0 上验证），改完说明书要开新对话。
- 开发者说明里附带 `about-you.md` / `about-us.md` 的有效内容（同样只在开新对话时带入）；`store.json` 记忆不注入，记忆交给 Serein MCP。
- 停止 = `turn/interrupt`；重新生成 = `thread/revert` 掉上一轮再重新问。

服务器准备：

1. `npm i -g @openai/codex`，`apt install bubblewrap`，Ubuntu 24.04 还需 `kernel.apparmor_restrict_unprivileged_userns=0`（写进 `/etc/sysctl.d/60-userns.conf`）。
2. 用后端服务的同一个系统用户登录：`codex login --device-auth`，或在 App 里点「登录 ChatGPT」。凭据在该用户的 `~/.codex`（或 `CODEX_HOME`）。
3. Serein 记忆（可选）：`codex mcp add serein --url http://127.0.0.1:18217/serein/mcp --bearer-token-env-var SEREIN_MCP_TOKEN`，并在 `~/.codex/config.toml` 的 `[mcp_servers.serein]` 里加 `default_tools_approval_mode = "approve"`。在后端 `.env` 里设 `ECHO_CODEX_SEREIN_TOKEN_FILE=/root/companion/serein/deploy/secrets/api-token`，后端启动 Codex 时从这个文件读 Gateway Key 放进 `SEREIN_MCP_TOKEN`，Key 不写进 config.toml。

可选环境变量：`ECHO_CODEX_BIN`（codex 路径，默认 `codex`）、`ECHO_CODEX_ARGS`（附加给 `codex app-server` 的参数，空格分隔，例如 `--disable apps`）、`CODEX_HOME`。

## 换窗（v0.11.0）

- 「窗口」= 一段连续的对话。当前窗口在 `data/memory/chat.json`（带 `windowId`），登记表在 `data/memory/windows/index.json`，归档的旧窗口在 `data/memory/windows/<id>.json`（只读）。第一次启动新版时，现有聊天自动成为「第 1 窗」，Serein 窗口 ID 沿用 `main`，不搬动文件。
- 换窗用 Serein 自己的功能，需要在 Serein「设置 → 功能」打开 **窗影**、**开窗续接**，并打开 `/resume` 命令（MCP `resume` 可选）。后端访问 Serein 记忆核心：
  - `ECHO_SEREIN_CORE_URL`（默认 `http://127.0.0.1:18218`）
  - `ECHO_SEREIN_TOKEN_FILE`（默认用 `ECHO_CODEX_SEREIN_TOKEN_FILE`，即 Serein 的 Gateway Key 文件）
  - `ECHO_SEREIN_GATEWAY_URL`（默认 `http://127.0.0.1:18217/v1`）：聊天连接地址等于它（或 `ECHO_SEREIN_API_BASE`）时，按 Serein 网关处理：带 `X-Serein-Window-ID`，新窗口第一条带 `/resume`。
  - `ECHO_SEREIN_HOOK_URL` 是主聊天 Hook 的实例根地址，默认 `http://127.0.0.1:18217`，填写时去掉末尾的 `/v1`。普通模型沿用所选连接，后端从上述 token 文件读取 Gateway Key。可在「设置 → 聊天连接 → 所有模型都接 Serein 记忆」关闭直连模型的召回和原话归档。
- 回复等待：`settings.timeouts = { firstToken, codexFirstToken, stall, total }`（秒），设置 → 回复等待 里改。


## 0.29.0 相册

- 新版后端沿用 `album/index.json` 和 `album/files/`。新照片同时写入 `album/thumbs/`，旧照片第一次显示时补缩略图。升级前可按原有流程备份数据目录。
- 缩略图复用前端锁定的 Next 14.2.15 随附的 Squoosh WASM 编解码器。前后端同目录运行时，在仓库根目录按 lockfile 安装即可。只部署后端目录时，将该版本的 Next 放在后端可解析的位置，或把 `ECHO_ALBUM_NEXT_DIR` 指向该 Next 包的绝对路径（目录内含 `dist/`）。
- 登录后才能请求和分享私人相册图。相册互动设置、请求结果和待分享引用保存在 `album/chat.json`。图片随所在聊天窗口的下一次新消息带进模型请求，选择的图片数据不进聊天历史。Codex 收图用临时线程，并关闭该线程的记忆工具。
- 乐会画作继续保存在 `lehui/images/`。新图附带可读的曲名或场景名，旧图从已有场景和图片文件补录。移除相册引用的记录写在原相册索引里。
