# Wemac-auto 连接实现参考与本地改动

## 2026-12-10 · 复核当前兼容范围

公开仓库 `main` 仍为 `2154537556ba1f5fb85bbe3d8c77a18217eec4e8`，与本仓库记录的 0.4.0 导入版本一致。包要求 Python 3.10 或更新版本，上游原生后端为 arm64 微信 4.2.1（270601）的精确档案，运行依赖含固定 Frida 17.28.1。可选资源组在包清单另列 Pillow、zstandard 和 certifi。当前 Mac 为 arm64，实际安装微信 4.2.1.96（270688），构建编号与上游支持范围不符。本轮仅核对版本、运行条件、来源和许可，未安装或执行上游组件。[上游依赖清单](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/pyproject.toml) · [MIT 许可](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/LICENSE)

## 2026-12-08 · 实际源码导入

用户要求直接复用上游连接代码后，已导入固定版本 0.4.0 的完整运行源码、MIT 许可和逐文件来源清单。
通用协议层已有合成验证，调用上游的 Python 进程宿主未完成，应用入口未启用。
本机官方微信 `270604` 的既有登录仍未接通。详见 [源码导入与准确范围](MACOS-WEMAC-INTEGRATION.md)。

## 2026-12-08 · 已登录会话与资源交付

已核对上游 `main` 仍指向 `2154537556ba1f5fb85bbe3d8c77a18217eec4e8`。该版本的 Apple Silicon 后端以微信 `270601` 为目标，实测报告使用单独的应用副本和登录。它提供 Python `NativeSession` 和 CLI。WeAL 的回环接口需要 HTTP、WebSocket 及同一登录下的操作证据。本机官方微信的安装包构建为 `270604`，当前仍缺可授权地复用该实例登录的消息来源。[固定版本 README](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/README.md) · [账号隔离](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/account-isolation.md)

