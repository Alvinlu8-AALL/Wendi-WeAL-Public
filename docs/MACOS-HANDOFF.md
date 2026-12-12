# macOS 公开版维护交接

## 2026-12-12 · 昵称修复公开更新已发布

[下载完整 Mac 昵称修复更新](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-macos-preview.20261212.1)，标签 `v0.1.4-macos-preview.20261212.1`，北京时间 2026-12-12 16:20 发布，源码及应用基准 `34b533a234b6b2494898f380aa4f8135d1f297a1`。完整双应用 arm64 ZIP 为 377,085,777 字节，另附完整公开源码、安装说明、Mac-Verification.json 和 SHA256SUMS.txt。5 个附件 GitHub 服务器 SHA-256 均与本地一致；公开页面和 5 个附件地址匿名请求 HTTP 200，3 个小附件匿名完整下载与本地逐字节一致，两个 ZIP 检查下载地址与服务器摘要。标签指向已验证源码。此前 7 个 Release 的标题、说明和附件 ID、名称、大小、摘要、地址均未改动，Windows 附件保留。

本轮完整 Node 回归 590 项：587 通过、0 失败、3 项需要 Windows 便携媒体运行时而跳过；Python 发行/清理边界检查 12 项通过。两款实际主进程、preload 和渲染使用空白隔离资料启动，温迪 16 页与 WeAL 10 页通过，含授权门禁、模式、管理功能、本机端口冲突、串行启停及认证。完整包 5585 条 ZIP 项目通过逐文件源码、架构、依赖、图标、许可、CRC 和严格签名检查；4311 个源码文件及最终 5 附件隐私扫描无发现，不打包生产账号、模型 Key、令牌、聊天、记忆、日志或维护备份。

新旧包均 4527 个文件，无增删，4520 个逐字节一致。应用源码仅 WeAL 的 backend.cjs、received-row.cjs、ui.js 三处昵称投影/显示/搜索变化；温迪整个应用与 WeAL 原生组件均未变化。WeAL 外层主程序差异确认只在签名，另一差异为许可源码 ZIP 封装时间戳，其中 193 项名称/权限/内容完全一致；安装说明补充昵称能力和缓存边界。不用删模块或关权限达到公开化。未扩大微信、macOS、架构及完整 Windows 对齐声明；仍为公开预览。

本机 /Applications 两款应用的 4525 个文件/链接已比对，功能代码及原生组件与新包一致；WeAL 仅外层签名及第三方源码 ZIP 封装元数据因本机热修复与干净重建流程而不同。本轮不再次替换现用安装，避免无必要的权限刷新；原有连接配置摘要不变，本机 health 200、无认证 API 401。真实昵称显示沿用本轮只读 9 条样本和通道绑定检查，未新增真实发送、手机送达或模型端到端验收。生成的测试应用、隔离资料、合成语音、桌面样本、构建暂存已清理，日志与验证报告保留。

源码在本仓库，公开文件及 release.json 在仓库同级 macOS-public-20261212-nickname，私有维护报告在 ~/Library/Developer/WeAL-Recovery/nickname-release-20261212。启动 `open "/Applications/WeAL 公开版.app"`、`open "/Applications/温迪 公开版.app"`。构建 `python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64`；验证 `python3 release-tools/verify_native_macos.py ARCHIVE --arch arm64 --report REPORT`；完整回归 `node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs`，条件运行时按上一节环境变量提供。下一步为公开反馈与精确版本适配；不要清理生产 profile、钥匙串或现有微信接入安装来初始化。

## 2026-12-12 · 昵称修复公开更新准备

用户授权把本机昵称修复作为新公开更新发布，目标标签 v0.1.4-macos-preview.20261212.1。保留此前 Mac 发行功能和全部旧 Release 附件，从提交的公开源码及固定依赖重新构建两款应用；不打包本机安装目录、微信、用户资料、聊天、模型凭据、日志或恢复备份。兼容范围保持 arm64 微信 4.2.1.96（270688）、macOS 27.2.1（26B131）已核对，ad hoc 签名、未公证；不扩大 Windows 功能对齐声明。

