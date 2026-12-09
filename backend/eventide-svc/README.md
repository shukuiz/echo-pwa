# 晚潮 Eventide

Echo 每轮普通聊天可以向本机晚潮服务取一张隐藏的身体状态卡。服务只推进已选角色的身体周期，并按角色分别保存状态。

在 `backend/eventide-svc/` 下运行 `./setup.sh` 创建虚拟环境并通过代理安装 Eventide，然后用 `.venv/bin/python server.py` 启动。服务监听 `127.0.0.1:18230`。同目录的 `eventide-svc.service` 是 systemd 单元草稿。

- `GET /health` 检查服务是否启动。
- `POST /tick_render` 接受 `roleId`、ISO 时间 `now`、上一条用户消息时间 `lastUserMessageAt`（可为 `null`）和 `adult` 布尔值，返回 `card`、`payload`、`cycle`。
- `GET /state?roleId=default` 返回该角色最近一次保存的 `payload`、周期键 `cycle`、事件键 `activeEvent`。首次聊天前各字段为 `null`。

状态保存在 `backend/data/eventide/`。如使用 `ECHO_DATA_DIR`，后端和晚潮服务应使用同一个值。成人模式对应 Eventide 的 `adult_private_mode_enabled`，上游在梦境触发时使用这个设置。

依赖 [Eventide](https://github.com/chuli1122/Eventide)，采用 [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0/)，供个人非商业使用。

Required Notice: Copyright 2026 Chuli (@chuli1122)
