# Echo 0.32.2 · iPhone 主屏幕版的 10 个问题

检查基点为 `scan/bugs-1207` 的 `cf01045`，应用版本见 `lib/version.ts:3`，Service Worker 缓存版本为 `echo-v85`（`public/sw.js:5`）。已核对两张原始截图和相关 Git 补丁。以下以 iOS Safari 主屏幕 PWA 为准。生产事实来自 Hark 的检查；没有 iPhone 当时的事件记录、Vercel 实际部署环境或生产图片样本。本次只写报告，未改源码、提交或运行 build。

## 1．退后台后像重新打开

**原因。** iPhone 可以挂起页面、冻结计时器，内存紧张时还可以回收整个页面进程。Echo 也会在隐藏时停止前台轮询。现有的存储持久化申请保护的是本机数据；它不会延长页面运行时间。聊天已有较好的基础：正常请求带生成 ID，断开连接后后端继续写，回来可以接上。另有一个可能被误认成系统回收的行为：桌面有新版且空闲时会主动刷新，旧代码块加载失败也会刷新。哪一种发生在这台手机上仍是**推测**。（`lib/page-visibility.ts:11`、`lib/page-visibility.ts:25`、`components/PWARegister.tsx:39`、`components/PWARegister.tsx:53`、`components/PWARegister.tsx:66`、`components/PWARegister.tsx:89`、`backend/src/routes/chat.js:337`、`backend/src/chat-reply.js:29`、`app/chat/page.tsx:211`）

**修法。** 优先让重开后的画面接得上。分窗保存输入草稿、最后所在页面和播放位置，平时增量保存，隐藏时再保存一次。启动、回前台、网络恢复共用一次恢复流程，按消息或生成 ID 合并后端进度。通知点进来的目标优先于上次页面。给每次冷启动、页面恢复和应用主动刷新记一个本机原因；锁屏再解锁即可区分回收、刷新和单纯断流。服务器已接手的生成继续沿用现有机制。（`lib/store.tsx:120`、`lib/store.tsx:127`、`lib/generation.ts:250`、`backend/src/routes/chat.js:837`）

**能修到什么程度：只能改善。工作量：中，前端。** 可以恢复用户正在做的事。PWA 无法要求 iOS 常驻，推送和后台音乐也不能给任意网页任务提供持续执行时间。

## 2．后台正在放的歌有时会停

**原因。** 普通本地音乐和网易云共用根布局的一只音频元素。切页、进度变化或普通重渲染不会重建它；本地与网易云都有锁屏播放控制。退后台时云播放器会尝试准备下一首并结算收听记录，没有在这个回调暂停音乐。能确定的缺口是，缓冲等待只暂停收听计数，网络加载出错后必须手点播放；回到页面只对仍在播放的音频恢复计数。iOS 来电、其他 App 抢声音、断网、后台被挂起都会出现相似听感，具体这次属于哪种是**推测**。（`app/layout.tsx:57`、`components/music/MusicProvider.tsx:141`、`components/music/MusicProvider.tsx:220`、`components/music/MusicProvider.tsx:285`、`lib/cloud-player.ts:102`、`lib/cloud-player.ts:325`、`lib/cloud-player.ts:429`、`lib/cloud-player.ts:442`、`lib/cloud-player.ts:469`、`lib/cloud-player.ts:486`）

**修法。** 保留同一只原生播放器，首次播放由用户点击直接启动。在支持的 iOS 上可参考乐会的播放型音频会话和「本来想继续听」标记；通话、录音时交还音频会话。保存曲目和最后可靠进度，区分本人暂停、加载失败和系统中断。网络恢复或回前台后，对仍想听的同一首限次重取地址、从断点重试；系统拒绝自动播放时给「点一下继续」。本地曲目重开后也要恢复选择和进度，目前主要存在组件内。对比同一手机的本地文件和云端完整曲目，记录首次 pause/error/waiting、当时进度、页面可见性和是否冷启动。乐会约会另有自己的播放器，可复用其恢复思路。（`components/music/MusicProvider.tsx:49`、`lib/cloud-player.ts:40`、`lib/cloud-player.ts:140`、`app/lehui/useDateAudio.ts:62`、`app/lehui/useDateAudio.ts:99`）

**能修到什么程度：只能改善。工作量：中，前端。** 已开始的可听音频可以在锁屏下继续；MediaSession 提供系统控件，无法阻止系统中断或强制退出。当前首播和下一首间依赖网络与网页回调，尤其要在真机验证。

