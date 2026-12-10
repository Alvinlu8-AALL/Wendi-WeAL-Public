## 2026-12-10 18:44后 · r5真实通道/账号/指定好友已再次成功，窗口工具中断绑定

本轮用户明确继续。r5原钥匙串等待已结束，WeAL界面可操作。冷启动r5路径匹配副本成功加载控制通道，但共享数据权限返回EPERM；系统日志明确旧WeAL代码要求与当前签名不匹配。按用户此前明确同意开启同项共享数据权限的授权，通过系统设置移除旧WeAL文件与文件夹条目、正常退出/重开r5 WeAL，冷启动生成当前签名条目，再开启Data shared by WeChat and affiliated apps。没有修改TCC数据库、没有授予完全磁盘访问或改变其它应用权限。

18:44:19.757 实际微信副本日志 channel-result detail=0（connected）。本轮既有账号Enter Weixin进入后，主界面出现，WeAL先等待在线、随后显示「已读到接口账号，请在下方确认」。再次通过原生联系人缓存按用户提供的微信号精确匹配同一个指定好友/内部ID。只核对该好友；详细私有目标仍在 test-scope-private.json。

随后点击选择该好友、使用所选聊天并勾选账号/发送框的串行操作被CUA工具 input_required did not complete within 10 MRTR rounds 中断。下一次调用长时间后内核重置，绑定变量丢失；重取WeAL及Finder操作均返回cgWindowNotFound。不能断言最后的「确认账号并绑定」已执行。已经请用户解锁并显示当前WeAL窗口，等待恢复后先读实际UI状态再继续，不要重做账号授权、不要因界面工具问题重启当前连接。

最后只读核对：r5 WeAL PID53361、host53404、微信副本53405都仍运行；消息表、send_tasks、管理发件表均为0。没有提交测试消息，也没有真实收件成功证据。r5本机Bot HTTP仍未启动；没有签发Bot凭据或启动温迪端到端测试。

证据：源码外 connection-live-270688-20261209/contacts-r5/startup-after-permission-renewal.log、permission-retry.log、progress.json。前者包含18:44实际通道成功；后者保留之前签名要求不匹配和拒绝记录，不能把旧拒绝当当前失败。继续时保留当前r5，不切换r6；先完成唯一已授权文字的真实提交与回执。r6构建/离线验证仍有效但未部署。完整Windows对齐未验收；未清理副本，未上传GitHub/发布。

---

## 2026-12-10 最新 · 路径预检、内联语音及 AppGroup 同实例重连已保存

用户要求继续至目标完成，并在完成后清理重复微信副本。清理清单已保存源码外 connection-live-270688-20261209/duplicate-copy-inventory.json（9个WeAL开发目录副本）；尚未清理，任务仍未完成。不要删除 /Applications/WeChat.app、微信容器/聊天资料或当前配置引用的副本。

最新代码提交：3b89165（旧副本宿主读取路径预检）、53e9949（270688完整内联语音）、8aa4169（AppGroup同实例重连）。编译目标仍13.0、实际环境macOS27.2.1/26B131、微信4.2.1.96/270688精确arm64、SDK27.2，不能称Intel原生可用或逐版兼容。

本轮实际连接操作：r5钥匙串等待一度结束，界面可操作；旧 r4 副本没有恢复端点，重连失败。随后向确认为本任务副本的旧PID17565发送SIGTERM；GUI正常退出遇不可读取对话框，不能记成正常退出成功。r5冷启动同一r4副本（PID36690）出现 control-code-identity-unavailable。两个host二进制SHA/CDHash相同，但r4副本沙盒只读例外仅包含r4宿主目录，无法核验r5位置的宿主。这不是微信原号原生账号接口回退；已补启动前路径预检，提示需重制副本。

