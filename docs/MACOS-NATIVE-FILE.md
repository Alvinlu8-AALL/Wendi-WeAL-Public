# 微信 270604 普通文件通道：源码接线进度

后续更新（2026-12-08）：从 `1693c10` 补写 [普通表情生产者及公开资源通道](MACOS-NATIVE-EMOTICON.md)，get_login_info 在精确 270604 与系统传输特性满足时声明 emoticon。因而下文“完全没有原生表情能力”的描述是前一检查点状态；文件 GIF 仍要求 file+emoticon，未实际验证下载、解析或能力协商。

## 2026-12-08 续接更新

从 `ec4536c` 恢复后，已补上此前缺少的 Node 消费端和构建清单：统一文件名/扩展名与大小规则；type 49/subtype 6 规范化；文件形式 GIF/MP4 的额外媒体权限；原聊天、原发言人、正文/文件名、查询 `file_name` 和返回 `descriptor.name` 绑定。生产构建以及两个既有 fixture 的源文件清单加入 `file_original.mm`、`native_file.mm`。只修改清单，没有执行脚本。下文“下一步必须接完”的 1–4 项是暂停时历史状态，现已写入源码，尚未验证。

普通文件的声明到 Node 消费不再有已知的缺失接线，但这不是构建通过或下载可用的结论。GIF 仍需额外 `emoticon` 能力，而捕获端目前没有原生表情生产者和对应能力声明，因此不能声称文件 GIF 已完整可用。微信 270604 下载参数/产物/回调寿命、实际文档解析与全链仍待验证。原生表情只开始静态研究，尚未写入新的产品入口。

本轮同时参考 Wemac-auto 补写辅助程序加载和主进程限定，见 [参考记录](MACOS-WEMAC-REFERENCE.md)。本轮未编译、语法检查、测试、制作或启动副本、操作真实微信、改签、打包或发布。现有 .app/ZIP 仍不含升级代码。

## 2026-12-07 暂停历史

2026-12-07，从 `6b12c76` 继续，按用户要求在当前编辑位置暂停保存。**未编译、未检查语法、未测试、未运行产品。** 只读取本地安装镜像做静态分析，没有操作运行中的微信或真实账号/聊天，没有准备副本、改签名、改变登录或发布。

## 已写入但未验证

- `receive/file_original.h/.mm`：唯一直接 appmsg/type 6 与 appattach，读取 cdnattachurl、aeskey、totallen；拒绝歧义 XML、TP、HTTP 和 attachid/缩略图替代。文件名沿用 PDF/DOCX/XLSX/PPTX/GIF/MP4 范围，文件最多 8 MiB，GIF 最多 2 MiB。
- `receive/decoder.*`：精确 270604 的 type 49 文件原件入口，路由与权限先于内容；子类型来自 XML，捕获位置早于 native finalizer，不能依赖 Message +0x10 已初始化。
- `capture/native_file.*`：绑定原账号代次、聊天、发言人、服务器编号和文件名，普通附件 variant 103 映射最终 CDN fileType 7、app -1、business 0、个人/群 chatType 0/1。
- 下载核心写入文件来源校验、+0x128=2 和 +0x120 的 type 7 选项。14 个静态函数摘要加入共享预检，合计 67 段（66 函数、1 只读表）。这是源码依据数，不是通过数。
- `capture/session.mm`、`media_transfer.mm`：文件卡片提升为单个媒体事件、范围内保留原文用于引用、按文件名交付 octet-stream 原字节，GIF/MP4 同时要求相应媒体权限。实际格式解析仍应由既有上层读取器完成。
- `session/media.*`、`captured-source.mm`、`host.mm`：子类型 6、文件名、路由与描述符匹配；异步宿主入口移除 image/PNG 专有限制。这也补上上轮视频接线漏掉的宿主门槛。

## 下一步必须接完

1. `weal/app/mac/onebot-attachment.cjs` 的 nativeMediaSpec 仍排除 file。新增统一的文件名/扩展名规则，并让文件形式 GIF/MP4 的额外权限不可通过删除 content_kind 绕过。
2. `onebot-message.cjs` 把 native file 规范化为现有 type 49/subtype 6 文档结构，保留纯文件名及 sender_wxid，群前缀只移除一次。
3. `onebot-channel.cjs` 查询时核对文件名和群消息正文，传 file_name 给宿主；`personal-driver.cjs` 核对返回 descriptor.name 与请求文件名。保持既有尺寸/哈希和登录代次约束。
4. `release-tools/build_native_macos.py` 的接收库清单加入 file_original.mm，捕获库清单加入 native_file.mm；相应既有 fixture 清单一并接上（`test_mac_network_capture.py`、`test_mac_capture_session.py`）。**当前尚未加入，链接完整性未达到。** 不先运行这些脚本。
5. 继续源代码阶段的其他缺口。等用户恢复并完成其要求的实现阶段后，再安排编译和模拟；真实账号相关操作仍需具体范围确认。

当前捕获端的 file 能力声明只是未完成实现的一部分，Node 端仍拒绝它，不得将其当成功能就绪。没有生成新的 .app/ZIP，不能发布。

## 静态定位依据

目标为记录中的微信 4.2.1.12 / 270604 arm64，核心切片 SHA-256 `f99eae67e97bf49c49e9af799971fdd751138ed0db2c0df25376b3126735b057`、UUID `4C4C4478-5555-3144-A131-30F3F94D8ECC`。开发系统记录 macOS 27.2.1（26B131），最低部署设置 13.0 不构成兼容性证明。

| 环节 | 依据 |
| --- | --- |
| 分类 | `0x3ec10a8` 检查 native 49/subtype 6 或 130；本实现只接受 XML 6 |
| XML 解析 | `0x40fbf64`：AppMessageInfo 的 title +0x1e0、cdnattachurl +0x328、aeskey +0x190、totallen +0x2f0、fileext +0x3b0；appattach 的 TP 覆盖另走传输 |
| 原件转换 | `0x2bc85c4 → 0x2bcacd0 → 0x2ade7c0 → 0x2ae1258`，variant 103；非 HTTP 通用描述初始 type 5 |
| 文件任务 | `0x2bc880c → 0x2bcb04c → 0x2bb8fac`，虚表 `0x855cfe8` 执行槽为 `0x2bb9e24` |
| 最终请求 | `0x2bbb164..174` 将 type 改为 7，并读取 `0x3bde818(7)` 的 64 位选项；`0x2bbafc4..fcc` 显式 true 参数使 `0x2d77580` 返回 2 |
| 附加策略 | `0x2bb9828` 要求任务 variant >=260，普通 103 直接跳过；不能据此调用 UI 任务或猜动态策略 |
| 下游提交 | 请求拷贝 `0x20fdd14`，服务 `0x3be4664`，执行 `0x3bf6d44`；请求 +0x2c8 URL 为空走 `0x3bdedd8 → 0x4ea7510`，与 HTTP 分支不同 |

非分发研究记录在源码目录外 `macOS-validation/native-file-adapter-270604-20261207/`，含函数反汇编与 file-functions-270604.json。公开源码只保存独立实现、地址和摘要，不包含微信二进制、反汇编或用户聊天。

## 仍未达成

文件链条本身尚未接完。下载实际输出/尺寸、服务元数据和回调寿命仍待验证；其他传输、媒体完整覆盖、发件记录、完整联系人、恢复及官方已有登录免扫码复用仍未完成。没有原签名运行中微信的热接入路径。不能声称理论全量 Windows 对等或发布就绪。