## 3．每日推荐没播完就换歌，接歌有时又很慢

**原因。** 日推只换曲目来源，点歌仍走普通队列，只有私人 FM 有专门的补歌分支。云播放器在**实际音频剩余不足 0.5 秒**且下一首已准备好时主动换源，本地列表也有同样做法。这足以解释尾音被切。若整首少了几十秒，半秒逻辑解释不了：**推测**可能是网易云返回试听或短流，后端只传地址、有效期，前端又用媒体实际时长覆盖歌单时长。另一个可核对的入口是用户允许 Echo 控制播放器后收到的“切歌/立即播放”指令。（`app/music/page.tsx:62`、`app/music/page.tsx:129`、`lib/cloud-player.ts:119`、`lib/cloud-player.ts:296`、`lib/cloud-player.ts:456`、`lib/cloud-player.ts:463`、`components/music/MusicProvider.tsx:189`、`backend/src/music.js:145`）

**为什么会等或跳过。** 现在预取的是后面至多三首等候选的**地址**，没有预缓冲这些歌的音频内容。按上游有效期刷新，缺省有效期 60 秒；实际使用时只要求地址尚未过期，剩毫秒也可被选中。地址未备好就在曲终联网取，取址失败会遍历后续候选，可能越过原本的下一首。当前曲目的 error 会停下提示，waiting 只处理计数，没有 stalled 自动跳歌处理。（`lib/cloud-queue.ts:19`、`lib/cloud-player.ts:157`、`lib/cloud-player.ts:176`、`lib/cloud-player.ts:196`、`lib/cloud-player.ts:365`、`lib/cloud-player.ts:377`、`lib/cloud-player.ts:486`）

**修法。** 曲终前只备地址，常规切歌放在真正的 ended，按当前曲目和播放代次只处理一次。保留下一首新鲜地址的同步交接，给取址留网络余量；区分临时网络故障、明确无版权和试听，临时故障先重试原曲或原定下一首。后端透传上游可用的试听信息，界面同时保留歌单标称时长和媒体实际时长。记录曲目 ID、切歌来源、两种时长、切换进度、缓存命中与剩余有效期，对比前台、锁屏、随机与单曲循环。已有契约测试把“提前接上”写成了预期，实施时要一起调整。（`lib/cloud-player.ts:246`、`lib/cloud-player.ts:341`、`backend/src/music.js:147`、`scripts/test-client-contracts.cjs:1799`）

**能修到什么程度：提前截尾可完全修好，锁屏连续性只能改善。工作量：中。** 曲终和重试在前端，识别试听需要部署后端。尊重音源可播范围；恢复完整尾音可能换来曲间短暂停顿。

## 4．应用内新消息横幅和可选提示音

**原因。** 前台已有的是操作结果提示和部分页面的数据刷新。普通回复生成完成、主动消息写入，都没有接到一个跨页面的消息横幅和音效入口。后端看到 App 在前台会主动略过系统推送，所以人在设置里时可能既没有系统提示，也看不到聊天页变化。（`lib/store.tsx:150`、`lib/store.tsx:191`、`components/home/useChatWidgetData.ts:40`、`backend/src/reply-notification.js:3`、`backend/src/proactive.js:513`、`backend/src/proactive.js:540`）

**修法。** 在根布局的 Store 内挂一个提醒组件。前台普通回复完成就处理；服务器独立产生的主动消息复用已有增量历史读取，页面可见才轮询。首次载入建立基线，按窗口和消息 ID 去重，忽略旧历史、流式片段和自己的消息，点击横幅进对应会话。做两个独立开关「横幅」「声音」，提供静音、可选短音及试听。首次试听用用户手势解锁独立音效通道，避免更换音乐播放器的 src。真正后台交给第 5 条。（`app/layout.tsx:57`、`lib/generation.ts:161`、`lib/api.ts:482`、`lib/history-delta.ts:43`）

**能修到什么程度：前台横幅、开关和选音可完全实现，出声受 iOS 音频策略约束。工作量：中，前端。** 轮询检测的主动消息有一个轮询间隔的延迟；音量、首次声音授权和系统音频中断影响实际可听性。选音只用于应用内提示。

## 5．退出应用后没有系统通知