已为r5独立准备路径匹配的微信副本，核对后结束失败的r4副本PID36690，正常退出r5 WeAL并更新已有隔离资料配置，旧配置/恢复密文备份在 contacts-r5/。现在所选副本路径 ~/Library/Developer/WeAL-LocalBuilds/20261209-native-entry-270688-arm64-r5/WeChat-WeAL-270688.app；WeAL继续使用r4/connection-profile。r5 WeAL重开时PID38131，securityd明确显示请求 WeAL 公开版 Safe Storage，SecurityAgent PID38170；尚待用户完成系统弹窗确认。工具禁止操作SecurityAgent，已通过问题请求用户自行确认，不索取密码、不绕过。最后核对时没有运行中的微信或host；不再沿用“原微信仍登录运行”的旧快照。真实发送次数仍为0，消息收件仍无成功证据。

270688语音最小项：独立核对精确构造0x41f441c在type34路径复制音频到+0x78、在既有捕获点0x41f49bc之前设置+0x108=1。41项静态检查/3段函数、21项自有对象解码、两架构编译、6例本机媒体交付与实际codec、13项Node语音检查通过。仅完整inline SILK/AMR原件；不含分片重组、历史音频、语音原生发送或其他媒体适配。证据 native-upgrade-270688-20261209/inline-voice-20261210/。

同实例重连：新副本的恢复socket移至Foundation提供的AppGroup/.wr短pathname；首次认证冷启动返回恢复目录，经过host ready/driver/runtime及确认范围进入已有加密resume，重开传给确切原进程。仍核对原实例、UID及签名，结果未知不重发；新AppGroup副本不回退旧/tmp路径。自有目录中实际fork/Unix套接字、两架构严格编译/loader与host链接通过，Node127通过/2项既有条件跳过/0失败。初次新用例微任务等待不足的失败记录保留，已修正。未访问真实AppGroup/账号/聊天，此链真实沙盒恢复仍待新包/副本验证。证据 recovery-appgroup-20261210/。

r6 WeAL已由源码8aa4169统一构建，位于 ~/Library/Developer/WeAL-LocalBuilds/20261209-native-entry-270688-arm64-r6/WeAL 公开版.app；161个payload与源码核对、严格临时签名通过。实际Electron加载r6 payload的隔离主进程/预加载/渲染/后端检查通过10页、草稿保存及API启停，errors=[]；没有微信操作。报告 development-app-r6.json 和 full-app-r6.json。尚未替换当前r5或准备r6微信副本。恢复后先读用户钥匙串确认回复，继续r5路径匹配副本的已授权单好友、新测试消息和一次固定文字测试；私有ID及范围保存在test-scope-private.json。不要扩大到其他聊天、文件传输助手、历史读取或重复发送。真实微信功能、温迪端到端及完整Windows对齐仍未验收，未推送GitHub/发布Release。

---

## 2026-12-10 接续状态：r5 等待系统钥匙串确认

用户已将窗口显示后，通过 r4 GUI 成功开启同一运行实例恢复，生成 mac-personal-resume.enc。随后使用正常退出结束 r4 WeAL 及其宿主，保留微信副本 PID17565 的登录。已启动 r5 WeAL（当时PID23075），继续使用 r4/connection-profile，未创建或修改微信副本。

r5 主线程采样停在 SecItemCopyMatching / SecKeychainItemCopyContent；securityd 日志明确为 r5 请求「WeAL 公开版 Safe Storage」，因开发临时签名变化而显示钥匙串提示。SecurityAgent 当时PID23083。电脑操作工具明确禁止控制 SecurityAgent，已请用户自行在系统弹窗确认，不要求提供密码。用户尚未确认完成；恢复时先查看当前用户回复及实际进程，不重复启动另一实例，不绕过钥匙串。

代码修正已保存于 db7ad1d94839a37164caaa12b28942acb73d2f31。r5 尚无恢复原生连接成功证据；真实测试文字仍未提交，收件仍无成功证据。已有授权仅限私有记录中的指定好友、新测试消息和一次固定文字，继续有效。详情在源码外 connection-live-270688-20261209/contacts-r4/progress.json，启动采样在 native-upgrade-270688-20261209/r5-startup-sample.txt。系统/微信版本及功能缺口沿用下方记录。未上传 GitHub，未发布 Release。

