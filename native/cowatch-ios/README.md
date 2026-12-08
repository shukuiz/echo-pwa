# echo 共看测试包

用 iOS 16 或更新版本的真机测试。直播插件每隔至少 3 秒抽一帧，截图长边最多 720 像素，JPEG 质量为 0.6。首帧会上传，后续与上一张上传截图的 16×16 灰度缩略图比较。平均灰度差小于满量程的 1% 时只发心跳；上次上传失败会再发截图。插件也会收集 App 播放的声音，送给新版后端听写。

## 下载和安装

1. 给测试用的 Echo 后端设置 `ECHO_COWATCH_TOKEN`，启用 Echo 登录，重启后端。GitHub 仓库的 **Settings → Secrets and variables → Actions** 里，添加同值的 `COWATCH_TOKEN`，以及 `COWATCH_SERVER_URL`（手机能访问的 Echo HTTPS 地址，末尾不用加 `/api`）。能下载 Actions 产物的人都能从 IPA 里读到默认令牌，请用单独的测试令牌，用完轮换。
2. 推送测试分支后，打开 GitHub 的 **Actions → echo 共看 iOS 测试包**，选这个分支最近一次成功运行，在 **Artifacts** 下载 `echo-cowatch-unsigned`。解开下载的 ZIP，得到 `echo-cowatch-unsigned.ipa`。下载保留 14 天。已经能在 Actions 里选到这个 workflow 时，也可以用 **Run workflow** 手动触发。
3. 在全能签导入 IPA，用你的证书和描述文件重签后安装。签名时保留并重签录屏插件。如果改主 App 的 Bundle ID，插件的 ID 也要相应改为「主 App 的新 ID + `.broadcast`」，这样 App 里的按钮才能找到它。

## 开始共看

1. 打开 **echo 共看**，核对服务器地址和令牌，修改后点 **保存**，再点 **测试连接**。这一步只发一条主 App 心跳。诊断如果显示 **App Group 不可用**，主 App 的保存只对自己生效，录屏插件使用 IPA 打包时写入的地址和令牌。
2. 点 **开始共看** 的录屏图标，在系统弹窗里点 **开始直播**。也可以打开控制中心，长按 **屏幕录制**，选择 **echo 共看** 后点 **开始直播**。
3. 切到另一个 App，滑动或切换画面，并播放几分钟带人声的视频。最后从控制中心停止录屏。录屏插件只处理 App 声音，系统麦克风开关可以保持关闭。

## 听声音和眼睛

- **听声音**将 App 声音转成 16 kHz 单声道 16-bit PCM，每 10 秒发一个约 320 KB 的 WAV。很安静的片段会跳过。停止时会尝试补发至少 2 秒的非静音尾段，若网络较慢或 iOS 提前结束插件，尾段可能来不及到达。音频和截图各用一个上传槽，音频最多再排一段。
- **眼睛**在收到新截图时请硅基流动描述画面，最多每 8 秒请求一次。上一次看图仍在处理时会跳过新帧。描述包含画面主体、动作和可见文字。
- 音频由 Echo 后端在内存中直接转发给硅基流动。听写和描述各保留最近 30 条，后端重启后清空。

## 后端环境变量

| 变量 | 用途 |
| --- | --- |
| `ECHO_COWATCH_TOKEN` | 共看测试令牌，和测试包里的 `COWATCH_TOKEN` 一致。 |
| `ECHO_SILICONFLOW_KEY` | 优先使用的硅基流动 key。留空时复用 Echo「设置 → 乐会 · 生图」中保存的 key，且 Base URL 主机必须是 `api.siliconflow.cn` 或 `api.siliconflow.com`。 |
| `ECHO_COWATCH_ASR_MODEL` | 可选，默认 `FunAudioLLM/SenseVoiceSmall`。 |
| `ECHO_COWATCH_VISION_MODEL` | 可选，默认 `Qwen/Qwen3.5-35B-A3B`。 |

新版后端需要能访问硅基流动。两个来源都没有 key 时，音频上传返回 503，眼睛会跳过截图，状态里显示 `hasKey: false`。

## 看后端有没有收到

在浏览器登录 Echo，再在同一个 Echo HTTPS 域名下打开以下地址。

- `/api/cowatch/status` 显示累计数 `total`、首次和最近收到的时间 `firstAt` / `lastAt`、最近的开始/停止记录 `lastStart` / `lastStop` 和最近 50 条心跳 `recent`。切走主 App 后刷新，确认插件的 Bundle ID 仍在上报，画面长边达到 720 时可用 `bytes` 看 JPEG 是否约 40–80 KB。连续录几分钟，观察 `memMB` 是否始终低于 50、是否随时间上涨。读不到内存时这里显示 `-1`。新版插件心跳的 `audioChunks` 是当前广播已收到后端确认的音频段数。若 iOS 很快结束插件进程，最后一条停止心跳可能来不及到达。
- 同一个状态地址还显示最近的 `transcripts`（听写）和 `visions`（画面描述），每条有毫秒时间戳 `ts` 和文字 `text`。`hasKey` 表示后端读取到了 key；`asrModel` 和 `visionModel` 显示本次配置使用的模型。
- `/api/cowatch/last.jpg` 显示最后收到的一张图，没收到时返回 404。有新画面时直接覆盖服务器临时目录里的旧图。心跳记录存在内存里，重启后端后会重新计数。

本地在 Mac 上可到这个目录运行 `xcodegen generate`，再用 Xcode 打开 `EchoCowatch.xcodeproj`。本地生成的两个 Info.plist 默认连接配置为空，App Group 不可用时可在生成后给两个 plist 都填上 `CowatchServerURL` 和 `CowatchToken` 再编译。