当前源码为本仓库，两款现用应用仍在 /Applications。工作区改动及新增测试已备份至 ~/Library/Developer/WeAL-Recovery/nickname-release-20261212；最终发行文件将放在仓库同级 macOS-public-20261212-nickname/files。构建命令 `python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64`；完整回归 `node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs`，可通过对应环境变量使用随包 Python/图片/语音及自有桌面进程样本。本轮完整 Node 回归已完成：590 项中 587 通过、0 失败、3 项需要 Windows 便携媒体运行时而跳过；12 项 Python 发行/清理边界检查通过。空白资料启动、源码/包隐私扫描、与上版文件比较及远端校验仍待完成。

## 2026-12-12 · 修复 WeAL 归档只显示 wxid（本机已验证，尚未发布）

根因：消息归档投影和前端直接展示会话/发言人 ID，未使用当前已确认微信账号的联系人目录。现在由当前会话内存目录添加显示标签：会话优先备注/昵称，发言人及引用作者使用昵称；保留原始 ID 区分同名，并支持按名称搜索。不改变消息路由、Bot 权限、原始消息 API 或持久化聊天内容。其他账号的目录不能复用；未取得名称时保留 ID，不生成假昵称。当前微信 270688 仅可使用已加载的联系人缓存，不能视为已支持完整联系人数据库或所有群成员名称。

已更新本仓库 weal/app/backend.cjs、received-row.cjs、ui.js，并安装到 /Applications/WeAL 公开版.app；温迪和微信原生组件未修改。小文件恢复备份、测试日志、无聊天内容的验证摘要保存在 ~/Library/Developer/WeAL-Recovery/nickname-display-20261212。原有未提交交接记录已保留。当前本机 WeAL 比 v0.1.4-macos-preview.20261212 多出本次昵称修复，GitHub Release 附件和标签尚未更新；温迪仍为该发行版本。

自动化回归 338 项：334 通过、0 失败、4 条件跳过（含 6 项新增昵称/账号隔离/权限/转义测试）。实机只读 UI 核对当前 9 条归档均显示会话名称和发言人昵称，同时保留 ID；微信通道显示已绑定。本轮未发送微信测试消息、未调用模型、未开启自动回复。更新 ad hoc 签名后原微信共享数据权限记录需刷新：通过系统设置更新同范围权限并正常退出重开 WeAL，自动恢复原微信通道，未重建微信副本或删除资料。四份连接配置 SHA-256 不变、安装文件与源码一致、严格签名通过、本机 health 200。

启动：`open "/Applications/WeAL 公开版.app"`。回归：`env WEAL_VOICE_CODEC_TEST_BINARY="/Applications/WeAL 公开版.app/Contents/Resources/bin/weal-voice-codec" WEAL_IMAGE_CODEC_TEST_BINARY="/Applications/WeAL 公开版.app/Contents/Resources/bin/weal-image-codec" node --test --test-concurrency=2 --test-reporter=tap weal/tests/*.test.cjs dashboard/tests/contact-names.test.cjs dashboard/tests/werc-group-discovery.test.cjs`。完整构建仍用 `python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64`。后续如发布此修复，须从公开源码重新构建干净发行包；当前未扩大微信版本、架构或功能兼容声明。

## 2026-12-12 · 清理旧温迪测试应用并核对 Dock

按用户最新要求，移除维护目录中 4 份旧 Mac 温迪 .app.backup（含部署备份与升级替换备份），使用 macOS 正常移入废纸篓，未清空废纸篓。删除前逐项核验公开版 bundle ID、Mach-O 主程序、非当前安装、无 Windows EXE/DLL/虚拟磁盘及无运行依赖；保留非应用形式的版本元数据。35 份测试日志/验证报告清理前后 SHA-256 一致；现用账号资料、四份连接配置、源码和 Windows 版未操作。微信接入依赖所在 WeAL/WeChat 安装和备份未清理。

Dock 两枚固定图标的路径与文件书签实际解析结果均为 /Applications/温迪 公开版.app、/Applications/WeAL 公开版.app。已将两款安装内共 4525 个文件/链接逐项与最新已发布 v0.1.4-macos-preview.20261212 完整应用 ZIP 比对，全部一致，两款严格签名有效；无 ~/Applications 同名应用。文件书签报告 stale 但仍正确解析当前 /Applications 安装，未重置用户 Dock 或其他图标。