**原因。** Hark 在生产数据目录看到有 VAPID 密钥、没有订阅文件。对这个后端实例来说，没有登记的接收设备，消息自然送不到手机。仓库代码能确定首次成功登记一定先写文件再返回成功；仅取公钥或检查状态不会创建订阅文件。至于是没点开启、权限未给、地址没通、没登录、写盘失败，还是请求到了另一实例，**生产断点仍是推测**。两天日志为空区分不了：Fastify 关闭请求日志，零设备发送返回零成功、零失败，普通回复只在有失败时警告。（`backend/server.js:40`、`backend/src/push.js:31`、`backend/src/push.js:48`、`backend/src/push.js:65`、`backend/src/push.js:163`、`backend/src/push.js:182`、`backend/src/reply-notification.js:15`）

| 环节 | 现状与可定位的断点 |
|---|---|
| 入口与权限 | iOS 需 16.4 或更新、HTTPS、从主屏幕启动、用户点击授权。当前只有「主动消息 → 推送 → 开启」调用授权。开 App 只注册 SW、报在场；打开主动消息页面只读状态。权限请求在第一个网络等待之前，时序正确。已拒绝要到系统设置调整。SW 注册错误被吞；安装预缓存页面和静态资源，首次慢网也可能撞上 10 秒等待上限。见 `app/proactive/page.tsx:172`、`app/proactive/page.tsx:194`、`app/proactive/page.tsx:256`、`lib/push.ts:14`、`lib/push.ts:56`、`lib/push.ts:74`、`components/PWARegister.tsx:55`、`public/sw.js:27`。 |
| 首次登记 | 同源登录版先 GET `/eapi/push/vapid`，再向系统取得 subscription，POST `/eapi/push/subscribe`，正文为 `{subscription}`。有旧订阅时先发 `check:true`；服务端缺记录即使密钥相同也会退订、重建。新登记 POST 失败又会撤销刚建的本机订阅。回 App 没有自动补登记。见 `lib/api.ts:34`、`lib/api.ts:192`、`lib/api.ts:448`、`lib/push.ts:30`、`lib/push.ts:78`、`lib/push.ts:97`。 |
| 转发与登录 | 当前页面已绕开历史报 DNS 错误的裸 `/api`。Vercel 函数将 `/eapi` 转回后端 `/api`，保留方法、正文、Cookie 和 Origin。仓库的构建配置以及函数兜底都指向 `humanity-arrival-upcoming-raises.trycloudflare.com`；候选命名隧道 `echo-api.heimao030.top` 没写入这份配置。后端需要有效登录，写请求还会核对前端 Origin。能直接打开隧道首页不能证明同源 PWA 的 POST 能写到这台 VPS。见 `vercel.json:4`、`next.config.mjs:7`、`app/eapi/[...path]/route.ts:12`、`app/eapi/[...path]/route.ts:24`、`app/eapi/[...path]/route.ts:45`、`backend/src/auth.js:60`。 |
| 存盘与发送 | 路由已注册，校验 endpoint 和两把订阅参数。检查请求只读；正式请求按 endpoint 去重、串行保留最多 10 个，写入实际 `ECHO_DATA_DIR` 下的 `memory/settings/push-subs.json`。测试接口返回设备数、成功数、失败数。正常回复仅在成功且有正文时触发；主动消息另受启用、免打扰、限额和模型决定约束。在场心跳每 10 秒，若隐藏信标丢失，现代客户端可能再被判前台约 25 秒；这能解释偶漏，解释不了订阅文件缺失。见 `backend/server.js:81`、`backend/src/routes/push.js:50`、`backend/src/routes/push.js:80`、`backend/src/storage.js:157`、`backend/src/push.js:6`、`backend/src/push.js:65`、`backend/src/push.js:90`、`backend/src/routes/chat.js:839`、`backend/src/proactive.js:471`、`components/PushPresence.tsx:20`、`lib/api.ts:455`。 |
| 收到、点击与续期 | 后端发标题、内容、站内 URL 和角标；SW 在 `waitUntil` 内显示通知，坏载荷有默认文案。点击有窗口就导航并聚焦，没有窗口就新开；导航失败还可发消息让页面跳转。主体匹配。**续期有明确缺陷**：SW 自己 fetch 硬编码的 `/api/push/subscribe`，不会经过自身对页面请求的 `/eapi` 改写，也不检查 HTTP 错误状态。它可能静默失登；这不是首次登记的调用点。见 `backend/src/push.js:134`、`public/sw.js:135`、`public/sw.js:162`、`public/sw.js:196`、`public/sw.js:220`、`components/PushPresence.tsx:31`。 |