---

## 2026-12-09 23:50 · 共享数据权限已恢复，指定联系人和订阅已接通

r4 的共享数据拒绝已实际解决。系统日志先报告 WeAL 的既有 code requirement 与当前临时签名不匹配；在用户明确批准后，通过系统设置移除并重新生成 WeAL 的 Files & Folders 项，再启用「Data shared by WeChat and affiliated apps」。23:37:12 原生 channel-result=0，随后取得账号。未改 TCC 数据库、未授予完全磁盘访问、未放宽微信沙盒。证据在源码外 `connection-live-270688-20261209/contacts-r4/permission-on-first-retry-tcc.log` 和 `startup-after-permission-renewal.log`。

已通过原生已加载联系人缓存，按用户提供的微信号和昵称精确匹配唯一好友内部 ID。GUI 仅选择该好友、确认账号、新消息接收及已授权文字发送；历史恢复未开启。界面显示「接口已连接，微信实际收发尚未验证」。私有 ID 和范围仅存源码外 `test-scope-private.json`。此次目录核验不代表全量联系人数据库适配；270688 仍为 loaded_cache/complete=false。

真实发送测试在管理页预览前发现两个应用层问题：iframe 缺少 allow-forms，表单按钮没有生成草稿；管理页复用了要求 HTTP 服务启动的能力状态，导致原生已连接仍显示发送未就绪。已修正管理页表单配置，并让本机管理能力独立于 HTTP 开关；原 HTTP 能力判断保持原行为。7 项核心/界面回归和 11 项发件队列回归通过。真实 Electron 主进程/预加载/渲染/后端的隔离测试通过全部10页，实际点击表单保存并预览一条自有草稿，确认没有原生发送尝试；本机API启停通过。记录 `native-upgrade-270688-20261209/management-form-r5.json`。

新版 WeAL 开发应用在 `~/Library/Developer/WeAL-LocalBuilds/20261209-native-entry-270688-arm64-r5/WeAL 公开版.app`，160个payload已核对、严格临时签名通过，原生组件复用 r4。没有创建新的微信副本，没有替换运行中的应用。当前仍是 r4 WeAL PID17474、host17564、微信副本17565；新包尚未接管真实连接。窗口工具返回 cgWindowNotFound，已请用户显示 WeAL 窗口，等待恢复后继续；不要误认为微信进程退出或重复请求账号/好友测试授权。自动恢复按钮的尝试没有确认成功，也未生成恢复文件。

最后只读核对本测试资料库：receive_messages=0、send_tasks=0、mac_management_sends=0。真实微信消息尚未捕获，测试文字尚未提交，不能声称收发成功。下一步在不改原安装及既有微信副本的前提下启用新版 WeAL，然后仅对获准好友发送一次固定测试文字并核对原生回执；结果未知不得重发。已有单条测试和共享数据权限授权继续有效。不要把旧的文件传输助手建议当作范围。

环境仍为 macOS27.2.1（26B131）Apple Silicon、微信4.2.1.96（270688）、SDK27.2；13.0只是最低编译部署目标。温迪端到端及完整Windows功能对齐仍未验收，未推送GitHub或发布Release。

---

## 2026-12-09 最新 · 已接通账号，正在为指定聊天装入联系人适配

用户已确认登录完成，并明确授权对一个指定普通好友核对标识、接收测试期间新消息、发送一次固定文字“WeAL macOS 连接测试”；又提供了该好友资料微信号。私有目标保存在源码外 `macOS-validation/connection-live-270688-20261209/test-scope-private.json`，不要把微信号/内部ID写入公开源码或日志。初始文件传输助手方案已被更正并由用户同意改为指定好友，不要再使用文件传输助手。还未订阅或发送。

r3实际原生通道与账号成功的证据仍有效。为定位当前版本的好友内部ID，已独立适配270688已加载联系人主缓存和LRU，保留complete=false：15段函数指纹、75项静态检查、29条调用关系、51项自有缓存检查通过，arm64/x86_64严格编译通过。源码提交70b7a67665b73d726065c785cd696f6f3bd275f7，原生地址不是用全局偏移猜测。证据 `native-upgrade-270688-20261209/contacts/`。