清理后实际 UI 仍显示 WeAL「微信通道已绑定」「已允许发送」；温迪只读检查显示「已找到精确匹配的微信版本和温迪小号」「后端已核对 · 监听未开启」。三个主进程保持不变，本机实际配置端口的 /health 200，未授权 /api/v1/status 401。没有发送消息、调用模型或开启自动回复。当前通过不代表以后微信升级/权限变化永不掉线。

日志、移除清单和保留记录校验在 ~/Library/Developer/WeAL-Recovery/dock-cleanup-20261212；此前完整测试日志继续保存在 WeAL-Recovery/public-release-20261212 与原维护目录。当前代码位置为本仓库，应用从 Dock 或上述 /Applications 路径启动；本次未修改应用代码/签名或 GitHub Release。启动命令仍为 `open "/Applications/WeAL 公开版.app"`、`open "/Applications/温迪 公开版.app"`。后续排障先查当前账号、系统权限和本机日志，不应删除原生接入安装、profile 或钥匙串。

## 2026-12-12 · Mac 新更新已公开发布

[下载本次 Mac 公开预览更新](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-macos-preview.20261212)，标签 `v0.1.4-macos-preview.20261212`，北京时间 2026-12-12 15:26 发布。应用与源码基准提交 `ff3b755db1b8ab9da8251df02567270517fdbf92`。公开源码已同步 main 与 codex/macos-public-release-20261210；后续交接文档提交不改变该发行标签。

五个附件均已上传并逐一核对 GitHub 服务器 SHA-256 与本地一致：完整双应用 arm64 ZIP（376,992,093 字节）、完整源码 ZIP、中文安装/升级说明、Mac-Verification.json、SHA256SUMS.txt。匿名下载三个小附件与本地逐字节一致；匿名完整应用下载地址返回 HTTP 200。再次核对旧六个 Release 的附件 ID、名称、大小、服务器摘要和下载地址不变，Windows 附件未覆盖或删除。

本机 `/Applications/WeAL 公开版.app`、`/Applications/温迪 公开版.app` 已换为发行 ZIP 内的同一应用。钥匙串和同范围微信共享权限重新确认后，WeAL 在原微信进程上恢复通道绑定及发送许可，温迪只读账号检查成功；四份既有连接配置的摘要均未变化。温迪模型未配置、监听未开启；本轮没有新增真实消息发送或模型调用。服务卡片置顶与两个模式已实机核对。

完整 Node 回归 581 通过、0 失败、3 条件跳过，另有 12 项 Python 边界检查；两款完整应用空白资料启动共 26 页通过。公开包不包含维护者 profile、账号、Key、令牌、聊天、私人记忆、日志、测试会话、已登录微信或维护备份。独立烟雾测试运行时、合成语音/桌面样本及错误重打包产物已清理；恢复备份和无凭据验证记录保存在私有维护目录，不参与公开分发。

当前兼容边界：arm64 微信 4.2.1.96（270688），需精确指纹；本机 macOS 27.2.1（26B131）已核对，编译最低 13.0 不等于其他版本已验收；4.2.1.35/Intel 个人微信接入未支持。ad hoc 签名、无 Developer ID/公证。完整 Windows 功能、媒体原生发送、群聊/真实 @ 和模型端到端等边界如发行说明，不能把本次发布写成全功能稳定版。

位置：源码为本仓库；公开文件与 release.json 在仓库同级 `macOS-public-20261212/`；维护报告为 `~/Library/Developer/WeAL-Recovery/public-release-20261212/`。运行用 `open "/Applications/WeAL 公开版.app"`、`open "/Applications/温迪 公开版.app"`，构建用 `python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64`，通用回归用 `node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs`。下一步仍为明确测试聊天内的最少量实机端到端及其他版本适配；不要清理既有接入安装、生产 profile 或钥匙串来做初始化。

## 2026-12-12 · 公开发行包完成验证，本机已换为相同公开应用

发行目标 v0.1.4-macos-preview.20261212。两款 .app 从固定哈希 Electron/CPython/Pillow/Whisper 依赖及已提交公开源码全量构建，未复制用户 profile。已用同一候选 ZIP 中的应用替换 /Applications/WeAL 公开版.app 与 /Applications/温迪 公开版.app。维护恢复备份使用 .app.backup 并取消注册，不作为用户入口；Windows 应用和附件未操作。