**修法及验收。** 先在「设置 → 通知」加同一个开启入口，明确显示「系统已允许／本机已订阅／服务器已登记」。已授权、已选择开启且本机订阅有效、密钥相同的，登录后幂等补登记；缺本机订阅需要用户手势时显示重新开启。用户主动关闭后不自动重开。SW 续期用同源正确路径，检查响应，失败留待下次打开补登。服务端记录阶段、状态码和计数，不记录订阅地址或密钥；存盘可复用现有原子写。（`lib/push.ts:82`、`lib/push.ts:105`、`public/sw.js:231`、`backend/src/storage.js:119`）

实施时用**同一次真机点击**核对：系统权限 → SW ready → 公钥 200 → 本机订阅存在 → **不带 check** 的 POST 返回成功 → 同时同一 VPS 文件新增记录。502 对照 Vercel 实际构建源站和隧道，401 查会话，403 查前端 Origin，400 查请求结构，5xx 查写入目录；若 POST 成功而这份文件仍不存在，优先核实实例及数据根。确认命名隧道指向正确服务再替换构建配置并重部署。随后发测试，确认设备数 ≥1、发送成功、锁屏实收且点击可打开；最后单独用普通回复和主动消息验收。测试接口的“成功”代表推送服务接受，手机是否显示需实收确认。

**能修到什么程度：登记、续期和点击链路可修好，系统送达只能改善。工作量：中。** 前端和 SW 要发版，隧道配置如有变化要重新部署 Vercel；已有订阅接口可用，增加日志、原子写或修改发送策略才需部署 VPS 后端。专注模式、系统通知设置、网络和设备状态影响最终提醒，后台系统通知不能指定第 4 条自选音。

## 6．悬浮球面板底边把卡片截成直角

**原因。** IMG_0512 的「跳到这条 / 看明细」定位到悬浮球的**日志面板**。外壳有 28px 圆角和底部安全区偏移，内容区自己矩形滚动，父层没有裁剪到圆角。卡片滑到列表下缘时两角伸到白色圆弧外，截图中正好能看到。线上最终高度还有一层 `76dvh` 和键盘高度覆盖。（`components/ball/FloatingBall.tsx:271`、`components/ball/FloatingBall.tsx:280`、`components/ball/FloatingBall.tsx:322`、`components/ball/FloatingBall.tsx:335`、`app/ball.css:39`、`app/ball.css:46`、`app/expressions.css:249`）

**修法。** 父壳按圆角裁剪，标签栏固定，只有正文滚动；正文设可收缩高度并在底部留出卡片边距。沿用现有安全区外边距，避免重复垫高。用展开的长日志分别滚到中间、最底，确认中途露出半行时仍贴合圆角，末行能完整滚出；并检查模型标签弹键盘、约会横屏的小面板。（`components/ball/FloatingBall.tsx:252`、`app/lehui/lehui.css:279`）

**能修到什么程度：完全修好。工作量：小，前端。**

## 7．设置抽屉、子页返回时直接到了桌面

**原因。** 设置使用的普通页面壳没有传返回目标，共用顶栏默认就链接到 `/`。例如从设置打开悬浮球、模型预设、表情，子页都沿用这个默认值。另一种看似子页的界面其实是同页展开的抽屉，展开时根本没往浏览历史里加一层；系统侧滑自然可能直接退出设置。美化页还在返回、保存退出、放弃改动几处各自写了回桌面。（`components/NativePage.tsx:7`、`components/NativePage.tsx:26`、`components/Chrome.tsx:51`、`components/Chrome.tsx:205`、`app/settings/NativeTop.tsx:64`、`app/settings/ball/page.tsx:40`、`app/settings/presets/page.tsx:94`、`app/settings/stickers/page.tsx:27`、`components/beauty/BeautyPage.tsx:89`、`components/beauty/BeautyPage.tsx:169`、`components/beauty/BeautyPage.tsx:198`）

**修法。** 设置专属子页明确返回「设置」。美化、世界书、记忆等多入口页面带上可信的站内来源，让从桌面进和从设置进各回各处；无历史的直达页用明确的父页兜底。需要侧滑关闭的抽屉打开时加一个可恢复的站内状态，返回先合上最上层，再还原设置的滚动位置。顶栏、侧滑、保存退出和放弃改动使用同一规则。

**能修到什么程度：完全修好。工作量：中，前端。** 单修顶栏很小，中等工作量来自同页抽屉、系统侧滑和多入口兼容。

## 8．开了心声没纸条，关了原生思考还看得到

**原因。** 有三个可独立验证的环节：