r4完整开发应用及微信副本已构建/准备，包含联系人适配和连接错误反馈。路径 `~/Library/Developer/WeAL-LocalBuilds/20261209-native-entry-270688-arm64-r4/`；160个payload源码核对和临时签名验证通过，SDK27.2。随后按精确路径校验并SIGTERM结束本任务旧r3 WeAL PID99306与微信副本PID8782，两者已退出；没有操作/Applications原安装。r4 WeAL已用新的空connection-profile启动，当前并未保留r3的活动连接。

当前阻塞是窗口操作工具再次noWindowsAvailable（先前还有timeoutReached）；r4窗口实际已显示，但代理未能点击连接。已请用户在r4点「启动或连接接入副本…」、保持聊天ID为空并核对账号，若出现旧头像直接进入。等待这个操作回复；继续先核对当前实际进程和日志。最后检查暂无WeChat/host进程。不要把r4准备成功称为已运行或收发成功；不要继续让用户重复授权已同意的指定好友范围。

下一步：r4实际连接与账号 → 联系人缓存按用户给定微信号确认唯一内部ID → 仅选择该好友 → 开启获准新消息接收与一次固定文字发送。微信号alias不能直接当内部路由ID。若缓存无目标，说明实测局限并继续处理，不能猜测或扩大读聊天范围。当前完整Windows功能与温迪端到端仍未验收，ZIP/GitHub未更新。

---

## 2026-12-09 23:07之后 · 实际通道及原生账号已成功

最新实际结果取代下方“无ready/账号”的旧状态：确认残留的PID99511属于本任务r3测试副本，用户已说明退出以便重新启动；按精确路径核对后向该残留进程发送SIGTERM，确认结束，未操作/Applications原安装。通过当前WeAL图形界面以空聊天名单重新启动。新宿主PID8781、微信副本PID8782，23:07:42日志channel-result detail=0，对应枚举connected；WeAL先显示等待账号在线，随后实际显示“已读到接口账号，请在下方确认”，证明原生账号已取得。

微信副本提供既有账号的Enter Weixin按钮，已点击；用户最终明确“登录完成了”，以这条更正为准。观察过程未出现QR请求。真实消息收发仍未验证：接收/发送复选框都未勾选，未读取联系人，聊天名单仍为空。用户已明确批准一个指定普通好友的新消息接收及发送一次固定文字“WeAL macOS 连接测试”，并提供了该好友的微信号。最初文件传输助手建议已纠正，因为该系统联系人被现有适配过滤。准确私有目标及授权记录在源码外connection-live-270688-20261209/test-scope-private.json，不上传。当前需将微信号解析为经核对的内部聊天ID；不要猜测ID或扩展到其他聊天。

保留当前WeAL和微信副本连接，不重新打包覆盖/重签运行中的副本，不因旧失败记录继续让用户退出登录。证据在connection-live-270688-20261209/full-app/cold-start-after-permission.log、native-account-connected.json及更新后的connection-summary.json。公开记录不写真实账号ID。底层通道和账号成功不代表消息收发、所有Windows功能或正式发布验收已经通过。

---

# 微信 4.2.1.96 / 270688 接入记录

2026-12-09，在 macOS 27.2.1（26B131）Apple Silicon 上继续用户授权的独立副本加载和账号检查。原微信退出前读取到270645，退出后安装目录已为270688，准备器因此拒绝旧绑定。没有把新版本加入旧地址表直接启动。

## 新版本代码

arm64 UUID `4C4C4468-5555-3144-A1D3-8FC61562259E`，切片 SHA-256 `4093bbaef71ac8ca13842e4477ef947e08c6525a0406ba961cbbba747d06992e`。独立核对接收对象布局、原消息编号和文字/引用字段，四处登录生命周期调用、根对象/账号虚表、函数前缀和五段函数指纹。文字及文字引用走完整客户端 MessageManager 发送与按 local ID 回查，不退回不写入原聊天的低层提交。