最终完整 Node 回归 584 项：581 通过、0 失败、3 项需要 Windows 便携运行时而跳过。首次与编译同时运行时一项 delayed Wendi text and quote after unverified reconnect 超时；单项复跑及之后完整回归通过，未修改或删掉该断言。Python 发行边界 5 项、清理边界 7 项通过。空白隔离资料运行实际主进程、preload、渲染和后端：温迪 16 页、WeAL 10 页通过，包含简洁/专业切换、离线授权禁用、管理表单保留、端口冲突、并发串行启停、health 与认证。逐文件校验公开应用 payload、依赖、图标、第三方许可、arm64 架构、macOS 编译目标、ZIP 完整性和严格签名通过。公开源码扫描无发现。

更新后 ad hoc 签名导致原钥匙串读取等待，用户已在系统窗口完成本人确认。微信共享数据旧权限条目未匹配新签名，经系统「文件与文件夹」移除 WeAL 旧条目、重新请求并开启相同的微信共享数据权限。单点重试曾仍报 bridgeNativeRecoveryUnavailable；在当前权限登记后正常退出重开 WeAL，已自动恢复同一个微信进程（未退出微信/未重新扫码），实际显示「微信通道已绑定」「已允许发送」。温迪只读 probe 成功，显示「后端已核对 · 监听未开启」。四份现用连接配置（接入路径、加密恢复、本机 API、温迪 Bot 配置）更新前后 SHA-256 均相同。未发送新消息、未调用模型、未开启自动回复。

升级说明已写明本人钥匙串确认、共享数据权限及完全退出重开步骤，不通过删除凭据修复；后续应改进手动重试丢失恢复上下文的体验。现有可用通道、原生组件、授权、队列和共享业务未因公开打包移除。仍不宣称 Windows 全功能或零故障；实机端到端与媒体/群聊等边界沿用发行说明。

源码、构建和验证报告在本仓库与 ~/Library/Developer/WeAL-Recovery/public-release-20261212；最终可分发文件放在仓库同级 macOS-public-20261212/files。源码标签和远端发布校验结果将在发布完成后另记。本轮剩余操作：生成带最终升级说明的 ZIP/源码/校验文件，上传新的 GitHub Release，核对远端附件摘要及既有 Windows 附件不变。

## 2026-12-12 · 新 Mac 公开发行候选准备

用户授权将现有成果整理为公开更新并直接发布 GitHub，要求保留已有功能。发行目标 v0.1.4-macos-preview.20261212；不覆盖旧 Release 或 Windows 附件。发行包从提交的公开源码与固定哈希依赖构建，不复制 /Applications 内的运行配置或用户资料。现用微信接入、Bot 授权、账号数据和维护恢复备份独立保留。

核对发现旧打包白名单漏掉 interface-mode.js，已补齐并增加 HTML 脚本打包完整性回归；原生会话/账号范围及授权辅助模块必须随包。新增完整应用检查覆盖 Mac 默认简洁模式、专业模式与离线禁用授权按钮。应用户截图要求，将微信连接页的「温迪连接服务」卡片置顶，保留样式、真实端口和启停按钮，两个模式均可用。

用户报告温迪似乎不能连接。实机只读检查确认 WeAL「微信通道已绑定」，发送接口已允许，本机服务 127.0.0.1:5043；温迪 probe 返回精确版本和账号匹配、stage=available。当前温迪未开启监听且模型未配置，没有新发送。修正模型缺失被映射成原生连接失败的问题：返回 ai_not_configured；工作台未配置模型时引导配置，界面区分后端已核对和监听未开启，不伪造 connected。清理过时的 Mac「后台尚未接通」与 Windows 专用提示。新增回归证明缺少模型时不会尝试连接或发送。

已备份准备发行前的改动与新文件至 ~/Library/Developer/WeAL-Recovery/public-release-20261212。构建与测试结果、最终源码提交、发行附件及链接待完成后补入本节。GitHub CLI 当前无登录，需在候选完整可审查后恢复官方授权再上传；不将旧会话授权视为现存凭据。