- **开关实际改的是谁。** 思考按连接各存一份，点选只改草稿，要按「保存思考设置」。当前聊天窗口还能指定不同于全局的连接。设置目标选择逻辑只在旧目标消失时才追随新目标；旧项仍存在时，顶部切了当前连接也可能继续编辑另一项。从“原生”切到“心声”还会自动勾选“同时开启原生思考”。（`app/settings/ThinkingSettings.tsx:27`、`app/settings/ThinkingSettings.tsx:65`、`app/settings/ThinkingSettings.tsx:103`、`app/settings/ThinkingSettings.tsx:146`、`app/settings/ThinkingSettings.tsx:174`、`app/settings/ThinkingSettings.tsx:247`、`app/chat/page.tsx:94`、`app/chat/page.tsx:250`、`backend/src/routes/chat.js:299`）
- **纸条是否真的生成。** 普通聊天会组装心声提示词，但绑定聊天预设时，它走可关闭的“思考设置”条目；乐会场景显式跳过。即使提示词送达，模型也可能漏写或少写闭标签。解析只把成对的 `<inner_voice>` 内容取为纸条，界面等回复结束且纸条非空才展示。以上是已确认的机制，用户那一轮命中哪一个仍属**推测**。（`backend/src/routes/chat.js:377`、`backend/src/routes/chat.js:405`、`backend/src/routes/chat.js:424`、`backend/src/routes/chat.js:990`、`backend/src/routes/chat.js:1014`、`backend/src/preset-prompt.js:23`、`backend/src/preset-prompt.js:39`、`backend/src/inner-voice.js:39`、`components/chat/MessageBubble.tsx:232`）
- **关掉以后为什么还能看见。** API 的“关”主要是不再额外请求思考。上游主动返回的摘要仍被转发，有内容就画思考框。“默认折叠”只改变展开状态。Responses 通道还区分从未保存和明确关闭；Codex 有另一份“显示思考”设置和独立的推理强度。（`app/settings/ThinkingSettings.tsx:15`、`app/settings/ThinkingSettings.tsx:238`、`backend/src/routes/chat.js:469`、`backend/src/routes/chat.js:579`、`components/chat/MessageBubble.tsx:228`、`app/settings/CodexSettings.tsx:197`、`backend/src/codex.js:458`、`backend/src/routes/chat.js:1073`）

**修法。** 设置上显示“这扇聊天窗实际使用的连接”，清楚标出未保存或改为自动保存。将「要心声」「显示推理摘要」「向模型请求推理」分别控制；开启心声时不自动替人打开原生思考。发送预览显示预设是否真的包含心声指令；若冲突，允许直接启用对应条目。对一条新回复核对四点：保存后回读的连接、实际发送预览、后端结果的 `innerVoice`、气泡渲染。纸条缺失时给可见反馈；按用户选择过滤普通摘要、流式思考步骤和历史回显，保留工具调用步骤。（`backend/src/config.js:148`、`backend/src/chat-reply.js:101`、`backend/src/chat-reply.js:124`、`lib/generation.ts:175`）

**能修到什么程度：连接选择、设置生效和隐藏摘要可完全修好；自由文本模型每轮写纸条只能改善。工作量：中，前后端。** 模型内部是否允许彻底停止推理取决于上游；隐藏摘要也不能据此承诺节省推理费用。

## 9．桌面消息玻璃看起来总是粉灰色

**原因。** IMG_0514 的“Online / Reply”定位到桌面 A 款聊天小组件。设置里有「美化 → 玻璃色调」「桌面颜色 → 玻璃染色」和「单个聊天卡 → 玻璃外观」三条取色路径。旧卡或没有单设外观的卡返回空的外观参数，界面却把选项显示成“跟随桌面”；实际会吃白到浅灰的专用渐变。显式选“跟随桌面”也只取桌面色相，不传桌面强度，而组件强度缺省为 0。设置过单卡外观后又把 WebGL 的染色权重置零，着色全交给 CSS。桌面缺省“雾玫瑰”加上壁纸折射，都可能让它偏粉；仅凭截图无法反推出用户保存的配置。（`components/home/ChatWidget.tsx:62`、`components/home/ChatWidget.tsx:91`、`components/home/Sheets.tsx:185`、`lib/chat-widget.ts:19`、`lib/chat-widget.ts:60`、`components/home/HomeScreen.tsx:78`、`components/home/HomeScreen.tsx:407`、`app/chat-widget.css:6`、`app/chat-widget.css:231`、`lib/desktop.ts:35`、`lib/desktop.ts:78`）

**玻璃材质逐项核对。** 下表覆盖实际染色来源、影响观感的固定色及回退路径。用户可选择的实色、图片本身、白色反光和文字对比色各有不同用途。

