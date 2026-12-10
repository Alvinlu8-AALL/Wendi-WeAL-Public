# 温迪与 WeAL · 公开版

温迪是 AI 微信聊天机器人控制面板，WeAL 是独立运行的本机微信连接后端。保留两款应用自己的界面、头像、主题和语言，不需要 Windows 虚拟机或 WeRC 桌面应用。

Windows 用户请下载 [Windows 0.1.4 完整应用与使用说明](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-preview.20261208)。现有 Windows 附件保持独立，下面说明本次 Mac 公开预览。

本次发行基于已发布的 Windows [v0.1.4-preview.20261208](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-preview.20261208)，使用温迪 0.1.4-preview 和 WeAL 0.4.7-public-preview 的共享功能。Mac 原生适配有独立的功能范围，不代表与 Windows 全功能相同。

## 下载与兼容

在 [Releases](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases) 下载 **macOS arm64** 完整应用 ZIP，包含两款可运行的 .app；自动生成的源码 ZIP 不能代替应用。

| 项目 | 本次发行范围 |
| --- | --- |
| CPU | Apple Silicon arm64；不提供 Intel 微信原生接入 |
| 微信 | 官方独立安装的微信 4.2.1.96，构建 270688；程序还会核对精确二进制指纹。同版本号的不同安装包不保证兼容 |
| macOS | 已核对环境为 27.2.1（26B131）；编译最低目标 13.0，其他系统版本尚未逐版验证 |
| 签名 | 本地 ad hoc 签名，未使用 Apple Developer ID、未经公证 |
| 依赖 | 应用自带 Electron、Python、图像/语音工具；用户自行安装兼容微信并配置模型服务 |

不能承诺所有 Mac、所有微信版本都能直接使用。版本不匹配时应显示不支持，不能用空实现或前台模拟冒充后台收发。

## 首次使用

1. 解压后将「温迪 公开版.app」和「WeAL 公开版.app」移入应用程序目录，再打开。下载后的首次启动若被 Gatekeeper 阻止，按 macOS「隐私与安全性」中针对该应用的提示操作；不需要关闭系统安全保护。
2. 在 WeAL「微信连接」选择自己安装的兼容微信，核对版本，按界面说明创建本机接入副本。副本由用户在本机生成；安装包不附带腾讯微信或已登录副本。创建时会说明本机副本的签名变化和权限。
3. 通过自己的微信及手机完成登录，并按系统实际提示允许微信共享数据访问。确认账号后，只选择自己允许的聊天和发送能力；不需要开放完全磁盘访问或关闭 SIP。
4. 启动 WeAL 本机服务，创建该账号的 Bot 授权，在温迪「首次设置」导入连接配置。服务只监听回环地址并要求认证。地址使用应用实际显示值。
5. 在温迪「聊天测试」填写自己的模型连接，勾选需要的服务授权并保存。密钥由 macOS 系统加密存储；不随人设导出。
6. 在温迪授权聊天，再按界面提示开启监听。未配置模型、未登录或未授权时，不会自动回复。

包内没有预置微信账号、Bot 令牌、模型 API Key、聊天、私人记忆、运行日志或测试会话。首次运行只创建用户自己的本机资料；如果电脑上安装过旧版，已有的用户资料不会因为下载新包自动变成空白。

## 功能范围

已观察到的 Mac 原生能力包括普通好友文字接收、微信在后台时接收原生引用，以及文字原件的原生引用发送、服务器回执和手机引用跳转。共享代码保留模型、人格、回复规则、语料、聊天权限、记忆及 WeAL 管理界面。

以下仍有缺口或未完成实机验收：群聊和真实 @、原生图片/语音/视频/文件/表情发送、部分媒体取件、成员提醒、完整联系人/历史能力、长时与睡眠恢复、多聊天端到端。温迪模型自动回复尚未完成本轮实机端到端验收。不能将上传媒体、功能入口存在或自动化样本通过当作原生能力完成。

本次作为公开预览提供，不标为全功能稳定版。更多说明见 [macOS 使用说明](docs/MACOS.md)。

## 源码、构建与许可

Mac 构建入口为 `release-tools/build_native_macos.py`；固定依赖、构建和签名说明见 [构建说明](release-tools/mac-package/README.md)。源码仓库保留维护用的自动化测试，发行应用不包含本机验收资料或测试账号。

WeAL 借鉴并修改了 [RulerCor/WeRC](https://github.com/RulerCor/WeRC) 的架构与公开 API，不是全部原创或上游官方发行；本次 Windows 共享基线为 WeRC 1.2.16。Mac 原生加载参考 [HaoyeShen/Wemac-auto](https://github.com/HaoyeShen/Wemac-auto)，保留对应 MIT 许可和固定来源；不附带 Frida 运行库。项目自身和第三方许可分别适用，详见 LICENSE、docs/MACOS-NOTICE.md 及应用 Contents/Resources/licenses。视觉素材的权利与待办见 docs/RIGHTS-TODO.md，不能以项目代码许可代替第三方素材许可。
