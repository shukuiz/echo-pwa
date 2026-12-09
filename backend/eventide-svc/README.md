# 晚潮 Eventide

Echo 每轮普通聊天可以向本机晚潮服务取一张隐藏的身体状态卡。服务按角色保存周期、事件、互动结算和最近一次梦境。

在 `backend/eventide-svc/` 下运行 `./setup.sh` 创建虚拟环境并通过代理安装 Eventide，然后用 `.venv/bin/python server.py` 启动。服务监听 `127.0.0.1:18230`。同目录的 `eventide-svc.service` 是 systemd 单元草稿。

- `GET /health` 检查服务是否启动。
- `POST /tick_render` 接受 `roleId`、ISO 时间 `now`、上一条用户消息时间 `lastUserMessageAt`（可为 `null`）和 `adult` 布尔值。可传 `userText`、`callWords`（逗号分隔）和 `recentReplies`。如果输入带语音来源，可传 `inputType: "voice"` 和 `transcript`。按默认触发表推进后返回 `card`、`payload`、`cycle`、`cycleName`、`activeEvent` 和 `activeEventName`。
- `POST /settle_prompt` 接受 `roleId`、`userText` 和 `replyText`，返回库的默认结算提示词 `{prompt}`。
- `POST /settle` 接受相同的互动字段、`now` 和 `settlement`。结算为 `null` 时只按时间推进。可传 `settlementId` 去重。返回 `{applied}`。
- `POST /dream_check` 接受 `roleId`、`now`、`lastUserMessageAt` 和可选的 `adult`，返回 `{dream: {id, seed, prompt}}` 或 `{dream: null}`。Echo 用固定的中等强度梦种。梦触发后接入现有主动消息流程。
- `POST /dream_complete` 在主动消息落盘后接收 `roleId`、`dreamId`、`now`、`text`、`summary` 和 `tags`。确认库的梦境冷却，并写回梦后影响。
- `GET /state?roleId=default` 读取该角色最近保存的状态、周期名和未过期事件名。Echo 经 `GET /api/eventide/state` 向设置页提供当前角色的名字和七项档位。

状态保存在 `backend/data/eventide/`。如使用 `ECHO_DATA_DIR` 或 `ECHO_TZ`，后端和晚潮服务应使用同一个值。时间窗口默认使用上海时区。成人模式对应 Eventide 的 `adult_private_mode_enabled`。

默认触发表里没有量化的条件由 Echo 补足：两条用户消息相隔少于半小时算连续回应，至少一小时算久未回应。信息素紊乱参考半小时内一次事件检查，热度升高或控制力降低至少 10 点算快速变化。

依赖 [Eventide](https://github.com/chuli1122/Eventide)，采用 [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0/)，供个人非商业使用。

Required Notice: Copyright 2026 Chuli (@chuli1122)