证据在源码外 `macOS-validation/native-upgrade-270688-20261209/`。接收11项自有合成检查通过；发送399项静态核对覆盖115函数、212调用映射及15组虚表，sender120项自有断言、store新增4次提交和12次回执状态检查通过。arm64与Intel发送语法编译通过，产品arm64五组件已编译。7项相关Node集成通过。上述结果不代表微信真实执行发送、手机送达或完整Windows对等。新版媒体原件、媒体引用、联系人、历史补读和本人发件同步未因文字适配自动开放。

开发应用在 `~/Library/Developer/WeAL-LocalBuilds/20261209-native-entry-270688-arm64/`。160个payload文件与源码核对通过，签名核验通过；部署目标13.0，实际SDK27.2。复用已有随包运行时和媒体工具，只重编译本轮原生组件。

## 第一次实际加载

22:26:08至22:26:32（北京时间），使用空聊天名单启动独立副本。实际观察到 `main-loop-ready detail=1`、`control-ready`、`binding-registered`、`invitation-received`。分阶段诊断明确为 `socket-connect-failed stage=connect errno=1`。这比历史共用错误日志更具体，但没有同时点/PID的sandbox deny日志，不能声称已从系统报告确定所有原因。

未取得ready或账号，未订阅、读联系人或聊天、发送。检查结束后未发现微信进程；没有将其退出原因推定为正常退出。报告在 `macOS-validation/connection-live-270688-20261209/`。

## 共享目录方案