## 2026-12-12 · 简洁/专业模式、温迪快捷授权与隔离清理（已装本机，未发布）

WeAL 保留原有头像、主题及页面布局，新增顶部「简洁模式 / 专业模式」。Mac 默认简洁模式，显示微信连接、工作台、Bot 授权与外观；专业模式保留端口、诊断、资料、回执和自定义 Bot 等管理入口。切换仅修改本机界面偏好，不改变授权、账号订阅或连接。原有 Windows 默认专业模式。

Bot 授权页现在直接显示可操作的「生成温迪连接授权」：自动填温迪名称，核对当前原生会话及后台文字发送能力，签发读取/发送权限，可用时带聊天名称权限，并复制原有 API 格式的完整连接配置。专业模式的自定义表单默认填温迪，可继续设置权限；缺少原生会话/发送能力时明确说明原因，不签发假成功。监听和回复哪些聊天仍由温迪管理。

用户已明确批准一次真实授权及导入。实机已完成生成，并在温迪「首次设置」通过「从剪贴板连接 WeAL」核对读取/后台文字回复权限并加密保存。快捷按钮移到折叠区域外，手动粘贴/检查入口保留。此机 Electron 直接读剪贴板未取得内容，已改用标准系统粘贴，再走原有导入、校验与安全存储流程；复制成功不再依赖回读剪贴板权限。复制异常会撤销当次新授权。两次先前失败尝试的授权已撤销，最终温迪授权保留。真实凭据只在本机资料目录；未写入仓库或报告。本轮未开启温迪监听/自动回复，未调用模型、未发送真实微信测试消息。

自动化结果：完整 Node 回归 583 项，580 通过、0 失败、3 项因 Windows 便携运行时条件跳过；使用安装包实际图片/语音编解码器、CPU 离线语音识别和独立桌面身份样本。语音输入为系统合成测试语音。原生 arm64 自有进程协议、账号范围订阅、发送门禁、回执、未知结果幂等验证均通过；不等同真实微信发件验收。授权辅助模块后续针对剪贴板行为的 4 项测试通过；公开发行边界 Python 检查 4 项通过。清理工具 7 项测试通过，覆盖运行依赖、资料/应用/恢复配置保护、符号链接和删除前重查。

已删除三个明确标记的独立验证目录：verification-20261212/test-artifacts、backend-scope-20261212-140007/native-test、backend-scope-20261212-140007/components。仅含合成音频、测试二进制及临时编译输出，共 21 文件、2,775,296 字节。清理前后 WeChat/WeAL/温迪运行进程及四份现用连接配置的摘要完全一致，三款应用严格签名有效；本机 /health 200，未授权 /api/v1/status 401。维护备份、已安装组件、加密账号恢复、Bot 配置、系统权限、密钥串和账号资料未清理。保留无凭据的自动化日志与压缩验证摘要用于交接，不将其放入公开应用。

位置：源码为本仓库；应用 `/Applications/WeAL 公开版.app`、`/Applications/温迪 公开版.app`，当前使用的适配微信 `/Applications/WeChat.app` 为 4.2.1.96（270688），arm64。验证摘要在 `~/Library/Developer/WeAL-Recovery/verification-20261212/verification-summary.json`，原生摘要已汇入该文件；上文旧 native-test/runtime-verification.json 路径因独立样本清理不再存在。临时连接断开不再清空已配对恢复记录；账号/登录/权限变化仍须重新核对。重签后共享数据权限需按系统提示重新登记，不开启完全磁盘访问。

启动：`open "/Applications/WeAL 公开版.app"`、`open "/Applications/温迪 公开版.app"`。通用 Node 回归：`node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs`；具备安装包 Python/编解码器及独立媒体/桌面样本时设置 WENDI_TEST_PYTHON、WEAL_VOICE_CODEC_TEST_BINARY、WEAL_IMAGE_CODEC_TEST_BINARY、WEAL_MANAGEMENT_ASR_TEST_MODULE、WEAL_MANAGEMENT_ASR_TEST_WAV、WEAL_TEST_DESKTOP_FIXTURE 可运行对应条件用例。原生重验：`python3 release-tools/test_mac_capture_session.py --out NEW_OUTPUT --arch arm64`。清理测试：`python3 -m unittest discover -s release-tools -p test_cleanup_macos_validation.py`。清理脚本默认只预览，只接受带专用标记的独立样本目录；`--execute` 前仍需核对目录内容，不能用于清空生产 profile。

