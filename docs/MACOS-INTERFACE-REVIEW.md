# Mac 原会话消息接口调查与 Windows 功能对齐

## 2026-12-08 · 新旧术语请求的实际回复

在 macOS 27.2.1（26B131）arm64 上，对同一经签名和启动时间核验的运行中官方微信 `270604`，用独立临时程序发起一次自动化授权。系统返回 `0`。随后只发送两个公开的术语请求。以下结果区分系统传送状态和回复字段。 [Apple 术语资源说明](https://developer.apple.com/library/archive/documentation/mac/pdf/Interapplication_Communication/Intro_to_Apple_Events.pdf#page=47)

| 查询 | 系统预检和传送 | 微信回复 |
| --- | --- | --- |
| 旧版 `ascr/gdte` | 权限预检 `0`，传送 `0` | 无错误编号字段（读取字段返回 `-1701`），直接对象类型为 `aete`，长度 **0 字节**。 |
| 现代 `ascr/gsdf` | 权限预检 `0`，传送 `0` | 回复的错误编号为 `-192`（`resNotFound`），直接对象不存在（`-1701`）。 |

两个回复都没有返回命令。现代词典的 `-192` 已定位到应用回复，补足 `50d7857` 未分开记录的部分。旧版请求已实际发送，取代 `dd037c5` 的预检结果。检查结束后，临时程序已退出并清理。未读取聊天、调用业务命令、写入界面、发送消息或更改微信程序和登录。

当前已查的公开渠道仍缺同一登录下的真实原会话入站、后台定向提交及回执。产品源码仍为 `8570178`。应用包与 GitHub Release 未更新。

## 2026-12-08 · 后台窗口覆盖及旧版术语预检

针对同一运行中的官方微信 `270604`，在没有屏幕录制权限的临时程序中读取窗口服务器的结构元数据。以经过签名和启动时间核验的主进程为范围，共有 13 个窗口。普通窗口层有 10 个，全部处于屏幕外。其他两层共 3 个。只统计所有者和窗口层及是否在屏幕上，未取窗口标题、像素或聊天。 [Apple 窗口元数据](https://developer.apple.com/documentation/coregraphics/cgwindowlistcopywindowinfo%28_%3A_%3A%29?changes=_9&language=objc)

辅助功能同时在同一目标上查询 `AXWindows` 和 `AXMainWindow`。两个调用均成功，窗口列表为空，主窗口句柄存在。该结果补充了此前从主窗口得到 5 个结构元素的检查，展示当时窗口覆盖范围，不能推导其他桌面状态的控件。窗口服务器提供的是窗口信息，未发现原会话或原消息 ID。

SDK 的 `kGetAETE` 是另一条旧版脚本术语查询。本轮对 `ascr/gdte` 只做不弹窗权限预检。新的临时检查程序返回 `-1744`（需要系统授权），没有请求授权或发送该事件。上一轮获准执行的 `ascr/gsdf` 查询结果仍为 `-192`，不能替代未发送的旧版事件结果。 [Apple 脚本架构](https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/HowMacScriptingWorks.html)

本次没有取得真实入站、定向发送或回执来源。未读取聊天、发消息、改变窗口焦点、运行新微信实例或修改官方微信登录和签名。产品仍为 `8570178`，程序包和 GitHub 未更新。

## 2026-12-08 · 授权后的动态命令词典查询

在 macOS 27.2.1（26B131）arm64 上复查运行中的腾讯签名微信 `270604`。使用从本仓库现有 `weal-scripting.m` 编译的临时 WeAL 命令检查程序，经签名和启动时间绑定同一微信进程。此程序只支持 macOS 自动化预检、授权和公开 `ascr/gsdf` 词典查询。

- 免提示预检报告 `consent_required`。发起一次自动化授权请求，系统返回 `permitted`。授权前的两次调用没有查询词典。
- 授权后调用现有词典查询方法，结果为 `query_failed`、OSStatus `-192`、取得命令数 0。SDK 的 `MacErrors.h` 将 `-192` 标为 `resNotFound`。日志记录的是查询调用的整体结果，无法区分错误来自事件传送或应用回复，也不能将它写成所有微信自动化入口均不可用。
- 临时检查程序已退出并清理。未调用聊天或发送命令，未读取聊天、切换会话、改变官方微信的程序签名或登录。

获得这一次 macOS 权限后仍未取得可供 WeAL 使用的命令。此前验证的公开 SDK 与辅助功能状态保持原有证据范围。官方微信现有登录、原会话后台收发和真实回执仍缺授权入口。产品源码仍为 `8570178`，无新程序包或 GitHub 发布。

## 2026-12-08 · 并行复核动态词典以外的公开入口

产品仍为 `8570178`。重新取回微信开放平台的 HTML 文档，确认 Mac 微信 4.0.0 起支持网站应用快速登录，其授权范围为第三方网站身份。PC OpenSDK 的分享接口从 Mac 微信 4.1.0 起可使用已登录且未锁定的实例，支持分享小程序、链接和图片。调用方选择聊天或朋友圈，文档未定义原好友或群的定向参数、入站订阅或真实消息回执。网站应用消息推送及授权变更回调面向开发者服务器，覆盖应用授权事件。 [快速登录](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login.html) · [分享参数](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/share.html) · [PC OpenSDK 接入指南](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/guideline.html) · [授权变更](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/authorization_change.html)

再次用已授权的 AX 检查核验过的运行中官方 `270604`。微信在后台且未隐藏。仍从主窗口或焦点窗口引用取得一个窗口和五个元素。对应用及窗口树只检查结构属性是否存在。被检查的属性中，应用对象只有 `AXChildren`。窗口树有三个 `AXChildren` 声明和一个 `AXTitleUIElement`，未见 `AXRows`、`AXSelectedRows`、`AXIdentifier` 或 `AXCustomActions`。未读取属性的标识值或标题，未改变窗口或焦点。结果限于当时公开的后台窗口树。

macOS 27 的快捷指令资料增加按应用通知触发的能力，本机系统资源也包含通知标题或副标题过滤的说明。已核对的契约仍缺微信服务器原消息编号、稳定的原会话和发送者 ID、完整入站流，以及后续定向发送。没有新建自动化或获取真实通知。 [Apple 快捷指令更新说明](https://support.apple.com/en-is/149045)

应用端已有授权消息提供方接入契约。直接运行中官方微信的 `WEALOpenPersonalSource` 仍返回空。动态脚本命令列表需完成 macOS 自动化授权才可继续查询，现有 `consent_required` 结果没有确定词典内容。当前没有接通官方微信，没有改产品代码、程序包或发布。

## 2026-12-08 · 运行中的官方微信 270604

从产品提交 `8570178` 核对实际接入。本机为 macOS 27.2.1（26B131）arm64。WeAL 的目标校验确认了当时唯一运行的腾讯签名微信实例，安装包构建为 `270604`。主应用、分享扩展和文件提供扩展均无脚本、服务或消息意图声明。

| 检查 | 观察到的结果 |
| --- | --- |
| 系统读取安装包脚本定义 | 以文件 URL 调用系统 OSA。Finder 对照返回成功和 42,604 字节，微信返回 `-192` 和 0 字节。 |
| 动态 Apple Events 词典 | 走 WeAL 现有的 `wealReadScriptingCommands(NO, nil)`。返回 `consent_required`，本次程序没有请求新权限或发出动态词典事件。运行中的动态词典仍未知。 [Apple 自动化预检](https://developer.apple.com/documentation/coreservices/3025784-aedeterminepermissiontoautomatet?changes=latest_6) |
| 已授权的辅助功能结构 | 当前进程已有辅助功能权限。从微信当前的主窗口或焦点窗口引用取得 1 个窗口，访问 5 个元素。类型为 1 个窗口、1 个组、3 个按钮。已枚举树无列表、消息行或可写输入。未触及扫描上限，检查前后是同一个官方微信进程。结果限于当时的窗口状态。 |
| 公开登录文档 | 腾讯 OneID 的 PC 微信登录文档确认第三方应用身份验证和 OpenID、UnionID 映射。没有给出原好友及群的入站订阅或定向发送。上轮列出的三份微信开放平台文档这次未能重新取回，分享及快速登录范围沿用相应的前次核对。 [腾讯 PC 微信登录](https://cloud.tencent.com/document/product/1441/62649) |

辅助功能检查复用 WeAL 的结构读取，仅取窗口和子元素引用、控件角色、按钮动作名称和可写性，不读取标题、正文、选区或标识值。没有切换焦点、调用动作、写控件、操作登录、签名或发送消息。临时检查程序仅通过 SDK 编译运行，不是两款应用的构建或验收。

**当前未取得能绑定官方微信现有登录、订阅原会话事件并在同一会话下后台定向提交的接口。** 因此现有 WeAL 回执页仍需要实际提供方交付证据。此次没有修改产品代码、程序包或 GitHub Release。

## 2026-12-08 · 复核当前安装版与公开接口

本机为 macOS 27.2.1（26B131）Apple Silicon。磁盘上的官方微信主应用声明版本 4.2.1、构建 270604，两个辅助应用的完整构建标签为 4.2.1.12。只读检查主应用及其嵌套扩展的 `Info.plist` 和安装包资源。包内声明的系统扩展是分享和文件提供，未找到 AppleScript/Scripting Definition、Services、App Intents 或 Siri 消息声明。已注册的 URL scheme 仍为 `xweixin`、`weixin`、`wechat`。这个磁盘检查无法判断运行中的动态辅助功能支持。没有调用微信或读取当前账号和会话。

| 入口 | 本轮复核结果 |
| --- | --- |
| 网站应用快速登录 | 用户可以在当前已登录的客户端确认授权而不用扫码。接口授予的是网站应用的 OpenID 和符合条件时的 UnionID。检查的文档没有个人客户端的收件流、原会话 ID 及按会话提交的契约。 [微信快速登录](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login.md) |
| PC OpenSDK 分享 | 文档列出小程序、链接和图片分享。`scene` 选择聊天或朋友圈，`userName` 是小程序 ID。`actionId` 是一次 SDK 调用的排查编号。没有原好友或群的定向参数和来信订阅。 [接入指南](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/guideline.md) · [分享参数](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/share.md) |
| PC 小程序插件及数据登录 | Beta 文档明确仅支持 64 位 Windows，授权范围为第三方应用运行小程序。导航中的 `wedata_login` 属于小程序数据分析权限。两者均未给出 Mac 个人原会话消息接口。 [PC 小程序插件](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/running_a_mini_program.md) · [数据分析登录](https://developers.weixin.qq.com/doc/oplatform/openApi/miniprogram-management/we-analysis/api_wedata_login.md) |
| 系统分享扩展 | Apple 提供分享服务及收件人句柄，实际支持的操作由具体服务定义。270604 的微信分享扩展声明了激活规则，未发现可用的原会话身份订阅或后台提交契约。 [Apple 分享服务](https://developer.apple.com/documentation/appkit/nssharingservice.md) |
| 公开辅助功能方案 | 一个方案的侧栏接口交付显示名称、最近预览和时间，文档明确同名聊天可能被打开为第一个匹配项。另一个方案需打开目标聊天，依赖当前消息列表与键盘操作。两个方案的公开契约均缺原消息编号和与当前账号绑定的后台提交。 [侧栏和同名聊天](https://github.com/dustin573/wechat-mcp#2-read-the-sidebar-without-opening-anything) · [当前聊天与键盘操作](https://github.com/SuNeastLee/wechat-mac-automation/blob/master/docs/detailed-guide.md#macos-and-accessibility-requirements) |

**原目标仍受实际消息入口阻塞。** 要继续集成，需要一项可授权的入口同时证明当前登录的账号及会话，交付原好友和群的真实入站事件及原消息编号，并在同一个登录下按原会话后台提交文字和引用。本轮资料不足以建立这些条件。此前回环对照仍只覆盖应用端。产品代码沿用 `b961984`，未进行编译、真实账户或微信签名操作、打包和发布。

## 先前调查

调查日期：2026-12-05。审阅本地起点：`fa0e1415869205bbd54b457dbb393d74c0e18a52`。本轮只检查源码、公开资料和官方微信应用包元数据；没有安装候选项目、读取真实聊天或执行真实发送。

**结论：本轮没有找到符合既定条件、可接入当前官方 Mac 微信原会话的消息接口，底层缺口未解决。** 这是已检查路径的结论，不是对所有可能实现的不可行证明。现有 OneBot 连接层需要独立的消息服务；增加 HTTP、队列或打包不能产生微信原生消息来源。

## 具体缺口

接收端至少需要同一次登录会话的账号 ID、原会话 ID、实际发送者 ID、精确原消息 ID 和方向明确的入站事件。发送端必须以该账号和原会话 ID 定向提交，且不占用其他应用的输入焦点或剪贴板。昵称、屏幕文本、时间戳或自造哈希不能替代这些身份。真实 @ 需要选中账号的元数据；引用需要原消息引用标识；媒体需要附件本体及各自的发送能力。

这轮调查最初按系统公开能力和现成接口排查。用户随后允许自主编写并离线研究原生适配，开发继续核对实际布局、调用约定及部署条件。真实账号的操作范围仍按用户单独约定，所借鉴组件的源码和分发许可按实际来源保留。

## 系统公开入口检查

本机应用包为微信 `4.2.0.54 / 270390`，bundle ID 为 `com.tencent.xinWeChat`。最初读取应用包内的 plist 和资源文件名，后续也检查了程序文件导入和相关静态字符串。

| 入口 | 观察到的事实 | 对目标的意义与限制 |
| --- | --- | --- |
| AppleScript / Services | 仅用系统 OSA 从包文件取词典，Finder 对照返回 9 个套件和 25 个命令，微信 270390 返回零字节。未发现脚本文件或 `NSServices` 声明。针对运行中已核验签名的微信，动态词典查询的免提示权限预检返回 `-1744`，没有发送 Apple event。 | 此环境未取得可编程的微信命令词典。动态词典仍属未知。对照仅读取脚本文档，不涉及用户内容。[Apple 脚本术语说明](https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/AboutScriptingTerminology.html) |
| App Intents | 未发现 `Metadata.appintents` | 未发现可用的快捷指令元数据；不能推导为原会话消息 API。 |
| SiriKit 消息 | 复核主应用及包内两个应用扩展的 Info.plist，未见 Siri 消息 intent 声明。两个扩展分别用于系统分享和文件提供。 | 当前 arm64 主程序的构建平台是原生 macOS。Apple 的消息搜索 intent 列出 Mac Catalyst，未列原生 macOS，并要求消息应用实现搜索处理器。此项检查未发现可用的原会话接口。[Apple Messaging](https://developer.apple.com/documentation/sirikit/messaging) · [Apple 消息搜索](https://developer.apple.com/documentation/intents/insearchformessagesintent) |
| URL scheme | 注册 `xweixin`、`weixin`、`wechat` | 注册协议名不提供入站订阅、身份或消息标识，也不证明支持定向发送。未试调 URL。 |
| 分享 / 文件提供扩展 | `com.apple.share-services`、`com.apple.fileprovider-nonui` | 扩展声明本身不提供聊天事件流。Apple 的分享扩展面向用户在系统分享界面中选择、编辑和提交内容。[Apple 分享文档](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/Share.html) |
| 通知中心 | Apple 文档将 `UNUserNotificationCenter` 限定为调用应用自身的通知管理 | 不能用 WeAL 的通知中心对象订阅微信全部原会话消息。[Apple 通知文档](https://developer.apple.com/documentation/usernotifications/unusernotificationcenter) |
| 跨进程通知 | 270390 核心库的 arm64 切片导入 `NSDistributedNotificationCenter`。检查到与分享、文件提供等有关的名称，尚无匹配原消息事件或登录身份的约定 | Apple 说明分布式通知可能丢失，沙盒应用发给其他进程的通知不能附带 userInfo。仅凭导入不能建立可信消息源。[Apple 通知中心](https://developer.apple.com/documentation/Foundation/DistributedNotificationCenter?language=objc) · [Apple 沙盒](https://developer.apple.com/documentation/security/protecting-user-data-with-app-sandbox) |
| 辅助功能 | 既有记录分别出现过有限窗口控件和无窗口；最新补充查询尚未在获授权的图形进程内验证 | 不能把未授权或无窗口当成所有状态均不支持；也没有证据支持原消息 ID、群成员身份和后台原会话收发。本轮未新跑获授权的 AX 检查。 |

在 270390 的 arm64 程序文件内可见 `session_item_%1` 模板。下表中 dustin573 项目的作者使用此类侧栏标识取得显示名称。仅凭该模板无法推出会话原始 ID。未从真实账号读取任何控件的内容。

也核对了从 Finder 文件判断登录账号的可能性。Apple 的文件标识转换方法返回本扩展管理的文件和域标识，其他扩展管理的项目会报错。WeAL 无法用该方法证明微信当前登录的账号，检查中没有枚举用户文件。[Apple 文件提供接口](https://developer.apple.com/documentation/fileprovider/nsfileprovidermanager/getidentifierforuservisiblefile%28at%3Acompletionhandler%3A%29)

在腾讯签名的 270390 文件扩展里，arm64 和 x86_64 的 Objective-C 方法表都包含按页列出文件的实现。两种架构均未找到获取当前同步锚点、从锚点列出后续变化这两个 Apple 方法的非零实现。Apple 为目录分页和增量变化分别定义了方法。这次只检查扩展可执行文件的方法表，未连接服务或枚举用户文件。现有证据无法将这条路径用作原聊天消息订阅。[Apple 文件枚举接口](https://developer.apple.com/documentation/fileprovider/nsfileproviderenumerator)

同一个扩展的 Info.plist 没有声明 `NSExtensionFileProviderActions`，两个切片的方法表也均未找到 Apple 的文件自定义操作处理方法。这个 Finder 入口没有给出向原好友或原群聊提交回复的操作。[Apple 文件自定义操作](https://developer.apple.com/documentation/fileprovider/nsfileprovidercustomaction)

腾讯网站应用的快速登录支持微信 4.0.0 for Mac 及以上版本。用户可在本机微信确认，无需再扫二维码，也可以选择其他账号授权。网站取得的是该次授权用户的 OpenID，满足条件时还可取得同一开放平台账号下的 UnionID。两份文档均未给出把它们映射到当前桌面好友或群使用的微信原始账号标识、持续核验登录、订阅原会话或对指定好友与群投递消息的方法。本次只查阅文档，未发起登录或申请令牌。[腾讯网站应用快速登录](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login.html) · [腾讯授权身份说明](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Authorized_Interface_Calling_UnionID.html)

腾讯的 PC OpenSDK 有可以复核的 Mac 端能力。获批的网站应用可向已登录且未锁定的桌面微信分享小程序、网页或图片，新的分享文档列出的最低版本为微信 4.1.0 for Mac。三个方法均用 `scene` 选择会话或朋友圈。`shareMiniProgram` 里的 `userName` 指被分享的小程序 ID。三张参数表均未列出接收好友或群的 ID，也未列出个人消息订阅。接入指南返回的 `actionId` 用于定位这一笔 SDK 调用，文档没有将其定义为收件箱中可用于引用的原消息编号。在多个微信实例同时登录的情况下，腾讯说明 SDK 可能随机连接其中一个实例。这个接口可以解释为什么分享能使用当前登录，却不足以实现温迪的账号核验、原会话收件和定向回复。[腾讯 PC OpenSDK 接入指南](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/guideline.html) · [腾讯 PC 微信分享参数](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/share.html)

腾讯另有一个确实声明了指定联系人功能的移动端接口。iOS OpenSDK 2.1.0 的 `SendMessageToWXReq` 同时提供文本、`WXSceneSpecifiedSession` 和 `toUserOpenId`。头文件将 `sendReq` 描述为切换至微信界面并等待回调。`GetMessageFromWXReq` 是微信向第三方应用索取内容，`ShowMessageFromWXReq` 是请第三方处理给定内容。检查的接口没有给出从已登录 Mac 微信取得原好友、群及原消息事件的方法。[腾讯 iOS 开发工具包](https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Downloads/iOS_Resource.html) · [腾讯 2.1.0 原始下载](https://dldir1.qq.com/WechatWebDev/opensdk/XCFramework/OpenSDK2.1.0.zip)

2026-12-06 从上述压缩包读取 XCFramework 的平台清单，并实际用 Apple 链接器构建引用 `WXApi` 的最小原生 Mac 程序。iOS 真机 arm64、iOS 模拟器 arm64 和 x86_64 三次均被链接器以目标平台不匹配拒绝。相同调用程序链接自建的对应 macOS 库，两种架构都成功。复现命令为 `python3 release-tools/test_mac_mobile_opensdk.py --sdk-zip <腾讯原包> --report <报告.json>`。脚本校验原包 SHA-256 并记录各库与公开头文件的哈希，全程只编译和链接。[验证脚本](../release-tools/test_mac_mobile_opensdk.py) · [2.1.0 CocoaPods 规格](https://cdn.cocoapods.org/Specs/9/7/f/WechatOpenSDK-XCFramework/2.1.0/WechatOpenSDK-XCFramework.podspec.json)

另外把腾讯接入指南引用的网页脚本及其公开框架页下载到临时目录，用断网的独立 Chromium 初始化 `wxopensdk`。就绪后网页可见的七个函数分别为 `getVersion`、`launchMiniProgram`、`launchWebview`、`shareMiniProgram`、`shareLink`、`shareImage`、`shareFile`。其中 `shareFile` 能力名确实存在；该版公开脚本读取文件地址、文件名、大小、摘要与分享场景，未见指定原好友、群或发件账号的参数。七项中也未见读取登录身份或订阅个人来信的入口。本次仅枚举网页实际得到的函数，不执行分享或向微信发起调用。这份清单只适用于本次获取的网页 SDK。[腾讯接入指南](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_PC_APIs/guideline.html) · [腾讯网页脚本](https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxopensdk.js) · [腾讯公开框架页](https://open.weixin.qq.com/pcopensdk/frame)

另查了 macOS 分享服务的 `NSSharingService.recipients`。Apple 允许调用方提供收件人句柄，其格式由各分享服务决定。微信 270390 的分享扩展声明了分享数据类型，扩展本地化资源中有「发送给朋友」与「取消」。该扩展的 `NSExtensionAttributes` 仅含激活规则。Apple 文档中示范的 `conversationIdentifier` 来自用户选择的 iOS 分享建议，需要扩展声明 `INSendMessageIntent`。这些材料没有给出 Mac 微信分享服务认可的好友或群 ID 格式，也未说明能在后台以指定账号提交或收取入站消息。此次只读取安装包的 plist 与界面文案。[Apple 分享收件人属性](https://developer.apple.com/documentation/appkit/nssharingservice/recipients) · [Apple 分享建议](https://developer.apple.com/documentation/foundation/supporting-suggestions-in-your-app-s-share-extension)

部署方面，静态签名核验显示，微信主应用与它的分享扩展由同一开发团队签名，两者各声明一个应用组，且为同一组。组名使用该签名团队的前缀。Apple 说明 macOS 用代码签名中的团队标识核对这类成员资格。因此，微信随包扩展可以利用的应用组不能直接作为独立签名的 WeAL 的通信入口。用户授予文件访问权限与获取个人会话事件、提交指定账号的消息是不同的能力。本次只检查程序签名，未打开组容器或调用扩展。[Apple 应用组配置](https://developer.apple.com/documentation/xcode/configuring-app-groups) · [Apple 的 macOS 容器说明](https://developer.apple.com/documentation/xcode/accessing-app-group-containers)

微信 270390 安装包中的 `Contents/Resources/wechat.dylib` 在 arm64、x86_64 均导入了 `UNTextInputNotificationAction`、`UNTextInputNotificationResponse` 和 `UNUserNotificationCenter`。Apple 将文字响应交给声明该操作的应用处理，前提是用户在通知中选择操作并输入文字。该 API 没有向 WeAL 提供其他应用的回调或代为生成响应的入口。此次检查只读取安装包，与通知栏没有交互。[Apple 通知文字响应](https://developer.apple.com/documentation/usernotifications/untextinputnotificationresponse)

## 候选项目复核

以下均为作者资料中的声明，不是本项目的运行结果。公开网页会变化，不能据此建立版本兼容承诺。

| 候选 | 资料明确说明的行为 | 当前不能采用的具体原因 |
| --- | --- | --- |
| [Wirkflow/wechat-desktop-mcp](https://github.com/Wirkflow/wechat-desktop-mcp/blob/main/docs/architecture.md) | 读取和导航可用进程定向事件；发送是例外，临时激活微信、执行 Return 并恢复前台应用 | 发送仍会切换焦点，不能据此满足用户在其他应用持续输入的条件。正文来自搜索索引中的作者架构文档，本轮页面直接访问失败，未核对当前源码或固定提交。 |
| [dustin573/wechat-mcp 固定版本说明](https://github.com/dustin573/wechat-mcp/blob/c6c600ae068c113224f984656db40f8cec4d0164/README.md) | 同名聊天可能重复；发件方向由画面判别，群发件人名字可用 OCR；共享界面操作必须串行 | 显示名、OCR 名字与消息画面不能提供本任务要求的稳定身份和精确原消息 ID，亦未提供完整的原生引用/附件通道。未安装或运行。 |
| [Gusion1017/WeChat-ChatBot-Mac](https://github.com/Gusion1017/WeChat-ChatBot-Mac#兼容性) | 需安装 Hook、修改并重签微信；声明支持 Apple Silicon、macOS 26+ 和列出的具体构建 | 该方案涉及用户正在使用的微信签名，所列构建也未包含本机 `270390` 或 Intel，部分媒体未复测。未安装、修改或注入微信。 |

此前审查的 WeChatBridge、wechat-automation 和 WeLink 的限制见用户的本机总验收记录；本轮未重新运行这些项目。ClawBot 不符合用户的原会话和免额外扫码要求，不作为替代方案。

## Windows 的实际对齐基线

依据是此本地源码中的 [能力状态](STATUS.md)、[精确构建档案](../weal-core/crates/wechat-win/src/native_profiles.rs)、[原生消息实现](../weal-core/crates/wechat-win/src/native_messages.rs) 和 [温迪接收适配](../dashboard/app/wechat-native/werc-transport.cjs)。这是源码与既有记录的核对，未在本轮重测 Windows。

| 能力 | Windows 公开源码/既有记录 | Mac 当前状态 |
| --- | --- | --- |
| 后台文字接收与定向发送 | 依赖具体版本、架构和 DLL 指纹匹配；4.2.1.11 的 layout 15 开放 `Messaging` | 无原会话驱动；模拟中聊天 A 保持打开，实际温迪和 WeAL 把私聊 B 的回复投递至模拟 B。官方微信收发接口仍缺。 |
| 接收真正 @ 当前账号 | 既有记录已实测；温迪解析账号元数据，手打名字不算真正 @ | 普通文本及带文字引用的群来信都可按本次发言的结构化 @ 触发；旧引文和手打名字不会产生账号提及。尚无微信原群聊元数据来源。 |
| 发送真正 @ 他人 | 与接收 @ 是不同能力；layout 15 未开放 `Mentions`，部分较旧档案开放 | 当前连接层未提供发送 @，不能将接收 @ 的模拟通过写成发 @ 可用。 |
| 原生引用、跳回原消息 | layout 15 开放 `Quotes`；既有记录为私人同源适配手机实测，公开新账号仍待端到端验证 | 原生解码器可解析合成文字引用。温迪对模拟群提交的引用在该群的模拟对端定位到原文。真机引用及跳转未验证。 |
| 接收图片并交给模型 | 既有记录有当前 Windows 构建中图下载路径；还依赖模型能力 | 温迪经 WeAL 按来信编号取回模拟 PNG 和 PDF。通过实际自动回复入口，已核对授权私聊的 PNG 原始字节进入配置的视觉模型请求，模型返回的模拟描述进入同一私聊的文字回复。未授权账号不取件。官方微信附件来源和模型识图质量尚未验证。 |
| 接收语音、表情、视频及文件 | 温迪按消息类型、附件扩展名和发言人权限选择转写、取帧或文档处理。 | 兼容的本机消息源可按原会话和原消息提供 WAV、表情或 MP4。受控来信已与 Windows 的附件分类和群授权逐项核对。Mac 视频工具输出带时间戳的 PNG 和布尔类型的音轨状态。 |
| 发图片、文件、视频、动画、语音 | `native_messages.rs` 对 layout 15 明确将这些发送能力设为 `Blocked`；其他档案按运行时能力核验 | 尚不支持。用户要求的图片文件仍保留为目标，但不能笼统声称 Windows 当前所有媒体发送均已验收。 |
| 多会话隔离与恢复 | 上层已有权限、上下文隔离和重连；原生送达未知未证明根治 | 模拟验证同账号重连后对重复事件去重、群与私聊独立投递，以及发送途中换号被拒。断线期间尚未进入 WeAL 的事件依赖上游重放。 |
| 送达证据 | 普通原生发送仍可能未知 | 仅有 `status: ok` 时记本机受理。模拟服务出具与账号、会话、原文和任务匹配的原生回执后，温迪可依次提交多个气泡，服务器确认可单独回查。官方微信尚无上述证据来源。 |

## 与 Windows 公开版本逐例对照

`node release-tools/test_mac_windows_parity.cjs` 直接从本地 Git 对象 `ef33c5c46649251f6213ddfeb759caccf4db8b75`（Windows 公开标签 `v0.1.1-preview.20261203`）取出原版温迪的 JavaScript，并加载当前 Mac 版。Windows 一侧接收独立构造的原生收件箱行，Mac 一侧从原始 OneBot 事件进入完整的归一化路径。两侧分别运行温迪收件与媒体授权逻辑，并在可控发送端核对实际请求、引用原件及令牌只能使用一次。

最初的 34 个场景覆盖好友和群聊、真正 @ 与手打 @、跨账号与过期事件、原生文字引用、图片、文档、语音、表情、视频、GIF/MP4 作为文件、群里同一成员请求和其他成员误用、文字及引用提交、未知送达。此对照使用发布过的 Windows 应用代码，未启动 Windows 微信或使用任何已登录账号。

另有 18 个场景固定运行上述 Windows 公开版代码，比较好友和群聊中引用图片、语音、视频、表情，以及引用链接、文件、另一条引用时的外层发言、原作者和可见摘要。修复前第一项「好友引用图片说看一下」在 Mac 返回空，Windows 返回带图片引用类型的发言。当前合计 52 项。引用媒体时，温迪可获知引用的是哪种内容，此操作不会下载附件。还将这 18 组对应的合成 270390 对象交给编译后的 Mac 解码器，经 WeAL SQLite 收件箱进入温迪，逐项对照发布版 Windows 温迪处理原始卡片的结果。

单独分享的链接卡片另有六项逐例对照。修复前，授权群有人分享链接、随后提及温迪时，Windows 版的短期上下文有卡片标题和简介，Mac 版相应位置为空。修复后，两侧在普通简介、空简介、超长简介、私聊、其他群及关闭群上下文授权时一致。本机协议中的原始 URL、缩略图及多余字段不会随卡片进入收件箱。四组样本又从编译后的原生解码器经 WeAL 的 SQLite 进入温迪，与同一 Windows 发布版对照。累计 58 项逻辑对照。

另有三项大群提及对照。Windows 公开版能识别名单第 500 位的当前账号，旧 Mac 版在前 256 个成员之后丢失该提及。新 WeAL 在解析完整且不超过 32768 个字符的外层提及信息后优先保留当前账号。名单第 256 位、第 500 位及只提及其他人的场景逐例匹配，累计 70 项。文字、引用与单独的结构化提及合并另有包内回归。该结果以本机消息源已经提供真实提及信息为前提。

另外三项对照使用标准 OneBot 群消息，成员分别粘贴其他成员编号、自身编号和普通英文标签开头的多行正文。Windows 公开版保留三段原话和实际发言成员，修复后的 Mac 版逐项一致，累计 73 项。另用延迟身份应答的模拟服务核对了收件历史与实时回复各自的时间窗口。

### 理论可行性的条件

| 要证明的行为 | 现有证据 | 已登录的官方微信仍需提供的事实 |
| --- | --- | --- |
| 在原账号收发且无需再扫码 | WeAL 能复核模拟消息源报告的登录账号，切号时停止 | 能独立识别桌面原会话使用的账号，并将已授权的会话绑定到它 |
| A 聊天可保持打开，B 和群照常触发温迪 | 合成的 B 和群事件已走过解码、授权及回复流程 | 客户端能向适配器交付未打开会话的原消息、原会话、发件人、提及与引用标识 |
| 回到正确的原会话，其他应用仍可输入粘贴 | 模拟对端核对了被引用原文与回复目标。账号在最后一次检查后切换时，单靠界面复核可复现错发 | 按原账号和会话同时提交文字与引用，或取得切号即失效的提交句柄，并能在后台使用 |
| 用户在应用内完成配置 | 两架构程序包包含温迪、WeAL 和离线解码器 | 能将上述实际收发适配随应用交付，并说明适用的系统、微信构建和架构 |

上述条件允许用离线证据建立。现有证据能说明在消息源满足约定时，所列温迪行为可复现。对于官方 Mac 微信，仍缺具体接口将这些条件同时落实到同一个桌面登录会话。增加模拟用例不能单独解决这个问题。

系统级模拟另外验证过后台控件通知和焦点保留。模拟微信显式提供可信身份、消息事件及定向发送。官方 Mac 微信是否向独立应用提供这三项，仍未建立。没有这些入口，即使两侧在全部对照样本中的输出相同，也无法据此判定整个官方客户端方案完全可行。

另一个无窗口 AppKit 模拟器只操作自身进程。它同时公开 A、B 和群的编辑框及提交按钮。通过系统辅助功能向 B 或群写入固定文字并按下对应按钮时，只有目标收件箱收到，A 的焦点和草稿保持原样。先切账号时，发送方复核身份能拒绝操作。若在最后一次身份核验与按按钮之间切号，同一控件仍然可按，模拟收件箱记录的发件人变成第二个账号。要保持发件账号正确，消息接口需要在提交时绑定该账号，或提供切号后自动失效的会话句柄。普通的两次界面读取不能提供这项保证。上述控件与切号行为均来自受控程序。

### Qt 5.15.14 的原会话对照

官方微信 4.2.0.54（270390）的 arm64 与 x86_64 主程序镜像均含 `Qt 5.15.14`、`QAccessibleInterface` 和 `QTableView` 标记。自建样本使用该版本的公开 Qt 运行库。它展示该框架允许的两种行为，微信自身如何组织消息、是否实现定制的辅助功能元素，仍待独立证据。

| 场景 | 在自建 Qt 程序中观察到的结果 |
| --- | --- |
| 窗口不激活，界面保持在 A。未打开的私聊 B 和群各收到一条消息 | 两条记录都进入各自的数据模型。六种辅助功能通知均注册成功，在观测期内没有收到通知，控件树也没有这两条正文。随后同时更新侧栏未读数和窗口标题，能看到未读文字并收到通知。切到 B 或群后才能从控件树读到对应正文。 |
| A 中两条同文消息各有不同的 18 位编号 | 可见行具有相同文本；在采样的辅助功能文本属性中均未出现这两个编号。对照中显式设置的可访问名称和描述都能读到。Qt 的标准单元格按相应的模型角色读取名称和描述。[Qt 单元格源码](https://code.qt.io/cgit/qt/qtbase.git/tree/src/widgets/accessible/itemviews.cpp?h=v5.15.14-lts-lgpl#n1117) |
| 在 A 写入回复并按发送，按键调用返回后切到 B 或换号 | 同会话对照中 A 成功收到回复。切到 B 时，实际记录了 B 原有的草稿被发往 B；换号时，实际记录了由第二个账号发往 A。标准按钮的辅助功能操作会调用 `animateClick()`，窗口里的提交回调可在操作返回后才执行。[Qt Cocoa 操作分派](https://code.qt.io/cgit/qt/qtbase.git/tree/src/plugins/platforms/cocoa/qcocoaaccessibilityelement.mm?h=v5.15.14-lts-lgpl#n578) · [Qt 按钮源码](https://code.qt.io/cgit/qt/qtbase.git/tree/src/widgets/accessible/simplewidgets.cpp?h=v5.15.14-lts-lgpl#n262) |
| 消息源显式交付 B 和群的数据模型事件，并在提交时按原账号和原会话寻址 | Qt 模型的两条合成来信经本机 WebSocket 进入 WeAL，再经 SQLite 收件箱进入温迪。两次重复来信被去重，群内结构化 @ 被识别。WeAL 的 HTTP 请求携带它实际提交的账号、会话及引用编号。温迪提交固定的私聊回复与群引用时，模拟收件箱记录了正确目标，引用对应原消息 `740010000000000012`，A 的草稿保留。另将私聊请求复制到模型侧的队列中，随即更换模拟账号，提交回调按原账号检查后拒绝了这次操作。WeAL 接受排队和模拟对端实际投递分别计数。 |

在 macOS 26.6.2（25G83）的 Apple 芯片上，arm64 原生和 x86_64 经 Rosetta 2 均通过。两次最终运行都由独立子进程读到已打开会话的正文，且都复现按键返回后切到 B、发出 B 草稿。两次连接温迪的 Node 进程均为 arm64。早期的独立探针返回 `-25211`，没有取得窗口；后来从仓库入口运行时探针可访问自己的模拟父窗口。测试没有请求或修改辅助功能权限。没有依据将两次的权限差异归因于某个设置，也没有据此推断微信控件的行为。

开发者可在 macOS 用 Xcode 命令行工具、可运行本仓库测试的 Node 和匹配架构的 Python 复现。将 PyQt5 5.15.11、PyQt5-Qt5 5.15.14、PyQt5-sip 12.20.1 安装到独立目录，再从仓库运行 `python3 release-tools/test_mac_qt_model.py --qt-path <目录> --report <报告.json>`。另传 `--raw <原始记录.json>` 可保留各阶段控件和模拟投递记录。辅助功能目标限定为自建窗口；子进程通过匿名管道和随机窗口标题核验其父进程。上述库仅用于开发复现。[测试入口](../release-tools/test_mac_qt_model.py)

### 独立聊天窗口能覆盖的范围

腾讯在 Mac App Store 的 4.1.0 版本记录中提到独立聊天窗口。为检验这条路径是否能绕开主界面当前会话的限制，在 macOS 26.6.2（25G83）上运行了有主窗口、独立私聊和独立群聊的 Qt 5.15.14 示例。自建窗口透明、不接收鼠标、禁止激活，辅助功能子进程仅能操作带有本轮随机标识的父进程窗口。两轮分别使用 Apple 芯片原生和 Rosetta 2 下的 x86_64。官方微信控件的实际结构仍未知。[腾讯 Mac 微信版本记录](https://apps.apple.com/cn/app/id836500024?mt=12)

| 场景 | 两种架构的观察 |
| --- | --- |
| 两个独立聊天先以不同名称登记，再改为同名，每个收到两条相同正文 | 子进程沿已保存的窗口引用，各读到两条正文。窗口引用区分了呈现位置。常规 Qt 自定义数据中的原消息编号、会话、成员及提及没有出现在所查的控件字符串中。主动把编号投影到无障碍描述后，四个不同编号才分别可见。 |
| 主窗口仍打开，另一个会话从未创建窗口 | 该会话模型中已有一条来信。遍历三个窗口均未读到该正文。六种通知注册均成功，改名产生的通知可以区分两个窗口。本次收件阶段的 0.6 秒观测期两次都没有收到通知。 |
| 已登记私聊窗提交时，主界面改为另一聊天 | 回复进入原模拟私聊，两次都保留主窗口正在编辑的草稿。目标私聊自己的草稿被覆盖并清空。整个过程没有激活示例程序。 |
| 群发送按钮按下后、投递回调前，同一进程切换登录 | 该群收到了固定正文，两次均由第二个模拟账号发出。两次系统都返回控件写入和按钮操作成功。 |
| 关闭最初的私聊窗口，再用相同标题打开另一个会话 | 原控件引用的写入返回 `-25202`，没有触发第三次投递，新会话草稿也完整保留。 |

开发者可给上节的 Qt 测试命令增加 `--detached`，并用 `--raw` 保存两个账号的模拟投递记录。这个结果给出了在保持主窗口输入的情况下操作**已登记、仍打开**的目标窗口的条件。它仍缺覆盖未打开会话的事件、稳定的原消息和群成员标识、独立的登录身份，以及在投递瞬间约束账号的机制。无法据此为官方微信启用自动回复。[测试入口](../release-tools/test_mac_qt_model.py)

## 同一账号重新登录与 Spotlight 的离线核验

自建签名进程在登录 A 时生成一个新的登录标识。实际 WeAL 向它提交一条私聊文字和一条群引用，两次均进入模拟对端。随后，WeAL 完成身份查询后，该进程先切到账号 B 再登录 A。WebSocket 仍报告原登录。进程、账号、会话和被引用消息均能匹配旧请求，投递处核对登录标识后拒绝了两次旧提交。WeAL 重新确认后，新来信的回复可以送达。该检查验证消息源确实掌握登录变化时的行为。官方微信内的登录生命周期、未打开原会话的入站事件与后台提交仍未接通。[原生自建进程测试](../release-tools/test_mac_desktop_instance.py)

另一条候选接收路径是 macOS 的 Core Spotlight。两个不同 bundle ID 的自建 Mac 应用分别索引一条带随机标记的合成记录，再精确查询自己的标记和对方的标记。两次自身查询各得到一条结果，两次跨应用查询均返回零条，索引写入和删除均成功。微信 270390 的主应用包未发现 Spotlight 导入器，两个扩展分别用于分享和文件提供。本次没有查询微信内容。Apple 将该查询接口定义为检索应用自己的索引。这些结果没有提供订阅微信原会话的途径。[Apple 应用内索引查询](https://developer.apple.com/documentation/corespotlight/cssearchquery)

## 腾讯聊天工具与 Mac 侧栏寻址

2026-12-06 核对了腾讯小程序的普通聊天工具模式和聊天工具开放能力模式。腾讯确实支持传入单聊或群聊标识，再绑定相应聊天室。两份指南的平台清单分别列出 iOS 和 Android 微信 8.0.56 起、8.0.65 起，均未列原生 Mac 微信。开放能力指南把普通文本发送定义为用户提交表单。成员标识限定在当前聊天室，动态卡片接口更新指定活动。所查指南未提供让独立 Mac 应用接收未打开原会话普通来信的订阅接口。[腾讯聊天工具指南](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/chatTool.html) · [腾讯开放能力指南](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/chatToolOpenMode.html) · [指定聊天室参数](https://developers.weixin.qq.com/miniprogram/dev/api/chattool/wx.openChatTool.html)

另将固定版本 Mac 自动化工具的侧栏匹配与历史合并代码单独取出，输入完全合成的窗口行。两个名字不同的群能按名称正确选中。改为同名后，仅交换行的位置，同一个目标名就依次匹配了两个不同的群。当群名、时间和预览都相同时，侧栏列表只返回一行。模拟四条连续发出的消息，每次可见三条，相邻两页实际重叠两条。四条不同文字可完整恢复，四条相同文字只恢复三条。该工具的发送代码还会激活微信并通过键盘事件提交当前输入框。实验只运行候选工具中的匹配和合并逻辑，未执行桌面自动化。[Mac 候选工具的匹配代码](https://github.com/dustin573/wechat-mcp/blob/c6c600ae068c113224f984656db40f8cec4d0164/src/wechat_mcp/wechat_accessibility.py) · [候选工具的收件逻辑](https://github.com/dustin573/wechat-mcp/blob/c6c600ae068c113224f984656db40f8cec4d0164/src/wechat_mcp/fetch_messages_by_chat_utils.py) · [本地复现脚本](../release-tools/test_mac_sidebar_identity.py)

在现有两款应用的代码上做了对应的正向检查。给两个同名模拟群各发四次同文、同时刻的事件，并提供独立的原群号与原消息编号，WeAL 的 SQLite 收件箱与温迪解析保留了全部八条记录及其各自会话。重放八条均被去重。官方 Mac 客户端能否向 WeAL 提供这些身份和入站事件仍是独立的缺口。

## 无窗口时的辅助功能播报

在微信 4.2.0.54（270390）的核心程序文件中，arm64 和 x86_64 各找到一处对 AppKit 带信息字典通知函数的直接调用。两种架构在这个调用处使用的通知都是 `AXAnnouncementRequested`。传入的字典有两项，分别是播报文本 `AXAnnouncementKey` 和数值为 90 的优先级 `AXPriorityKey`。通知还携带发出它的辅助功能控件，通过 `elementWithId:` 取得。Qt 的 Cocoa 实现用这个方法取回无障碍控件。仅凭该控件编号无法建立它与微信原消息编号的对应关系。这里核对的是程序文件中的调用参数，微信何时执行这段代码、实际播报哪段文字、源控件公开哪些属性均未知。[Apple 播报通知](https://developer.apple.com/documentation/applicationservices/kaxannouncementrequestednotification) · [Apple 跨进程通知观察接口](https://developer.apple.com/documentation/applicationservices/1460610-axobservercreatewithinfocallback) · [Qt 的控件查询](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/plugins/platforms/cocoa/qcocoaaccessibility.mm)

在 macOS 26.6.2 上，用两个独立的自建进程检验了接收端实际能取得什么。发送方从未打开聊天窗口。私聊和群聊各产生一条文字相同、原编号不同的合成来信，单纯写入模型没有发出播报。若由应用本身发布，两次收到的源控件和标准字段完全相同。若保持同样的两项标准字段，改由消息行发布，并由测试程序明确在该行和上级控件公开原编号、成员、群号及账号，接收端就能分别读出这些标识。这个对照说明查清**官方微信播报的源控件**有意义。两种情况下都没有仅凭播报推断消息方向或真正的群提及。

另一次对照由自建发布方显式提供账号、会话、发件人、原编号、时间、方向及群提及。两次系统回调经本机 WebSocket 进入实际 WeAL 收件箱，被各自重放一次，温迪只处理两条原消息。模拟服务收到了私聊文字提交和对原群消息的引用提交。最终收件人送达未在这个实验中核验。原生播报程序分别以 arm64 和 Rosetta 2 的 x86_64 模式运行，两次均连接 arm64 Node。观察范围只包括测试程序自己启动的子进程。开发者可以运行 `python3 release-tools/test_mac_announcement.py --arch arm64` 复现。[复现脚本](../release-tools/test_mac_announcement.py)

微信 270390 的两种架构还在 `QMacAccessibilityElement` 类上声明了 AppKit 的 `accessibilityIdentifier` 和 `accessibilityParent` 方法。用同一个工具检查固定哈希的 Qt 5.15.14 Cocoa 插件，arm64 与 x86_64 都能找到父控件方法，两者在这个类上均未声明标识符方法。上游 5.15.14 的实现也有相同区别。因此，上次普通 Qt 控件没有给出原编号的结果，无法直接套用到微信。尚待证实的是聊天未打开时有没有播报、播报来自哪个控件、该控件实际返回什么。Apple 将这个属性用于标识辅助功能元素，单凭方法声明无法判定返回值包含微信账号、群或原消息编号。开发脚本加上 `--wechat-bundle /Applications/WeChat.app` 可从程序文件复核方法声明。[Qt 5.15.14 的控件实现](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/plugins/platforms/cocoa/qcocoaaccessibilityelement.mm) · [Apple 控件标识属性](https://developer.apple.com/documentation/appkit/nsaccessibilityprotocol/accessibilityidentifier%28%29)

## 微信 270390 的控件标识从哪里来

本次只读取安装包中的程序文件。在 arm64 与 x86_64 上，分别把 Qt 公开头文件编译出的调用与微信的三个 AppKit 属性进行对照。标题和描述都调用 `QAccessibleInterface::text`。控件标识 `accessibilityIdentifier` 则先核对接口有效性，再调用 `QAccessibleInterface::object()`，将返回的对象用于取字符串。对于有名称的对象，从对象到返回字符串的三次字段读取与同架构标准 Qt 5.15.14 的公开函数 `QObject::objectName()` 一致。两份程序的字符串引用计数指令有所不同。这是控件标识取自对象名的静态证据。微信给实际气泡或未打开聊天的播报源设置了什么名字，仍然未知。[Qt 公开接口](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/gui/accessible/qaccessible.h) · [Qt 对象名实现](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/corelib/kernel/qobject.cpp#L1256)

在仅含合成消息的 Qt 5.15.14 程序中，两条正文完全相同的消息有不同的模型原编号，也有不同的 Qt 无障碍元素编号，但两行的 `object()` 均为空，父元素均指向同一个列表。换用两个各自拥有对象的气泡控件时，两者可以同名。测试程序显式按模型原编号设置对象名后，两条消息才可据此区分。把第一只控件重用于第二条消息，无障碍元素编号仍保持原值。这个对照检验的是 Qt 公开属性，未运行微信的属性方法。macOS 26.6.2（25G83）的 Apple 芯片原生和 Rosetta 2 各通过 10 项检查。开发者可运行 `python3 release-tools/test_mac_qt_row_identity.py --qt-include <Qt开发头文件目录> --qt-root <Qt运行库目录> --arch arm64` 复现。该程序使用离屏平台。[模拟源码](../release-tools/mac-qt-fixture/qt-row-identity.cpp) · [编译与检查脚本](../release-tools/test_mac_qt_row_identity.py) · [Qt 单元格实现](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/widgets/accessible/itemviews_p.h#L179)

一个公开的 Mac 微信自动化项目用 `chat_message_list` 判断聊天是否打开，按完整的 `chat_bubble_item_view` 匹配消息行，并跳过标为 `virtual_cell` 的占位行。对微信应用包内 439 个普通文件逐一查找连续的 UTF-8 和 UTF-16LE 字节，两种架构的核心库都包含侧栏对照 `session_item_%1`。气泡名称只命中更长的 `chat_bubble_item_view_style`，与该项目要求的完整值不同。另两个名称没有命中。这次查找覆盖文件原始字节，无法排除压缩资源或运行时拼接，也没有观测任何真实控件。即使能定位可见气泡，引用仍需独立核对原会话和原消息编号。[项目作者的控件说明](https://github.com/dustin573/wechat-mcp/blob/c6c600ae068c113224f984656db40f8cec4d0164/README.md#L181-L188) · [消息行匹配代码](https://github.com/dustin573/wechat-mcp/blob/c6c600ae068c113224f984656db40f8cec4d0164/src/wechat_mcp/fetch_messages_by_chat_utils.py#L225-L255)

## 微信 270390 何时请求播报，播报文字来自哪里

在 270390 的两种架构中，已查到的 AppKit 播报调用都位于同一种 Qt 事件分支。此处先检查辅助功能是否活动、事件来源接口是否有效。事件类型为 `0x80D0` 时，它读取来源接口的 `text(QAccessible::Name)`，转换为播报文字。这一数值与 Qt 6.8 公开的 `Announcement` 相同。微信的实现与 Qt 6.8 上游有区别，后者读取事件自带的文字并从应用元素发布。对本机微信的这个分支核对了九种事件。名称改变发出标题变化通知，插入文本发出值变化通知，普通警报、对象创建和表格模型改变均未在此处分发系统播报。[Qt 事件类型](https://github.com/qt/qtbase/blob/v6.8.0/src/gui/accessible/qaccessible_base.h#L104) · [Qt 6.8 的 Cocoa 分发](https://github.com/qt/qtbase/blob/v6.8.0/src/plugins/platforms/cocoa/qcocoaaccessibility.mm#L39) · [Qt 5.15.14 的 Cocoa 分发](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/plugins/platforms/cocoa/qcocoaaccessibility.mm)

两种架构还各找到三处构造该类型事件的代码。C++ 运行时类型名均为 `QAccessibleEvent`。与公开头文件编译出的对照一致，这些位置传入一个 `QObject`，子项索引为 `-1`，随后把事件传给同一个函数。这个构造方式指向对象自身。标准 Qt 离屏模拟中，对列表对象构造这种事件并按上述路径取值时，取得的是列表的名称与元素编号，即使列表中已有两条同文消息。这里已经有客户端构造播报事件的证据，仍缺未打开私聊或群聊的来信触发这些事件、且来源对象对应具体原消息的证据。[Qt 事件构造](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/gui/accessible/qaccessible.h#L664) · [Qt 事件的元素编号](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/gui/accessible/qaccessible.cpp#L1382) · [离屏对照源码](../release-tools/mac-qt-fixture/qt-row-identity.cpp)

用两个独立的自建进程检验了从播报回调读取来源控件的时机。发布方从私聊消息行发出播报，随即把同一控件重用于群消息，观察方收到确认后才处理系统回调。两条消息正文相同时，私聊与群聊的播报文字、优先级、来源控件和回调中读到的整条身份链都相同。将控件复用前后的名称改为不同文字时，系统保留了发布时的私聊文字，但回调读出的消息编号、成员和会话均属于后来的群消息。开发验证中的适配逻辑跳过这类缺乏独立来源的播报。另一个正向对照由发布方把身份随事件一起交付，实际 WeAL 收件箱和温迪处理了两条消息，群引用提交给模拟服务的原编号正确。以上结果在 macOS 26.6.2（25G83）的 arm64 原生和 x86_64/Rosetta 2 均复现，两次温迪与 WeAL 的 Node 进程均为 arm64。实验只访问自建子进程。[播报复现入口](../release-tools/test_mac_announcement.py)

同一段可见群消息 `@温迪`（末尾含微信使用的 U+2005 空格）还做了三组 Windows 对照。选择当前账号、选择同名的其他成员、只手打文字，三者的显示正文完全相同。只有第一组触发提及回复。Mac 与发布版 Windows 温迪在这三组及此前 73 组受控场景中结果一致。这项判断需要消息源交付实际选中的账号。[Windows 与 Mac 对照入口](../release-tools/test_mac_windows_parity.cjs)

## 微信通知回调能提供哪些路由信息

对官方 4.2.0.54（270390）的安装文件逐个核对了 Apple 的两个通知代理方法。arm64 和 x86_64 的前台展示回调都直接引用 `request`、`content`、`userInfo` 和字典取值。处理用户通知操作的回调还直接引用 `notification`、`identifier` 和 `userText`。这些名称证明微信自身的回调会访问通知元数据。字典项的含义、其中是否同时含有登录账号、群、发言人和服务器消息编号，仍然未知。

系统将通知操作回调交给拥有该通知的应用。WeAL 从自己的通知中心只能查询自己的已送达且仍保留的通知。通知请求的编号由发送方指定或由系统生成，可以复用来替换一条待发送通知。现有证据无法把该编号映射回微信原消息，也没有给 WeAL 提供未打开会话的后台收件入口。[Apple 已送达通知查询](https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/getdeliverednotifications%28completionhandler%3A%29) · [Apple 通知请求编号](https://developer.apple.com/documentation/usernotifications/unnotificationrequest/identifier) · [Apple 通知操作回调](https://developer.apple.com/documentation/usernotifications/unusernotificationcenterdelegate)

## 微信 270390 的富文本接口能否交付引用目标

分别静态核对了官方安装包内 `wechat.dylib` 的 arm64 和 x86_64 切片。在两者的 `QMacAccessibilityElement` 中，系统参数化属性列表都列出七项，包括富文本范围查询，列表中没有 RTF 范围查询。继续核对富文本查询命中后的返回分支，两种架构都使用与普通文字范围查询相同的字符串转换函数，然后以 `-[NSAttributedString initWithString:]` 构造并返回结果。按 Apple 对该构造方法的定义，结果仅含文字，没有链接等属性。这也与 Qt 5.15.14 的同一实现相符。[Apple 富文本构造方法](https://developer.apple.com/documentation/foundation/nsattributedstring/init%28string%3A%29) · [Qt 范围查询的公开实现](https://github.com/qt/qtbase/blob/v5.15.14-lts-lgpl/src/plugins/platforms/cocoa/qcocoaaccessibilityelement.mm#L480-L484)

因此，当两条引用的显示文字一致，单靠这个方法无法分辨被引的原消息；两个同名群成员的提及同理。结论限于该版本核心库的这个返回分支。其他控件、运行时附加行为和微信真实来信仍未观测。

## 下一次推进的有效条件

继续实现驱动时，需要分别核对身份、消息语义、定向发送、版本范围和加载部署。已经开始的原生文本解码器见 [消息接口进度](MACOS-MESSAGE-INTERFACE.md)。对象解码、程序指纹和实际接收分别记录。读取真实内容仍须用户明确指定测试范围。

目前不应请求用户发送测试消息来替代底层开发。正式发布仍被核心原会话收发、新用户首次配置、必要的版本/架构验证和既有分发审查条件阻塞。当前预览留在本地；Windows 下载不变。
