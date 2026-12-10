# 270604 普通表情原件：已接线、未编译

2026-12-08，从 `1693c10a02e22041930212f32fd2fa85dd00305f` 继续，按用户要求参考 Wemac-auto 的资源分层架构，补写 type 47 原消息到公开 CDN 取回和媒体交付。本轮仅源码阅读、安装镜像静态分析及代码编辑；**没有编译、语法检查、运行测试或产品**，没有网络下载任何聊天附件。

## 实现范围

参考项目的 `resources.py` / `public_download.py` 将公开原件与微信鉴权 CDN 分开，公开资源结果明确标记非原生下载；其 WXGF 转换、缓存解密和数据库路径另有版本约束。固定参考为 [Wemac-auto 2154537](https://github.com/HaoyeShen/Wemac-auto/tree/2154537556ba1f5fb85bbe3d8c77a18217eec4e8)，源码与实测归属不能混用。本实现没有复制其私有函数地址，也没有引入 Frida、读取缓存或使用上游测试账号数据。

本次以项目现有 Windows 公开版 `dashboard/app/wechat-native/emoticon_policy.py` 的普通表情原件范围为基础：来自直接 `emoji` 的 `cdnurl`，最多 2 MiB，实际 GIF/PNG/JPEG。三个旧 CDN 域名可使用消息声明的 HTTP，但必须带 MD5；允许的其它 qpic/weixin 子域使用 HTTPS。没有从 `encrypturl`、`thumburl` 或任意卡片链接推导下载来源。

### 具体调用链

1. `receive/emoticon_original.*` 和新增 `weal_mac_receive_emoticon_original_matching` 只接受精确 270604/type 47。既有账号、原会话、方向、服务器编号及 10 秒实时窗口检查先于正文；群发言人仍由外层前缀确定。XML 限 20,000 UTF-8 字节，拒绝 DTD、实体声明、重复/带命名空间的直接 emoji 及子节点覆盖。只取直接公开 URL/摘要，输出保留在捕获进程。
2. `capture/native_emoticon.*` 从已核验镜像取得版本范围，将原件绑定同一登录代次、聊天、发言人及消息编号。独立的 `PublicEmoticon270604` 来源要求 C2C fileID/AES 字段为空，不把公开 URL 当作微信鉴权凭据。
3. `capture/session.mm` 在明确 emoticon 权限后提取并登记原件，只发布清理后的媒体头。加载器只登记精确镜像，不在 dyld 回调中初始化网络库、下载或读取账号。能力声明还要求系统 libcurl 的版本/SSL/异步 DNS/线程安全特性检查；这只是未来运行条件，当前机器尚未执行该检查。
4. `media_transfer.mm` 按原聊天、作者、编号匹配已登记原件，再启动公开资源分支。共享现有 128 项/120 秒原件保留、6 项任务、40 秒交付期限、32 MiB 已完成字节及 64 KiB 分块通道。撤权/换号/断开/超时会阻止交付，并由取消标记使传输回调尽快停止；不保证已经进行的网络 I/O 在撤销瞬间归零。
5. `public_emoticon.mm` 在串行工作队列用系统 libcurl 获取原件：3 秒连接期限、8 秒请求期限，禁用代理、重定向、cookie 来源和凭据认证；HTTPS 保持证书与主机名校验。套接字回调检查实际解析地址，只接公共地址范围。拒绝异常状态码、过长头部、压缩响应、超限和不完整正文，不切换 URL 或降级协议重试。
6. 若原消息有 MD5，比较下载原字节与该摘要；MD5 仅是旧资源格式的内容比对，不是身份认证。随后 ImageIO 核对实际格式、完整状态和每一帧，逐帧绘制解码；最多 300 帧、单帧 4,194,304 像素、累计 150,000,000 像素。保留原始 GIF/PNG/JPEG 字节和动画帧，不改标签冒充 PNG、不用首帧替换整段动画。当前 ImageIO 校验在捕获进程工作队列内，尚未实现独立原生解码沙盒。
7. 描述符增加 `native_download: false` 及 `transport: public_https | public_http_md5`，宿主分块接收、重新计算摘要及 Node 驱动核验并保留标记。URL/MD5 不出 IPC。温迪继续使用已有表情读取和独立 Python 拼图流程，选择最多六帧提供给模型；本轮没有执行该流程。

文件形式 GIF 继续走已写入的 type 49 文件下载路径，要求 file+emoticon 两项权限和 2 MiB 上限。此次加入条件化 emoticon 能力后，先前“完全没有表情生产者/能力声明”的源码缺口已变化；**这不证明 GIF 文件实际可下载或识别**。

## 独立静态依据

目标仍是微信 4.2.1.12 / 270604 arm64、UUID `4C4C4478-5555-3144-A131-30F3F94D8ECC`、切片 SHA-256 `f99eae67e97bf49c49e9af799971fdd751138ed0db2c0df25376b3126735b057`。

| 观察 | 本机镜像依据 |
| --- | --- |
| type 47 分派 | `0x40e5efc → 0x40e89a4 → 0x40e8d50 → 0x40efa04` |
| EmojiInfo 虚表 | `0x8625548`，解析槽 +0x18 为 `0x4105da0` |
| 消息正文 | `0x4105e00` 读取传入 Message 的 +0x118 |
| 直接节点 | `0x4105e14` 引用 msg，`0x4105f74` 引用 emoji |
| 原件字段 | `0x4105f94` 引用 md5，`0x41065f4` 引用 cdnurl；encrypturl/thumburl 是另外字段 |

五段函数摘要及字符串引用位置保存在源码外 `macOS-validation/native-emoticon-adapter-270604-20261208/emoticon-static-evidence.json`。这些函数**没有被调用**，五段依据不是五项测试，也没有新增到 C2C 下载的 67 段预检计数。

libcurl 回调、取消和超时合同参考其官方 [套接字回调](https://curl.se/libcurl/c/CURLOPT_OPENSOCKETFUNCTION.html)、[进度回调](https://curl.se/libcurl/c/CURLOPT_XFERINFOFUNCTION.html) 与 [请求期限](https://curl.se/libcurl/c/CURLOPT_TIMEOUT_MS.html)；SDK 头文件用于编写接口。构建清单增加接收解析源、两个捕获源和 `-lcurl`，既有 fixture 的依赖清单同步，未运行构建或 fixture。

## 未完成与接续

- 普通 CDN 表情只达到源码接线，需后续验证 URL 策略、真实 CDN 响应、取消、ImageIO 完整解码、跨进程来源标记和上层拼图。libcurl 最低运行版本为 7.85.0 且需要上述特性，不能据 macOS 13.0 编译设置承诺旧系统可用。
- WXGF、加密资源/表情缓存、离线缓存读取、表情包其它来源、语音原件与转换仍无实现；媒体原件引用也未补齐。未把不支持格式静默转换为静图或缩略图。
- 主程序/辅助程序加载策略、签名后的登录复用、发件历史、完整联系人、客户端重启/断线补收和长期运行仍未完成；没有原签名运行中微信的热接入方案。
- 当前记录环境 macOS 27.2.1（26B131）arm64，部署目标 13.0，均不是兼容验收。本轮没有读取真实账号/聊天、发送消息、制作/启动副本、改签或改变登录，也没有更新 .app/ZIP、推送 GitHub 或发布。

**尚未达到理论全量 Windows 对等或发布条件。** 继续先补实现，之后按用户安排编译和模拟；真实账号相关操作仍需说明具体影响并确认范围。
