# ADR 005 共用首屏偏好合约

状态：接受。

两个由首屏读取的 key 与浏览器主题色都在 browser-preferences 定义。布局内联脚本和运行时 Provider 共用它们。两个独立异常边界允许一份保存损坏时仍使用另一份。首屏脚本不能依赖 React 或等待浏览器入口加载。

将注册和鉴权门槛的 worker URL 查询值放在同一处。该查询值标识登录前需要的 worker 协议，CacheStorage 的发布序号按发布三件套单独递增。
