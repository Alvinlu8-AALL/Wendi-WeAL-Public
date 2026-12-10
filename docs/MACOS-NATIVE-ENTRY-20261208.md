# 原生启动路径的本机检查

2026-12-08，Apple Silicon，macOS 27.2.1（26B131）。本轮从 `8b040fc` 继续。

## 实际进展

本仓库已有独立副本启动路径：应用设置 → `PersonalDriver` → `weal-session-host` →
`WEALOpenApprovedPersonalSource` → 捕获通道。它与仍返回空的官方运行中实例工厂不同。
此前上游 Python 宿主生成受阻，不等于此既有路径没有实现；本轮没有重试上游宿主生成。

`064b527fcaab05b3c1e94997cf1e7a5273fdd612` 修正准备工具的 `codesign -R` 参数：
字面表达式须以 `=` 开头，原写法被系统当成文件名，尚未进入实际签名核验就失败。
修正后，270604 的原签名、镜像、组件及宿主核验通过。

重新构建了 Apple Silicon WeAL 开发应用。最终位置为
`~/Library/Developer/WeAL-LocalBuilds/20261208-native-entry-arm64/WeAL 公开版.app`。
114 个应用源码文件与构建输入一致，30 个 Mach-O 文件通过架构及最低部署目标检查，
应用本地临时签名通过核验。最低部署设置为 macOS 13.0，不代表该版本系统已实测。
通过包内 Electron 的 Node 模式实际调用包内 `NativeSetup.review`，包内 Python 完成只读准备流程。
没有启动 WeAL 主界面。温迪和双应用 ZIP 未重建，GitHub 未发布。

首次打包使用本机 Intel CMake，无法调用升级后只有 arm64 的开发工具。
在构建缓存内下载官方 CMake 4.0.2 universal 包并核对官方 SHA-256 后重试成功；系统配置未修改。
Documents 输出目录的 Finder 元数据导致后续严格签名检查失败，将本轮产物以不携带扩展属性的方式
复制到 Library/Developer 构建目录后，源码、组件与签名检查通过。失败记录仍保留。

## 用户批准的现场范围及结果

用户明确批准创建和重新签名单独的微信副本，并在自行退出原微信后启动，只检查组件加载和登录账号。
没有选择聊天、订阅、读取联系人目录或发送消息。用户确认已退出原微信。

第一份 270604 副本准备成功，位于同一构建目录的 `WeChat-WeAL-270604.app`。
第一次检查没有取得 ready 或账号，应用层结果为 `bridgeNativeUnavailable`。
第二次记录到宿主的具体回复：`state: unavailable`、`reason: capture_unavailable`。
用户看到了正常登录界面，并确认是已有账号头像和“登录”按钮，不是二维码；用户同时允许继续检查。
这说明有正常登录 UI，但不能证明登录成功、已取得账号或免扫码复用最终成立。

系统日志出现本地临时签名的 AMFI `-423` 提示；同时可以看到微信进程继续运行和用户观察到的登录界面，
因此不能将该日志单独解释为系统拒绝整个副本启动。
第二次检查期间，沙盒明确拒绝微信读取 WeAL 的 `Contents/Resources/bin` 目录。
这与连接程序的代码身份核验有关，是可能导致连接失败的具体线索，尚未通过修正后的实机结果确认因果。