当前两款本机应用与本次相关源码逐项一致，GitHub Release 未更新。未完成的边界仍包括真实消息/手机送达复验、模型端到端、群聊与真正 @、原生媒体发送及完整 Windows 功能对齐；4.2.1.35 未适配，不能把本机 4.2.1.96 的结果外推。不能承诺所有环境零故障。下一步在明确授权的测试聊天做最少量端到端验收，再按公开发行边界从干净资料构建发布包。

## 2026-12-12 · WeAL 账号后端与温迪聊天策略分工已调整（本机未发布）

WeAL 新连接默认使用明确的账号范围订阅，不再强制选择好友或群聊。温迪继续通过原有策略管理监听名单、群聊触发和模型调用。传输层仍验证账号、登录会话、进程、Bot 令牌、引用来源及任务幂等。旧的限定聊天恢复配置不会自动变成账号范围；只有显式 account_wide 标志允许空聊天列表，原生 account_scope 必须是布尔值。账号范围接收实时新消息，不会因此自动扫描整个账号历史。可选历史补读仍受已观察会话及原有权限约束。

启动 WeAL 后会对已配置且校验通过的微信安装建立身份连接。首次确认账号后加密记住连接及后端权限。自动恢复仅复用同一账号的既有权限，账号变化须重新确认。修改了原生订阅、事件过滤、恢复记录和本机 UI，并更新温迪首次设置说明。现有布局、品牌与主题保留。

实测 /Applications/WeAL 公开版.app 自动启动 /Applications/WeChat.app（4.2.1.96 / 270688）；完成账号确认后，以空聊天名单绑定账号后端，界面显示「微信通道已绑定」及发送能力。退出并重开 WeAL 后，同一微信进程和登录自动恢复，无选群或重复确认。温迪仍需自己的 Bot 收发授权及模型配置。没有运行模型或发送真实测试消息，本轮没有重新验收手机送达或完整 Windows 功能。

验证通过：相关 WeAL Node 回归，新增范围/恢复权限/界面检查，温迪传输/群发现/结构化入站回归；arm64 全部原生组件编译；原生自有进程内的捕获、账号范围空名单订阅、群聊路由、严格布尔标志、取消订阅、登录代际、原生发送模拟、回执及超过4096条未知任务去重。修正两条既有测试断言，分别与已有错误返回中的 reason 字段和 SQLite 任务账本行为对齐。没有将模拟发送当成真实微信发送。

应用在 /Applications。原版微信备份仍在 ~/Library/Developer/WeAL-Recovery/20261212-existing-install/WeChat-original.app。此次备份、编译及无隐私验证报告在 ~/Library/Developer/WeAL-Recovery/backend-scope-20261212-140007。备份应用使用 .app.backup 扩展名，避免与正式应用注册冲突。最终本地签名已严格验证；WeAL 微信共享数据权限为新签名重新登记，未启用完全磁盘访问。源码及本机应用已更新，GitHub Release 未修改。

启动用 `open "/Applications/WeAL 公开版.app"`。Node 回归用 `node --test weal/tests/macos-conversation-scope.test.cjs weal/tests/macos-management-ui.test.cjs weal/tests/macos-onebot.test.cjs weal/tests/macos-sent-records.test.cjs`。原生验证用 `python3 release-tools/test_mac_capture_session.py --out NEW_OUTPUT --arch arm64`。当前已编译的自有测试运行报告为上述维护目录 native-test/runtime-verification.json，实机状态摘要为 installed-verification.json。微信更新覆盖组件、其他微信版本和其他 macOS 构建需要另行核对。

## 2026-12-12 · 用户授权接入既有微信安装，原生通道和账号已恢复

用户明确同意修改并重签 /Applications/WeChat.app。原版完整备份在 ~/Library/Developer/WeAL-Recovery/20261212-existing-install/WeChat-original.app，官方签名核验通过。安装基于同一既有准备器及随包原生组件，保留微信核心完整文件摘要；主程序、加载库和指定辅助程序已按既有策略本地签名。没有操作账号数据目录。WeALPublic/workspace/mac-native-client.json 的 prepared.bundle 指向 /Applications/WeChat.app，4.2.1.96 / 270688；不再运行 ~/Applications 的额外微信。后者已移到维护目录备份。不能声称未经修改的官方应用支持原样附加。

