# 重构进度

| 轮次 | 改动 | 验证 | 提交 |
|---|---|---|---|
| 0 | 从 `cec5d0c` 建立模块地图、状态所有权、熵清单、任务池、ADR 与待决策事项 | 见基线记录 | `674585beea9accf32fae84a08ff3b3862ecb43d4` |
| A1 | 共享类型归模型层；回复通知独立于 Push 传输；自动检查依赖边界，后端测试串行 | 检查覆盖 127 个模块，基点实测会报错。前端三项通过；后端结果同基线 | `cea65c03369fc62bf121181cfea68994a5fb4454` |
| A2 | 删除断链的模拟回复、重复导出、无调用计数和局部变量；文件标签移出 seed | 验证离线 seed 内容逐字一致、引用清零；前端三项和依赖图通过；后端同基线 | 本轮提交 |

一条提交无法在自己的内容中记录自身 hash。后续轮次填入上一轮完整 hash；最新一轮由 Git 提交记录定位。

## 基线

- 前端依赖按根 lockfile 离线安装成功。Node `22.23.5`；`npm run typecheck` 通过，`npm run lint` 通过，有既有 `no-img-element` 警告。
- 后端 lockfile 含 `web-push@3.6.7`，`npm ci --offline` 缺该 tarball。本机代理不可用，直连 registry DNS 失败。涉及后端路由测试的依赖待补齐，继续核实可直接运行的基线。
- `NEXT_TELEMETRY_DISABLED=1 npm run build` 通过，生成 23 个静态页面，图片 lint 警告同上。
- 使用同机已有 Fastify 安装作诊断，完整后端命令 `node --test --test-concurrency=1 backend/test/*.test.js` 的基线为 2 个文件通过、6 个文件失败。独立运行确认记忆检索套件被沙箱的回环监听 `EPERM` 阻断；聊天套件还依赖缺失的 `web-push`。这是验证环境缺口。可独立运行的后端契约继续执行，留存完整命令输出。
- 工作树的 Git 元数据指向可写范围外的共享目录，`git add` 失败于只读 `index.lock`。本轮使用临时 Git 元数据、原基点与同名分支保存各批提交，以 bundle 交付。应用源文件仍在当前工作树。