`19aac417d140e11dadaf16a8e5e87cacf909f586` 为副本增加仅针对随包宿主目录的只读沙盒例外，
保留原沙盒及原账号目录权限，并在应用确认文字中说明。该设置使用 Apple 公开的路径权限键，
没有关闭系统安全机制、扩大账号目录访问或改写原安装包。
[Apple 路径授权说明](https://developer.apple.com/library/archive/documentation/Miscellaneous/Reference/EntitlementKeyReference/Chapters/AppSandboxTemporaryExceptionEntitlements.html)

第二份 WeAL 开发应用已刷新这两个源文件、重新签名并通过相同静态检查，位于
`~/Library/Developer/WeAL-LocalBuilds/20261208-native-entry-arm64-r2/WeAL 公开版.app`。
原生源文件未变，复用 064b527 时构建的原生组件；尚未制作或启动它对应的新微信副本。

## 本轮期间发现微信版本变化

后续准备检查读取到 `/Applications/WeChat.app` 已是 **4.2.1.53 / 270645**，而此前实际检查和复制时为
**4.2.1.12 / 270604**。新版本严格签名校验通过。自己的命令没有写入原安装包，但微信自身更新或其他
进程的作用尚未查明，不能继续笼统声称原安装包在观察期间没有变化。

新 arm64 核心 UUID 为 `4C4C4463-5555-3144-A1F1-1D597DB7759C`，SHA-256 为
`cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4`。
第二份应用正确以 `unsupported_bundle` 拒绝了新版本，未放宽检查、重签或启动新版本。
第一份副本保留 270604 的原始核心字节，可作为离线对照。

发现版本变化后，先停止继续启动客户端，进行 270645 的离线差异研究。13 个接收/登录锚点在旧位置全部失配；
发送的 37 段旧指纹在新版旧位置也全部失配，不能仅新增版本号或套用旧地址。
结构相似候选只作为继续审阅的线索，未写入运行 profile。

## 270645 的纯解码层续接

进一步根据构造内字段写入、终结器实际调用及虚表引用，为 `receive/layout.h` 增加了
270645 的独立镜像布局，并保留两个旧版本。已确认的字段用于文本、群来源及可见卡片解码；
新文本布局不自动取得媒体原件凭据解析能力。

仅编译 WeAL 接收解码库并执行 9 项合成检查，全部通过。覆盖长短文本、群来源、可见引用/卡片、
原件头、精确版本及虚表、旧布局兼容和媒体范围。没有加载微信代码或运行新版客户端。
记录及可重跑脚本在 `macOS-validation/native-upgrade-270645-20261208/mac-entry-audit/`。

在纯解码检查点，生产启动白名单 `native-profiles.json`、`image-identities.h`、`capture/profile.h` 保持不变。
这份解码库未替换上文两份应用中的组件。新版生产捕获、登录绑定、发送、联系人和下载仍需各自适配。

## 270645 接收/登录适配与实际加载

`e7b6524` 补齐新版 `capture/profile.h`，包含接收调用、终结器、根对象和登录对象的虚表、
账号字段、四个登录生命周期调用点、五段函数的精确边界及摘要。静态证据逐项关联构造写入、
虚表槽和调用参数流，记录在源码外 `native-upgrade-270645-20261208/mac-entry-audit/capture-profile-270645.json`。
同一提交更新精确镜像/准备清单；发送、联系人和下载没有新版条目，仍不会开启。
还允许连接注册等待已经安装的生命周期组件就绪；该等待不重复安装钩子、不查询账号。
启动诊断只记录固定阶段及结果编号，不记录账号、正文或连接密钥。

五个 arm64 自有组件重新编译通过。新应用通过 114 个源码文件、30 个 Mach-O 文件及临时签名检查。
通过包内 Node/Python 完成 270645 的准备检查和独立副本制作，位于
`~/Library/Developer/WeAL-LocalBuilds/20261208-native-entry-270645-arm64/`。
这轮沿用用户明确批准的加载/账号范围：空聊天列表，不订阅，不读联系人，不发送。

21:10:44 开始第一次新版启动检查。宿主在 21:10:56 报 `prepared_process_unverified` 并退出。
系统日志显示首次代码评估和启动持续超过原有十秒预算；21:11:02 的 WeAL 自身日志实际报告
`main-loop-ready detail=1`，即加载器 `armed`，随后因父进程已结束而报告 `control-parent-unavailable`。
这次已经观察到新版接收与登录钩子成功安装，但未建立宿主通道，也未取得账号，不能算收发成功。

随后将宿主的首次进程注册等待改为 30 秒，应用外层启动期限改为 60 秒；后续邀请仍单独限时。
重编译宿主并刷新应用的第二份开发构建位于同名目录加 `-r2`，再次通过 114/30/签名静态检查。
第二次新版检查确认 `control-ready`、`binding-registered`、`invitation-received`，随后
`channel-result detail=3`（传输连接失败）；宿主未取得 ready 或账号。延长等待和宿主代码读取权限
已足以到达连接邀请阶段，没有证据表明此时在等待用户点击登录。

增加仅含 `errno` 的套接字诊断，重编译 loader，生成同名目录加 `-r3` 的应用及独立副本。
第三次新版检查在 21:21:50 明确记录 `socket-connect-failed errno=1`（`EPERM`）。
此时仍是加载器 armed、控制通道已核验，但 pathname Unix 数据套接字未连通。没有读取账号或聊天。
该错误不能单独证明所有沙盒拒绝细节。随后提出经现有认证继承通道交付匿名 socketpair 的本机 IPC，
以保持现有目标核验与 hello。其自有进程合成验证子任务被平台自动安全审查拦截，提示可能存在网络安全风险；
没有取得该验证结果，没有换代理或改写请求重试。该拦截不是匿名连接不可行的技术证明。
方案尚未实现，也不能据此声称传输问题已经修复。

## 验证记录与未完成项

源码外记录位于 `macOS-validation/native-entry-app-270604-20261208/`：

- `static-verification.json`、`packaged-review-final.json`：第一份 WeAL 构建和实际准备检查。
- `prepared-copy.json`、`login-check.json`、`login-check-attempt-2.json`：批准后的副本准备和两次有限启动。
- `system-launch.log`、`sandbox-attempt-2.log`：限定启动时间和进程的系统诊断，不含聊天正文。
- `revision-2/static-verification.json`：第二份 WeAL 应用；准备阶段因源版本变化终止。
- `upgrade-270645-static.json`：新旧安装包及核心的实际观察。
- `task-state.json`：当前授权、阶段和源码提交；以其后续记录及实际 Git HEAD 为准。

新版构建、准备及启动记录另存于 `macOS-validation/native-entry-app-270645-20261208/`，
包括 `components-arm64/build.json`、`static-verification.json`、`prepared-copy.json`、`login-check.json`、
`startup-complete.log`、`cold-start-revision/` 和 `transport-diagnostic/`。
包含微信二进制的独立副本不可放进公开程序包。

尚未完成真实登录账号核验、真实消息收发或完整 Windows 对等验收，不具备正式发布条件。
当前已保存源码与实机记录，测试进程已退出。后续仍需解决新版宿主数据通道和账号核验，再分别适配
发送及其他原生能力；不能将钩子安装成功写成收发成功，也不能绕过上述自动审查重试被拦截子任务。