实际遇到旧授权签名与当前 WeAL cdhash 不匹配。经用户授权，在系统「文件与文件夹」移除 WeAL 自己的过期条目并为当前版本重新开启微信共享数据权限，没有开完全磁盘访问。还将维护备份的 WeAL .app 改为 .app.backup 并取消其旧注册，正式入口保持 /Applications/WeAL 公开版.app。此后 13:54:40–41 日志出现 recovery-ready、ipc-directory-available、invitation-received 和 channel-result detail=0。当前微信来自 /Applications，WeAL 已实际报告本次登录账号和会话标识、进程核验通过。用户已扫码登录，联系人目录已载入界面，仅用于选择授权。正在等待用户选择聊天并绑定，代理未发送任何测试消息。

WeAL 服务仍使用本机 5043，health 200，受保护状态请求无凭据返回 401。相关界面与本人发件测试通过（两个 Node 文件）；此前完整 OneBot 回归通过。本轮尚未重新验证消息接收、发送回执或手机送达，不代表 Windows 功能对齐。源码/UI 变更及本机配置均未发布到 GitHub。以后微信自动更新可能替换本机加载组件，WeAL 签名变更也可能需要重新授权。不要再次清理当前接入应用或配置。

启动用 `open "/Applications/WeAL 公开版.app"` 后点「启动或连接微信」。聊天范围由用户选择。自动化回归用 `node --test weal/tests/macos-management-ui.test.cjs weal/tests/macos-sent-records.test.cjs weal/tests/macos-onebot.test.cjs`。维护结果摘要在上述维护目录 result.json，不含账号、联系人或聊天内容。

## 2026-12-12 · 恢复旧通道，核对原版接入缺口

复用了现有 NativeSetup、原生组件及 API，重建 ~/Applications/WeChat-WeAL.app（4.2.1.96 / 270688），配置写入 WeALPublic/workspace/mac-native-client.json。原版 /Applications/WeChat.app 未修改。副本与 WeAL 严格签名核验通过；当前 WeAL API /health 返回 200，受保护状态路径返回 401。三个相关 Node 测试文件通过。修改只读版本检查的窗口焦点条件，制作副本与启动仍由本机界面确认，IPC 主窗口及主 frame 核验保留。备份在 ~/Library/Developer/WeAL-Recovery/20261212-133713，含改动前源码、补丁、应用与副本元数据，不分发。

实际副本启动日志出现 main-loop-ready、control-ready、binding-registered，同时 recovery-unavailable。WeAL 报「接入副本未能提供有效的微信共享目录」，未完成通道。副本进入扫码登录。未读取联系人、未授权聊天、未发送。用户随后明确要求直接使用原版安装，因此已正常退出副本并重开 /Applications/WeChat.app。没有把副本进程运行当成收发完成。

核实 session/personal_wechat.mm 中 WEALOpenPersonalSource 对正在运行的官方应用直接返回 nil。原版接入入口实际返回 state=unavailable / reason=unsupported。现有日志成功项属于经过加载组件的副本，不能声称原版直接接入可复现。直接改动原安装涉及替换官方签名，尚未执行。需先明确用户是否接受修改原安装，或要求保持官方应用不变。后者仍是未实现的原生接入需求。Windows 功能对齐未完成。

## 2026-12-12 · 本机 WeAL 连接页调整，未发布

源码在 weal/app/ui.js、mac/bridge-ui.js 和 mac/service.cjs。对现有公开版应用备份后同步这三个文件，重新临时签名，安装在 /Applications/WeAL 公开版.app。启动用 `open "/Applications/WeAL 公开版.app"`。严格签名检查通过。测试用 `node --test weal/tests/macos-management-ui.test.cjs weal/tests/macos-sent-records.test.cjs weal/tests/macos-onebot.test.cjs`，三个文件的测试通过。