WeAL 采用参考项目按收件方、会话和原消息绑定媒体的设计，在现有兼容提供方的消费端补上返回时复核。附件返回后复核登录和附件权限，再允许温迪读到字节。回执查询返回后复核登录和回执能力，再允许更新既有任务。仅有正确的附件摘要或旧任务回执仍不能跨登录交付。此改动独立编写，现有 [Mac 消息协议](MACOS-MESSAGE-INTERFACE.md#同一进程内重新登录) 保持兼容。[上游的授权媒体设计](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/native-incoming-media.md)

在 macOS 27.2.1（26B131）arm64 上用合成账号复现同一账号在附件请求和回执查询期间更换登录。两种结果均被拦截，回执查询没有产生第二次发送。三个相关 Node 测试文件合计 113 项通过、2 项原生进程夹具跳过。Windows 公开版应用逻辑的受控对照通过 104 项。验证范围是合成消息和应用层，未执行 Wemac-auto、启动微信副本、操作真实账号或更新发行包。

## 较早的源码对照记录

联系人更新（2026-12-08）：继续参考同一提交的 `database.py` / `database_agent.js` 的字段分离和显示名选择，独立依据本机 270604 的缓存与字段注册编写 [联系人名称链条](MACOS-NATIVE-CONTACTS.md)。采用可选昵称/备注/alias、ID 路由与不完整来源标记；没有复制或执行其数据库句柄扫描、SQL、钩子或 270601 地址，仍没有完整通讯录数据库入口。本次也是未编译/测试的源码。

后续更新（2026-12-08）：继续阅读同一固定版本的 resources.py/public_download.py/wxgf.py，采用公开原件与微信鉴权 CDN 分开的设计，独立编写 [270604 普通表情链条](MACOS-NATIVE-EMOTICON.md)。此分支明确非原生下载并保留动画字节；没有实现或声称移植上游 WXGF、资源数据库或加密缓存。新源码未编译、未测试，下文“尚无普通表情生产者”为较早阶段。

2026-12-08，按用户提供的项目链接查阅 [HaoyeShen/Wemac-auto](https://github.com/HaoyeShen/Wemac-auto)，本地只读克隆固定在提交 `2154537556ba1f5fb85bbe3d8c77a18217eec4e8`。没有安装、执行其脚本、连接微信或重放其测试。本文记录源码比较及独立静态观察，不是对参考项目实机结果的复验。

## 能借鉴什么

该版本的 [270601 迁移记录](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/migration-4.2.1-270601.md) 描述原生后台收发及辅助进程加载问题；[后端记录](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/backend-completion-4.2.1.md) 继续补充限定历史、会话和资源查询。其通过数与收发结果均是上游报告，不能作为 WeAL 验收。

| 方向 | 参考源码/记录 | WeAL 本次处理 |
| --- | --- | --- |
| 辅助进程加载 | 主程序以外的 WeChatHelper、XPlayer 也加载 `libwxld`，上游记录库验证拒绝本地签名依赖 | 独立检查本机 270604 的依赖、签名权限、arm64 摘要；补写副本准备流程 |
| 加载器进程范围 | 同一个加载库有多个进程消费者 | 根据 WeAL 自己的静态依赖方案增加主程序真实路径限定；辅助程序不装钩子、不接管控制通道 |
| 回调寿命 | `completion.cpp` 用原生完成回调；`session.py` 清理失败时保留连接、锁和脚本 | WeAL 继续使用已有原生回调、`RTLD_NODELETE`、进程内单一会话和任务账本；没有接入 Frida 或复制其回调地址 |
| 版本差异 | `send_421.js` 针对 270601 的七参数提交封装，运行库另有限定 | 270604 保持本机独立定位的工厂、服务、完成函数与摘要，不套用 270601 地址或 ABI |
| 登录复用 | [账号隔离](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/account-isolation.md) 使用独立 Bundle ID/组和登录副本 | 不把独立账号方案作为官方当前登录免扫码的替代；现有目标仍未达成 |

上游资源层还区分公开 HTTPS 下载与微信原生 CDN；历史/资源索引可能晚于来信。后续可据此继续研究完整联系人、发件记录和普通表情，但需针对 270604 独立确定入口、队列、对象寿命和权限范围。本轮没有据这些报告开放相应能力。

## 已写入的加载改动

`prepare_client.py` 原来只重签副本主程序和修改后的 `libwxld`，保留所有辅助程序的腾讯签名。本机静态读取确认两个辅助程序的 arm64 加载命令都有 `@rpath/libwxld.dylib`，并通过 `@executable_path/../../../../Frameworks/ld` 解析到该共享库；两者启用 Hardened Runtime，原权限只有 sandbox、inherit 和 allow-jit。根据 [Apple 的 library validation 规则](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.disable-library-validation)，原签名的辅助程序加载本地重签库存在明确冲突。这是静态推断，没有制造崩溃来验证。

新增流程仅在以后用户批准 `prepare-copy` 时执行：

1. 在已有原应用完整签名和核心摘要核对之外，检查两个辅助程序的身份、Mach-O 依赖、权限与 runtime。270604 另固定各自的 arm64 摘要。源文件与复制后输入必须一致；未知权限/结构拒绝准备。旧 270390 保留原核心限制，但其辅助程序未新增实测依据，须满足同一结构及权限契约，否则拒绝。
2. 只给新副本的这两个辅助程序增加 `disable-library-validation`，保留三个原权限及 Hardened Runtime，不加入主程序的代码页/执行内存例外。辅助程序逐一签名后再封装根应用，清单保留前后文件摘要。未改签原 `/Applications/WeChat.app`，也未执行此流程。
3. 加载器使用 C 路径解析，将当前可执行文件与同一副本的 `Contents/MacOS/WeChat` 比较。其他进程返回 `ignoredProcess`，不注册 dyld 回调、不安装钩子、不处理继承 fd 3。
4. 加入 `__TEXT,__weal_loading` 静态段及版本化 `loading_policy`。准备工具只读检查加载器段；应用设置、宿主和控制清单要求新策略。没有此段的旧加载器必须重建，不能只改清单冒充新实现。旧策略的已准备副本也须重新准备和批准。
5. 应用内副本确认文字明确说明会重签两个辅助程序并允许其加载本地签名库。仍说明登录、钥匙串和免扫码未经证实；未扩大实际操作授权。

270604 辅助程序 arm64 摘要：

- WeChatHelper：`2be4a614228bc2cb25dd19f5625647738a57012b54d17de1dbecae0e2649692f`
- XPlayer：`0e7dcec2fb7854d99cbf49e3755448aa3000fa218e72d1e73354aee5fc5491f0`

源码外证据保存于 `macOS-validation/wemac-reference-20261208/helper-loading-inputs.json`。该记录只含安装包元数据，没有账号或聊天。

## 状态与后续

按用户“先实现，再检查”的顺序，本轮**没有编译、语法检查、模拟测试或产品运行**。没有制作/启动微信副本、改签、读取真实账号/聊天、发送、更新 .app/ZIP 或推送 GitHub。新加载策略的实际初始化次序、沙盒 IPC、辅助程序行为和签名效果仍待后续离线/授权验证。macOS 27.2.1（26B131）arm64 是现有开发环境记录，13.0 只是部署设置，均不是兼容性验收。

本轮也接完上次文件通道遗漏的 Node 消费和源文件构建清单，见 [文件通道](MACOS-NATIVE-FILE.md)。语音/表情、完整媒体范围、发件历史、完整联系人、重启/断线恢复，以及官方当前登录的免扫码复用仍未完成。**仍不能声明理论全量 Windows 对等、已接通微信或满足发布条件。**

参考项目为 MIT，版权为 `Copyright (c) 2026 WeChat auMac contributors`。本次借鉴其辅助程序加载处理与连接寿命设计，WeAL 代码独立编写；没有引入其运行库、脚本、微信副本或私有资料。许可全文保存在 [LICENSE.wemac-reference](../weal/native/macos/loader/LICENSE.wemac-reference)，构建清单已加入该归属文件，尚未生成新包。