[Apple应用组文档](https://developer.apple.com/documentation/BundleResources/Entitlements/com.apple.security.application-groups)规定这类Unix域套接字放在应用组容器中。当前宿主在普通临时目录创建端点；安装包签名已声明 `5A4RE8SF68.com.tencent.xinWeChat` 应用组。这是明确的配置差异，而非完整运行因果证明。

新代码保持原pathname Unix套接字、内核对端PID/UID与代码身份核验。通过现有已认证控制通道请求目录元数据，由副本用Foundation的 `containerURLForSecurityApplicationGroupIdentifier:` 查询签名中声明的应用组目录。该 API 在 macOS 上返回 URL 并不证明访问已获系统许可；实际访问结果以创建通信目录和系统日志为准。返回不可用时停止，不编造目录或增加应用组声明。宿主只在返回目录下创建自己的mode0700临时子目录和socket；删除时仅清理自己的端点，不列举、读取或删除已有微信文件。不改变沙盒，不传递匿名数据socket或SCM_RIGHTS，不重试此前自动审查拒绝的匿名通道方案。

第二份开发应用后缀 `-r2`；它重新编译loader与host，其余未改组件核对来源一致。新准备清单包含 `ipc_directory_protocol:1`。旧副本仍按原协议识别。实际结果以随后记录为准，编译本身不算修复连接。


## 第二、三次加载及完整应用验证

22:34:23–22:34:39 的 r2 加载返回 `ipc_group_endpoint_unavailable`。r3 只增加分阶段诊断，22:37:42–22:37:57 明确失败在 `listener-failed stage=directory errno=1`，即宿主在返回的应用组目录下创建自己的临时子目录时被拒绝，尚未进行 bind/connect。这两次仍无 ready、真实账号或消息。

22:42 在 r3 的完整 WeAL 图形应用、独立空资料目录中再次执行同一范围。系统日志将访问归给 `org.wendi.public.weal`（PID99306），实际目录操作来自 `weal-session-host`（PID99510），微信副本 PID99511。`kTCCServiceSystemPolicyAppDataDetailed` 请求 `62488.67` 的 `authValue=0`，随后同宿主报目录阶段 EPERM。此时可以确认涉及其他应用数据的系统授权拒绝；不能把 `authReason=2` 自行解释为用户点击了拒绝。用户明确说未见授权弹窗。

报告目录为 `macOS-validation/connection-live-270688-20261209/`，含根目录首次报告、`group-directory/`、`group-diagnostic/` 和 `full-app/`。`full-app/access-decision.log` 保留同时点/PID的 TCC 决策，`startup.log` 保留原生阶段。旧报告字段 `read_directory:false` 指未读取联系人目录；此次有查询应用组目录 URL，两者不能混同。

## macOS 27 授权规则及重连状态

[Apple macOS 27 发布说明](https://developer.apple.com/documentation/macos-release-notes/macos-27-release-notes)明确，跨开发团队访问 App Data/App Group 容器默认拒绝，不再弹窗，由用户在隐私与安全设置管理。同页记录：无 Bundle ID 的进程不能获得特定他方容器授权。当前日志的责任应用有 Bundle ID，但裸宿主只有签名标识；先依据实际重连结果，不推定这条已知问题一定命中。

22:48 左右，只读查看系统设置「文件与文件夹」时，已观察到「WeAL 公开版 → Data shared by WeChat and affiliated apps」开关为 on。代理未更改该开关、未增加完全磁盘访问权限，亦未修改 TCC 数据库。此前失败与此时开启是两个时间点，不能推断权限已对新请求生效。

随后尝试通过现有 WeAL 窗口重连，但电脑操作工具出现 `noWindowsAvailable` / `AXError.invalidUIElement` / ScreenCaptureKit `-3811`，没有成功触发。已请求用户代点同一连接按钮并保持聊天名单为空；继续时先检查用户回复和实际日志，不能把“点击尝试”写成重连结果。此时微信副本 PID99511 仍在运行，不自动结束它，不另开第二实例。

当前开发应用在 `~/Library/Developer/WeAL-LocalBuilds/20261209-native-entry-270688-arm64-r3/`，`connection-profile/workspace` 是隔离配置。最新双应用 ZIP 仍来自5ddf87a，不含本轮源码。正式发布条件未达到；不要上传本地包含微信二进制的副本。

下一步集中处理真实通道：已授权的空聊天名单连接 → 原生账号核验 → 明确测试聊天及读/发范围 → 真实来信到温迪、定向文字与引用回执。捕获点及发送代码已有本版静态/自有验证，仍无微信真实消息、发送或免扫码复用的证明。用户提出的探针观察方式是捕获点动态验证的一部分，不能代替组件到 WeAL 的传输与账号核验。


## 已保存的连接失败反馈修正

原生 listener 现在保留失败阶段及 errno。仅应用组目录创建的 EPERM/EACCES 映射为共享数据访问被拒绝；其它阶段仍报告端点/握手/进程等对应失败。WeAL 五语界面不再把所有失败误称为“没有原会话驱动”，并提供系统设置中对应共享数据项的检查路径。路径提示不等于已诊断所有权限问题，也不保证开启后接通。

两个会话源码通过arm64与x86_64严格语法编译；自有listener的4种目录错误、旧初始化器及9种非目录阶段验证通过，PersonalDriver的12种合成失败原因与五语映射通过。记录在 `macOS-validation/native-upgrade-270688-20261209/connection-errors/`，含源码SHA和最初夹具编译失败日志。此修正只保存到源码，未改写正在运行的r3应用，也不计作真实连接修复。


## 用户触发的重连（23:03）

用户已点击并提供截图，界面错误变为恢复入口不可用（bridgeNativeRecoveryUnavailable）。随后只读检查：微信副本PID99511仍在运行，宿主已退出，恢复目录 `/private/tmp/weal-recovery-502` 不存在（ENOENT）。这说明本次失败发生于恢复控制连接之前，尚未重新执行共享目录创建，不能拿本次结果判断此前已显示on的共享数据权限是否有效。

此构建没有记录恢复目录创建失败的errno，不能直接将目录缺失归因为沙盒或TCC。已请用户正常退出当前副本，然后从WeAL以空聊天名单冷启动，仍仅核对加载与账号。实际结果保存于源码外 `macOS-validation/connection-live-270688-20261209/full-app/user-reconnect-result.json`。没有停止微信进程、读取聊天或发送。