实机显示微信未连接、检测到 4.2.1.96（270688），本机服务 127.0.0.1:5043 运行中。连接步骤前置，端口与诊断折叠。内置只读检查模块独立核对版本、构建和 arm64 核心指纹匹配。自动操作首次检查按钮返回「请先选择微信应用并核对兼容性」，未进入第二步。需复核窗口焦点与当前页面条件。原接入副本已清理，本次没有重建、授权或测试收发。Windows 功能对齐仍未完成。

## 2026-12-12 · 微信 4.2.1.35 兼容性调查

尚未适配或发布。现有档案中的 4.2.1.53 与目标不同。本机 /Applications/WeChat.app 为 4.2.1.96（270688），当日从腾讯 Mac 微信官网取得的 4.2.1 DMG 只读核对为 4.2.1.98（270690），已卸载磁盘映像。目标原包与构建号尚缺，未更换已安装的应用。

在仓库根目录运行 `./release-tools/wechat-version.command`，可附加 WeChat.app 路径。已验证本机版本读取、模拟 4.2.1.35 缺少构建号以及异常字段拒绝。工具仅读取应用元数据与系统版本，不能证明收发能力。下一步取得目标原版安装包或仅含 WeChat.app 的压缩包，核对版本、架构和签名后评估兼容性。构建与启动沿用现有说明。

## 当前发行

[Mac 公开预览 v0.1.4-macos-preview.20261210](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-macos-preview.20261210) 已发布，应用源码为 `06ac93827484cd72210dccc27be6dbcfd75e987c`。包含两款 arm64 应用、源码、安装说明和校验值；原 Windows 附件保持不变。兼容、签名及功能限制以 README.md 与 MACOS.md 为准。

本文件不记录维护者的微信标识、聊天、密钥或授权数据。公开包为首次配置状态，没有维护者的运行资料或腾讯客户端。旧本机测试资料和开发包已清理，后续不能使用过期的开发路径或先前会话继续发送。

## 位置与入口

源码为本文件上一级仓库，分支 codex/macos-public-release-20261210。dashboard/app 是温迪共享逻辑；weal/app 是 WeAL 自有界面和本机后端；weal/native/macos 是固定微信构建的原生适配。

本机应用位于 `/Applications/温迪 公开版.app`、`/Applications/WeAL 公开版.app`。发行文件在仓库同级 `macOS-public-20261210/files/`，release.json 记录 GitHub 链接、源码提交和公开附件摘要。两款应用没有沿用旧 profile；正常启动直接打开对应 .app，再由使用者自行登录、配置和授权。

## 构建与检查

```sh
python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64
node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs
```

固定构建依赖和签名方法见 release-tools/mac-package/README.md。隔离应用检查使用 release-tools/macos-full-app-smoke.cjs；必须使用隔离资料目录，不连接维护者的账号。维护用自动化测试源码保留，私人验收数据和运行日志不分发。

本次修复包括本机 HTTP 端口持久化及串行启停、原生回执在同一超时预算内有限只读重查、管理页状态刷新保留 iframe/表单，以及打包签名验证。没有通过重新发送来掩盖未知发送结果。

## 后续边界

只声明已实现和有证据的能力；新增微信构建须独立核对指纹及调用约定。不能将管理入口、上传媒体或模拟样本当作原生收发完成。重点仍是媒体发送、成员提醒、群聊/真实 @、长时恢复和完整温迪端到端。生产签名、公证、Intel 与其他 macOS 版本仍需后续工作。

## 2026-12-10 · 本机后续清理

用户明确要求保全 Windows 版后继续清理冗余 Mac 版。Windows PE 程序和六个 DLL 与原 Windows 包匹配，54 个受保护 Windows 文件清理前后摘要一致，Windows 虚拟磁盘未操作。

6 份旧 Mac .app 已删除，8 个旧 Mac 应用安装 ZIP 已删除；后者先核对应用包标识、版本、启动器及原生 Mach-O，再删除。旧源码与源码包未删除。系统旧测试注册项已清理，不再沿用它们定位应用。

继续使用的应用位置仍为 ~/Applications 中的温迪公开版和 WeAL 公开版，以及 /Applications/WeChat.app 原安装。当前发行源码、分发文件位置及构建命令沿用上文。此次没有变更远端 Release。废纸篓未清空；本机应用清理不代表删除微信原始聊天。