| 表面 | 颜色怎么到达，有哪些固定值 |
|---|---|
| 通用液态玻璃、普通气泡、工具条 | 美化写入 `b.tint/P.tint`；引擎把它同时送入 WebGL 和 CSS 的 `--g-tint/--g-amt`。CSS 首帧默认 243,246,250，加载后覆盖。着色器另有固定蓝灰压亮系数、白边高光，我方气泡可选独立颜色。顶栏、选择栏、说明卡、错误条、我方气泡带固定附加浓度 0.06–0.22。见 `components/beauty/BeautyPage.tsx:143`、`components/glass/GlassRoot.tsx:107`、`components/glass/engine.ts:88`、`components/glass/engine.ts:465`、`components/glass/engine.ts:751`、`app/beauty.css:14`、`app/beauty.css:42`、`app/beauty.css:159`、`components/Chrome.tsx:155`、`app/chat/page.tsx:772`、`app/chat/page.tsx:811`、`app/settings/code-rules/page.tsx:53`、`components/chat/MessageBubble.tsx:199`、`components/chat/MessageBubble.tsx:309`、`app/chat/windows/page.tsx:125`。 |
| 桌面图标、普通卡、照片、Dock 和壁纸 | 桌面选色写 `desktop.tint`，生成 `--ds-*`；底色由中性灰 [150,147,149] 与所选色混合。图标、卡片、Dock、照片可选叠色、壁纸蒙层都用这组，Dock 有固定亮度、较低饱和度，壁纸的模糊层带 40% 灰度。普通液态卡还可能叠通用 WebGL 色。实色卡缺色回退到 `#ffe3ea`。见 `components/beauty/DesktopSettings.tsx:54`、`components/beauty/DesktopSettings.tsx:117`、`lib/desktop-color.ts:4`、`components/glass/GlassRoot.tsx:50`、`app/desktop.css:4`、`app/desktop.css:53`、`app/desktop.css:80`、`app/desktop.css:98`、`app/desktop.css:119`、`app/desktop.css:141`、`components/home/HomeScreen.tsx:74`。 |
| 聊天小组件、气泡、预览 | 无单卡外观时底板为白 .90 → 灰 .82，减少透明时另有 `#f0f0f1`；有外观走 `--chat-widget-background`。单卡缺省色 `#A8899A`、强度 0，中性底为 [128,128,128]。“自定义”只有从从未设置过的卡首次选择时自动补 70% 强度。头像占位、按钮、旧气泡及预览底另有灰色。见 `lib/chat-widget.ts:19`、`lib/chat-widget.ts:25`、`components/home/Sheets.tsx:198`、`app/chat-widget.css:8`、`app/chat-widget.css:53`、`app/chat-widget.css:115`、`app/chat-widget.css:138`、`app/chat-widget.css:223`、`app/chat-widget.css:231`。 |
| 玻璃时钟 | WebGL 取桌面色混 35% 白，按时钟自己的染色滑杆合成；CSS 回退额外混固定粉灰 204,186,198、`#786675`，无渐变变量时退到 `#ffdceb/#b57897`，缩略图冒号也有固定粉。见 `components/glass/engine.ts:468`、`components/home/GlassClock.tsx:118`、`components/glass/text-pass.ts:47`、`app/desktop.css:293`、`app/desktop.css:315`。 |
| 编辑条、文件夹、菜单和抽屉 | 桌面编辑条固定 235,228,233，文件夹封面 225,215,222，遮罩 60,42,52，打开的文件夹主体会取桌面色；桌面面板色例如 `#f6f3f5`。通用玻璃抽屉、浮动菜单分别固定浅色 250,251,253 或深色 40,42,50，没有直接取玻璃色。见 `app/desktop.css:17`、`app/desktop.css:28`、`app/desktop.css:146`、`app/desktop.css:154`、`app/desktop.css:166`、`app/desktop.css:181`、`app/desktop.css:258`、`app/beauty.css:216`、`app/beauty.css:306`、`app/beauty.css:312`。 |
| 悬浮球、音乐卡、歌词 | 玻璃球和雪花基底固定蓝灰，桌面会用桌面色覆盖玻璃球，内页另走 iOS 灰阶；球面板有浅深底，实际受 `ep-surface`、原生页、约会横屏局部深色覆盖。音乐卡和歌词用从桌面色生成的 `--feature-*`，样式表还有粉灰默认值，唱片封面与高光也参与视觉。见 `app/ball.css:24`、`app/ball.css:39`、`app/desktop.css:235`、`app/desktop.css:247`、`app/native.css:28`、`app/native.css:344`、`app/expressions.css:240`、`app/lehui/lehui.css:280`、`lib/beauty.tsx:118`、`lib/tint-adapt.ts:87`、`app/music-design.css:2`、`app/music-design.css:34`、`app/music-design.css:110`。 |
| 通用控件、聊天导航、通话和乐会 | 通用 `.glass/.glass-strong` 浅色是 120,117,118、深色是透明白；原生设置页局部覆盖为原生卡。聊天实际顶栏走固定 iOS 浅灰或深灰，通话字幕有半透明白底，乐会工坊弹层为 `#fafafad9`。这些是不同于桌面选色的局部规则。见 `app/globals.css:15`、`app/globals.css:27`、`app/globals.css:58`、`app/native.css:306`、`app/chat-components.css:71`、`app/chat-components.css:87`、`components/chat/ChatCss.tsx:124`、`app/lehui/workshop.css:284`。 |

