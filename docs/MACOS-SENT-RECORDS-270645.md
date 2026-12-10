# macOS 本人发件存储同步

2026-12-09；针对精确 arm64 270645 镜像的网络消息对象。Windows 公开基线 `ef33c5c46649251f6213ddfeb759caccf4db8b75` 的 `weal-core/native/message-bridge/common.inc:622–660` 观察多种原生类型，`weal-core/crates/domain/src/receive.rs:126–142` 允许本人作为发送方。Mac 原先只有本人文字记录，本次补齐已观察到的本人非文字记录。

## 接入与范围

新增 `weal_mac_receive_sent_message_matching` 仅用于已有网络捕获的 mode 1，接受类型 `1/3/34/37/42/43/47/48/49/50/62/10000/10002`。先核验精确镜像、本人作者、原消息方向与用户所选聊天，再取原 server ID、时间和有限可见内容。原消息 ID 保留完整 uint64 十进制字符串。

文字保留正文；49 使用既有卡片解析器，只输出支持的可见标题或引用回复文字；10000 只保留普通文本通知。其余类型保存类型与原路由/ID/时间，正文为空，由消息页的已有媒体占位显示。没有读取附件字节、语音缓冲、缓存文件、原消息 URL 或密钥，也不将不透明 XML 导出。此功能是发件记录同步，不是本人媒体原件下载。

本机 `TextSender` 成功 observer 仍只使用原 `weal_mac_receive_sent_text_matching` mode 2，要求 type 1、发送完成状态和真实 server ID。新接口拒绝 mode 2；没有把这个文字 hook 宣称为本机所有媒体发送 hook。非文字来源限于网络捕获实际观察到的本人事件，不能据此声称已观察到每一次本机手动媒体发送。

## 产品路径

`sent_messages_v1` 只在精确 270645 网络捕获就绪时提供。应用内新增“同步本人发件记录”确认，传递独立 `sync_sent_messages` 权限，经 Node、宿主、capture source 和 capture session 到达解码入口。旧 `sync_sent_text` 及保存配置保持原含义；缺少新字段时不扩大授权。新许可也覆盖已有文字观察，但不赋予发送权限。

新 `weal_sent_message` 事件在 Node 中再次检查登录、本人、聊天和类型，只写桌面历史。`receive_recovered_text` 增加 `kind` 列，旧行迁移为 1，按账号/聊天/原消息 ID 去重。它不会创建 `receive_messages` 行、Bot 收件位置、收件通知或回复原件，因此不会触发温迪自动回复。账号历史仍由现有桌面登录核验保护。

## 离线验证

- 自有对象原生解码 14/14 测试通过：多种类型的私聊/群聊记录、媒体不读取正文与音频区域、卡片可见投影、授权前不读取 ID/正文、完整 ID、mode 2 不扩展及旧文字行为。
- Node 专项 9/9 通过：13 种类型及群记录、重复事件去重、旧文字权限不能收新记录、能力撤回、独立 UI 开关和保存配置、旧数据库迁移及重新打开、Bot 收件流为空且没有回复原件。
- 受影响 OneBot 回归 122 项中 120 通过，2 项原有独立 macOS fixture 未运行，0 失败。
- 当前 `network_capture.mm`、capture `session.mm`、`captured-source.mm`、宿主 `host.mm` 的 arm64 `-Werror` 编译语法检查通过；解码动态库实际编译并运行自有对象测试。

命令与结果在源码外 `macOS-validation/native-sent-messages-270645-20261209/`。未启动微信、读取真实账号/聊天、发送、改签或运行旧进程握手；不能把这些离线结果当成实际微信接通。
