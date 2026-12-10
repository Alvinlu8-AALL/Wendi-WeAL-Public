# macOS 捕获通道 v1（开发中）

本协议连接已加载的进程内捕获组件与 WeAL 的驱动宿主。目前仅在自建进程中验证，官方个人微信消息源尚未启用。具体版本、来源和限制见 [组件说明](../weal/native/macos/capture/NOTICE.md)。

加载器需独立核验两个程序的身份，并为这一条连接创建私有、不可复用的 32 字节随机密钥和专用 Unix stream socket。组件不监听网络端口。两端构造时检查内核对端 PID/UID；宿主还核对组件报告的进程启动微秒数。不能把仅匹配 UID、文件名或自报 PID 当成完成身份认证。

每帧为 4 字节大端长度加载荷。长度须为 1 至 262144。控制载荷为 JSON 对象，事件载荷以 `0x01` 开头后接 JSON。宿主收件队列及两端输出队列各限制 128 个待处理帧和 2 MiB；捕获端控制输入一次缓冲一个帧。部分帧保持有界缓冲；截断、超限或写入超时关闭连接。

控制请求格式为 `{"id":"请求 UUID","op":"操作","args":{}}`。响应为同一个 `id` 加 `data` 对象，或 `error:true`。普通拒绝不携带账号、内容或密钥。首次 `hello` 失败直接断开，5 秒内未完成握手也断开。

| 操作 | args | 结果 |
| --- | --- | --- |
| hello | protocol: 1，bootstrap_key: 64 位小写十六进制 | protocol 与 desktop_instance；密钥不返回，随即从会话状态清除 |
| get_status | 空对象 | online；身份暂不可读时为 false，不能据此证明已退出 |
| get_login_info | 空对象 | 原生来源提供的 user_id、login_session_id、desktop_instance，以及实际发送实现的能力；未提供发送实现时均为 false |
| subscribe | scope、conversations（1 至 512 个准确会话 ID）、可选 permissions（text/quote 布尔值，省略则均为 false） | 确认的 scope 和新的 subscription_id |
| unsubscribe | scope、subscription_id | unsubscribed: true；旧编号不能撤销新订阅 |
| text / quote | scope、subscription_id、command | 定向提交结果；必须同时具有聊天及该类型权限，quote 还需已捕获原消息 |
| receipt | scope、subscription_id、command（含完整登录范围和 task_id） | 查询已有任务；不能借查询创建发送，也不能读取已取消授权聊天的回执 |

scope 包含 self_id、登录来源观察到的 login_session_id，以及 desktop_instance 的 pid、started_us。每条事件必须携带相同 scope 与本次 subscription_id。聊天过滤先于正文和原消息编号读取；订阅响应先于任何事件输出。普通手打 `@名字` 不转成真实提及。

明确退出或替换登录时发送 `{"state":"login_ended","scope":原订阅范围}`，然后停止交付。来源暂时失败只暂停；重连不生成登录代次。重连需新的密钥、显式重新确认和新订阅，保留原生登录来源报告的真实代次。原生登录来源还未实现时，禁止将账号 getter 包装成这个来源。

发送扩展及其离线验证见 [原生定向发送通道](MACOS-NATIVE-OUTBOUND.md)。它需要加载器显式传入实际版本的 WEALCaptureNativeSender。现有官方微信源尚未实现此绑定，默认入口仍只接收，发送能力仍为 false；媒体操作始终拒绝。新增协议不能证明微信实际发送过消息。

此协议与加载入口不会自动绕过签名、安装或注入官方微信。生产镜像工厂只接受确切 270390 arm64 镜像，现有应用尚无把组件部署到官方微信的加载器。Intel 微信布局和捕获调用点未实现。