另外，编辑胶囊和筛选胶囊分别用 .34 和 .24 的透明白，玻璃画质提示用固定深灰蓝，通话控制按钮用 .6 的透明白。减少透明模式的桌面文件夹和 Dock 会派生实色，但遮罩、角标仍有固定色；时钟编辑预览的两端还固定为深紫灰和浅粉。统一材质时应覆盖预览和这些局部样式，避免实际卡已变色、选择器里依旧偏粉。（`app/beauty.css:83`、`app/beauty.css:349`、`app/beauty.css:493`、`components/chat/ChatCss.tsx:130`、`app/desktop.css:224`、`app/desktop.css:319`）

**修法。** 明确优先级：单卡自定义或明确不染色优先；未设外观的旧卡和“跟随桌面”都取同一套桌面颜色与有效浓度。预览、实际桌面、WebGL、CSS 降级和减少透明模式共用同一个计算结果，移除盖住材质的固定渐变。保留壁纸、高光和可读性补偿；减少透明时用同色实底。用旧卡、新卡分别切高饱和绿/蓝、非零强度、零强度与不染色，在同一壁纸上截屏对照，核对元素实际背景、GL 权重、关闭再开后的设置。全站是否统一见末尾选择题。

**能修到什么程度：颜色传递和预览一致性可完全修好。工作量：中，前端；若连所有内页材质一起重做，工作量大。** 透明玻璃仍会透出壁纸，最终像素自然随背景变化。

## 10．乐会以前生成的图不显示

**原因。** 原图正常情况下存在生产服务数据根的 `lehui/images/<图片UUID>`，**文件名没有扩展名**。唱片把 `imageId` 存在 `lehui/worlds.json`，工坊草稿在 `lehui/workshops/<id>.json`。生图服务的临时下载地址只用于取回字节；重新打开时，工坊、唱片架、约会按已存 ID 调同一读图接口。没有用网易云地址，也不需要重跑生图模型。唱片架用 CSS 背景盖在默认插画上，读取失败很容易被看成“旧图没了”。（`backend/src/storage.js:157`、`backend/src/lehui.js:89`、`backend/src/lehui.js:130`、`backend/src/lehui.js:181`、`backend/src/lehui.js:233`、`backend/src/lehui-workshop.js:65`、`lib/lehui.ts:27`、`app/lehui/WorkshopCards.tsx:53`、`app/lehui/SceneArt.tsx:93`、`app/lehui/DateScene.tsx:326`）

**Git 补丁中的三个线索。** 没有生产失败样本，暂不能定责某个提交。

1. **同一张图在各处都打不开，先查代理。** `git log -p` 显示 `4f8470c` 把外部 rewrite 换成函数转发，`2b2dc40` 把登录版 `apiUrl` 改到 `/eapi`。乐会从 `8d34dcb` 起就通过这个函数拼图片地址，所以旧图同样受新代理影响。正确链路是手机同源 `/eapi/lehui/images/<id>` → 函数 → VPS `/api/lehui/images/<id>` → 返回 PNG/JPEG/WebP。新 SW 对这些数据走网络。图片较大时也要对比同一张的本机后端响应与 Vercel 响应，后端允许最大 10 MiB，不能凭大小直接判定代理截断。（`lib/api.ts:37`、`app/eapi/[...path]/route.ts:26`、`app/eapi/[...path]/route.ts:49`、`backend/src/routes/lehui.js:36`、`backend/src/lehui.js:228`、`public/sw.js:135`）
2. **工坊旧卡还有图，只有唱片没有，先查绑定。** 改场景描述会清掉草稿的已选图；生成成功和点“选用”是两步。`9a4d494` 把发布条件放宽到“有名字和描述即可”，因此可以把空的图 ID 保存回唱片。这个组合能造成“原图还在，但世界没图”。需要对比失败唱片的 ID 与工坊历史，不应擅自绑定最新一张。（`backend/src/lehui-workshop.js:49`、`backend/src/lehui-workshop.js:109`、`backend/src/lehui-workshop.js:188`、`backend/src/lehui-workshop.js:204`、`backend/src/lehui.js:290`）
3. **有 ID 但原件不存在，再查数据根、备份和删除。** `2db8687` 给相册增加了对乐会原件的引用。普通“从相册移除”仅隐藏，明确“删除原图”才会删除共用文件，唱片仍可能引用它。近期布局补丁 `b2f52a4` 扩大了场景图 CSS 的适用范围；`b1ca884` 将约会图片缩放改为 cover。这两处能影响显示范围，补丁本身没有改原件路径。（`backend/src/routes/album.js:37`、`backend/src/album.js:148`、`backend/src/lehui-gallery.js:40`、`app/lehui/lehui.css:88`、`app/lehui/lehui.css:422`）

**修法。** 实施前先取一张坏图、一张好图，逐一核对“唱片/草稿 ID → 同一生产数据根的原文件及大小 → 已登录手机的图片 GET 状态、Content-Type、实际字节 → 是否解码显示”。ID 空就提供从工坊历史重新选用；401 修登录，502 查代理，404 对照 ID 和生产文件，200 但返回 HTML/空体查转发，200 且可解码才查遮挡、裁切和背景层尺寸。文件仍在就修读取路径或绑定；原件丢失只从备份恢复。给唱片架、工坊和约会统一加“图片未能加载／重试”；删除共用原图前显示引用它的唱片。排查阶段无需重画、重写世界数据或删除文件。

**能修到什么程度：原件或备份仍在可完全修好；两者都没有无法还原原画。工作量：中。** 加载反馈和选图入口在前端；如果断在代理需部署 Vercel，若需修读图接口、绑定保护或恢复备份，则涉及生产后端或数据。

## 建议修复顺序与分批

| 批次 | 顺序 | 放行标准 |
|---|---|---|
| 第一批，定位线上失联 | **5 → 10** | 用一次真机订阅、一张旧原图分别核对同源代理与 VPS。锁屏实收并能点击打开；旧原图在唱片架、工坊、约会都能显示，或能明确指出缺了哪个原件。 |
| 第二批，播放和恢复 | **3 → 2 → 1** | 同曲前台听完整尾音；锁屏跨两首；模拟网络或系统音频中断后能从断点继续；手动暂停不会被强行恢复；冷启动能找回原页。 |
| 第三批，消息和设置 | **7 → 6 → 8 → 4** | 设置顶栏和侧滑逐层返回；日志列表滚到底圆角完整；当前连接的下一条回复可核对心声与摘要；前台新消息提醒一次，旧记录不响。 |
| 第四批，外观 | **9** | 选定颜色范围后用同壁纸、两种相反色核对旧卡、新卡、预览、深浅色、液态和省电模式。 |

## 实施前需要决定的四个体验问题

1. **曲末和试听怎么处理？** A．完整播到结尾，试听标明并播放，允许曲间短停（建议）；B．完整播到结尾，自动跳过明确标记为试听的歌；C．保留可选的提前衔接模式，接受最多约半秒的尾音损失。
2. **前台何时响？** A．仅离开对应聊天页时弹横幅、按所选音提示（建议）；B．正在看该聊天也提醒；C．默认只有横幅，由用户主动开声音。声音和横幅在设置里均可独立关闭。
3. **“关思考”对历史和费用意味着什么？** A．隐藏新旧消息里的摘要，保留心声与工具记录（建议）；B．只影响新消息，旧摘要仍可展开。两种都只在上游明确支持时关闭模型推理。
4. **玻璃色覆盖到哪里？** A．桌面组件默认跟随桌面色，单卡可自定义，聊天与内页保留各自主题（建议）；B．一套玻璃色同时管理桌面、聊天顶栏、弹层和时钟，保留明确指定的单组件例外。

iOS 平台依据可参照 [WebKit 的主屏幕 Web Push 说明](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) 和 [WebKit 的 iOS 媒体播放策略](https://webkit.org/blog/6784/new-video-policies-for-ios/)。
